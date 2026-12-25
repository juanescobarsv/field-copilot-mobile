import { Link } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { FIELD_NAMES, TRANSCRIPT_FIXTURES, finalTexts, type FieldName } from "@field/shared";
import { useApp, useOrders, useView } from "../app-context";
import type { QueuedCapture } from "../app-model";
import {
  Button,
  ConfidenceMeter,
  EmptyState,
  Panel,
  Row,
  Screen,
  Skeleton,
  StatusChoice,
  StatusPill,
  TextField,
} from "../components";
import { extractionConfigFor, type ApiEnv } from "../extraction/config";
import type { UseExtractionDeps } from "../extraction/use-extraction";
import { useExtraction } from "../extraction/use-extraction";
import {
  availableSources,
  createDeviceSource,
  createFixtureSource,
  createRecorder,
  DEVICE_LABEL,
  FIXTURE_LABEL,
  type FixtureTimers,
  type TranscriptSource,
  type SpeechModule,
} from "../extraction/transcript-source";
import { useTheme } from "../theme";
import { fonts, size, statusLabel } from "../tokens";

export type CaptureDeps = {
  connect: UseExtractionDeps["connect"];
  timers: FixtureTimers;
  env: ApiEnv;
  loadSpeech(): Promise<SpeechModule>;
};

const FIELD_LABELS: Record<FieldName, string> = {
  title: "Title",
  status: "Status",
  notes: "Notes",
};

/**
 * The loading and loaded record lists share this height, so the first sync does not move the page.
 * It ends in the middle of a row, which shows that the list scrolls.
 */
export const RECORD_LIST_HEIGHT = 292;
const RECORD_SKELETON_ROWS = 7;

const PROJECT_LINKS = [
  ["Source", "https://github.com/juanescobarsv/field-copilot-mobile"],
  ["Portfolio", "https://juanescobar.vercel.app"],
] as const;

export const QUEUED_LABEL = "Queued for extraction";

function createQueuedSource(finals: string[]): TranscriptSource {
  return {
    id: "fixture",
    label: FIXTURE_LABEL,
    start(h) {
      for (const text of finals) h.onFinal(text);
      h.onEnd();
    },
    stop() {},
  };
}

/** Adds text on its own line below what is there, unless it is there already. */
export function appendText(current: string, added: string): string {
  const text = added.trim();
  if (text === "" || `\n${current}\n`.includes(`\n${text}\n`)) return current;
  return current.trim() === "" ? text : `${current}\n${text}`;
}

const labelOf = (capture: Pick<QueuedCapture, "fixtureId">) =>
  capture.fixtureId === "" ? DEVICE_LABEL : FIXTURE_LABEL;

export function CaptureScreen({ deps }: { deps: CaptureDeps }) {
  const { colors, name: themeName, setMode } = useTheme();
  const model = useApp();
  const orders = useOrders();
  const { offline, queued, initialSync } = useView();
  const extractionDeps = useMemo(() => ({ connect: deps.connect }), [deps.connect]);
  const { fields, status, transcript, done, error, start, reset, edit } =
    useExtraction(extractionDeps);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ count: number; title: string } | null>(null);
  const [replaceNotes, setReplaceNotes] = useState(false);
  const [sourceLabel, setSourceLabel] = useState(FIXTURE_LABEL);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<{ stop(): void } | null>(null);
  // The capture being extracted or reviewed. The ref is the lock: state lags behind one render.
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const setActive = useCallback((id: string | null) => {
    activeRef.current = id;
    setActiveId(id);
  }, []);

  const target = orders.find((o) => o.id === targetId) ?? orders[0];
  const sources = availableSources(deps.env.platform);
  const running = status === "listening" || recording;
  const reviewing = status === "done" && activeId !== null;
  const busy = running || reviewing;
  const stuck = status === "error" && !busy && !offline;
  const waiting = busy ? queued.filter((q) => q.id !== activeId) : queued;

  const scroll = useRef<ScrollViewInstance>(null);
  const resultY = useRef(0);
  const showResult = () => scroll.current?.scrollTo({ y: resultY.current, animated: true });

  const extract = useCallback(
    (capture: Omit<QueuedCapture, "finals">, source: TranscriptSource) => {
      setActive(capture.id);
      setSaved(null);
      setSpeechError(null);
      setReplaceNotes(false);
      setSourceLabel(labelOf(capture));
      if (capture.targetId !== "") setTargetId(capture.targetId);
      start(extractionConfigFor(deps.env, capture.fixtureId), source);
    },
    [deps.env, setActive, start],
  );

  const play = (fixtureId: string) => {
    const fixture = TRANSCRIPT_FIXTURES.find((f) => f.id === fixtureId);
    if (!fixture) return;
    showResult();
    const later = offline || reviewing;
    if (!later) activeRef.current = fixtureId;
    const capture = model.queueCapture({
      targetId: target?.id ?? "",
      fixtureId,
      finals: finalTexts(fixture),
    });
    if (later) return;
    extract(capture, createFixtureSource(fixture, deps.timers));
  };

  const dictate = async () => {
    if (running || recorder.current) return;
    const failed = status === "error" ? activeRef.current : null;
    let speech: SpeechModule;
    try {
      speech = await deps.loadSpeech();
    } catch (e) {
      setSpeechError(e instanceof Error ? e.message : String(e));
      return;
    }
    if (recorder.current) return;
    // The user may have started something else while the module loaded: then only record.
    const live = !model.view.getState().offline && [null, failed].includes(activeRef.current);
    const capture = { targetId: target?.id ?? "", fixtureId: "" };
    let id: string | null = null;
    const dictation = createRecorder(createDeviceSource(speech), {
      onFinal(text) {
        if (id !== null) return model.addToCapture(id, text);
        id = model.queueCapture({ ...capture, finals: [text] }).id;
        if (live) setActive(id);
      },
      onStop(e) {
        recorder.current = null;
        setRecording(false);
        if (e) setSpeechError(e.message);
      },
    });
    recorder.current = dictation;
    setRecording(true);
    setSpeechError(null);
    if (live) extract({ ...capture, id: "dictation" }, dictation.live);
    dictation.record();
  };
  useEffect(() => () => recorder.current?.stop(), []);

  const notesAfter = (current: string, added: string) =>
    replaceNotes ? added : appendText(current, added);

  const accept = () => {
    if (!target || activeId === null) return;
    const heard = queued.find((q) => q.id === activeId)?.finals.join(" ") ?? "";
    let count = 0;
    const save = (name: FieldName | "transcript", value: string) => {
      if (value === target[name]) return;
      model.editField(target.id, name, value);
      count += 1;
    };
    for (const name of FIELD_NAMES) {
      const value = fields[name]?.value;
      if (value === undefined) continue;
      save(name, name === "notes" ? notesAfter(target.notes, value) : value);
    }
    save("transcript", appendText(target.transcript, heard));
    // Last, so a failed save leaves the capture in the queue.
    model.removeCapture(activeId);
    setActive(null);
    setSaved({ count, title: target.title });
  };

  const discard = (id: string) => {
    model.removeCapture(id);
    if (id !== activeRef.current) return;
    setActive(null);
    reset();
  };

  useEffect(() => {
    if (status === "done") showResult();
  }, [status]);

  const wasOffline = useRef(offline);
  useEffect(() => {
    const reconnected = wasOffline.current && !offline;
    wasOffline.current = offline;
    if (offline || busy) return;
    // After a failure the queue waits for a reconnect or for Retry: the next capture would only
    // fail in the same way.
    if (status === "error" ? !reconnected : activeRef.current !== null) return;
    const [next] = queued;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (next) extract(next, createQueuedSource(next.finals));
  }, [offline, busy, status, queued, extract]);

  const currentValue = (name: FieldName, added: string) => {
    if (!target) return null;
    const hint = (text: string) => (
      <Text style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 12 }}>{text}</Text>
    );
    if (name === "status") return hint(`Now: ${statusLabel(target.status)}`);
    if (name === "title") return hint(`Now: ${target.title}`);
    if (target.notes.trim() === "") return null;
    if (!replaceNotes && appendText(target.notes, added) === target.notes) {
      return hint("Already in the notes");
    }
    return (
      <>
        {hint(`${replaceNotes ? "Will be replaced" : "Kept above the new notes"}: ${target.notes}`)}
        <Button
          label={replaceNotes ? "Keep current notes" : "Replace current notes"}
          variant="secondary"
          onPress={() => setReplaceNotes(!replaceNotes)}
        />
      </>
    );
  };

  return (
    <Screen>
      <ScrollView ref={scroll} contentContainerStyle={{ gap: 12 }}>
        <Text style={{ color: colors.text, fontFamily: fonts.sans, fontSize: 14 }}>
          Turn a dictated field update into a work-order edit, even offline. Tap Play to try it.
        </Text>
        <Panel title="Record to update">
          {target ? (
            <ScrollView nestedScrollEnabled style={{ maxHeight: RECORD_LIST_HEIGHT }}>
              {orders.map((o) => (
                <Row
                  key={o.id}
                  label={o.title}
                  value={o.asset}
                  onPress={() => setTargetId(o.id)}
                  trailing={
                    o.id === target.id ? <StatusPill status="good" label="Selected" /> : undefined
                  }
                />
              ))}
            </ScrollView>
          ) : initialSync === "pending" && !offline ? (
            <View style={{ height: RECORD_LIST_HEIGHT, overflow: "hidden" }}>
              <Skeleton rows={RECORD_SKELETON_ROWS} />
            </View>
          ) : (
            <EmptyState title="No records yet" body="Wait for the first sync, then capture." />
          )}
        </Panel>

        <Panel title="Capture">
          {TRANSCRIPT_FIXTURES.map((f) => (
            <Row
              key={f.id}
              testID={`play-${f.id}`}
              label={`Play ${f.title}`}
              value={f.label}
              onPress={() => (running ? undefined : play(f.id))}
            />
          ))}
          {sources.includes("device") ? (
            <View style={{ padding: 12 }}>
              <Button label="Dictate on this device" variant="secondary" onPress={dictate} />
            </View>
          ) : null}
        </Panel>

        <View
          style={{ gap: 12 }}
          onLayout={(e) => {
            resultY.current = e.nativeEvent.layout.y;
          }}
        >
          {waiting.length > 0 ? (
            <Panel title={QUEUED_LABEL}>
              {waiting.map((q) => (
                <View key={q.id} style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}>
                  <View style={{ padding: 12, gap: 6 }}>
                    <Text style={{ color: colors.text, fontFamily: fonts.sans, fontSize: 14 }}>
                      {q.finals.join(" ")}
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>
                        {labelOf(q)}
                      </Text>
                      <StatusPill status="warning" label={QUEUED_LABEL} />
                    </View>
                  </View>
                  {stuck ? (
                    <View style={{ flexDirection: "row", gap: 8, padding: 12 }}>
                      <Button
                        label="Retry"
                        onPress={() => extract(q, createQueuedSource(q.finals))}
                      />
                      <Button label="Discard" variant="secondary" onPress={() => discard(q.id)} />
                    </View>
                  ) : null}
                </View>
              ))}
            </Panel>
          ) : null}

          <Panel title="Live transcript">
            <View style={{ padding: 12, gap: 8 }}>
              <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>
                {sourceLabel}
              </Text>
              <Text style={{ color: colors.text, fontFamily: fonts.sans, fontSize: 14 }}>
                {transcript === "" ? "Nothing captured yet." : transcript}
              </Text>
              {recording ? <StatusPill status="warning" label="Listening" /> : null}
              {status === "listening" ? <StatusPill status="warning" label="Extracting" /> : null}
              {status === "done" ? (
                <StatusPill status="good" label={`Done in ${done?.latencyMs ?? 0} ms`} />
              ) : null}
              {status === "error" || speechError !== null ? (
                <StatusPill
                  status="serious"
                  label={`Failed: ${speechError ?? error ?? "unknown"}`}
                />
              ) : null}
            </View>
          </Panel>

          <Panel title={reviewing ? "Review" : "Extracted fields"}>
            {FIELD_NAMES.map((name) => {
              const f = fields[name];
              if (!f) return null;
              return (
                <View key={name} style={{ padding: 12, gap: 6 }}>
                  {reviewing && name !== "status" ? (
                    <TextField
                      label={FIELD_LABELS[name]}
                      testID={`field-${name}`}
                      value={String(f.value)}
                      onChangeText={(t) => edit(name, t)}
                    />
                  ) : reviewing ? (
                    <StatusChoice value={String(f.value)} onChange={(v) => edit(name, v)} />
                  ) : (
                    <>
                      <Text
                        style={{ color: colors.text2, fontFamily: fonts.sansMedium, fontSize: 12 }}
                      >
                        {FIELD_LABELS[name]}
                      </Text>
                      <Text style={{ color: colors.text, fontFamily: fonts.sans, fontSize: 14 }}>
                        {name === "status" ? statusLabel(f.value) : f.value}
                      </Text>
                    </>
                  )}
                  {reviewing && target ? currentValue(name, String(f.value)) : null}
                  {f.edited ? (
                    <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>
                      Edited by you
                    </Text>
                  ) : (
                    <>
                      <ConfidenceMeter value={f.confidence} />
                      <Text style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 12 }}>
                        {`Evidence: "${f.evidence}"`}
                      </Text>
                    </>
                  )}
                </View>
              );
            })}
            {Object.keys(fields).length === 0 ? (
              <EmptyState
                title="No fields yet"
                body="Play a transcript fixture to fill the fields."
              />
            ) : null}
            {reviewing ? (
              <View style={{ padding: 12, gap: 8 }}>
                <Button testID="accept" label="Accept" onPress={accept} disabled={!target} />
                <Button label="Discard" variant="secondary" onPress={() => discard(activeId)} />
              </View>
            ) : null}
            {saved ? (
              <View style={{ padding: 12 }}>
                <StatusPill
                  status="good"
                  label={`Saved ${saved.count} ${saved.count === 1 ? "change" : "changes"} to ${saved.title}`}
                />
              </View>
            ) : null}
          </Panel>
        </View>
        <Button
          label={`Theme: ${themeName}. Switch`}
          variant="secondary"
          onPress={() => setMode(themeName === "dark" ? "light" : "dark")}
        />
        <View style={{ flexDirection: "row", gap: 16 }}>
          {PROJECT_LINKS.map(([label, href]) => (
            <Link
              key={label}
              href={href}
              accessibilityRole="link"
              style={{
                color: colors.accent,
                fontFamily: fonts.sans,
                fontSize: 14,
                minHeight: size.touch,
                textDecorationLine: "underline",
              }}
            >
              {label}
            </Link>
          ))}
        </View>
      </ScrollView>
    </Screen>
  );
}
