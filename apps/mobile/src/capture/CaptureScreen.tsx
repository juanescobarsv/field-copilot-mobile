import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { FIELD_NAMES, TRANSCRIPT_FIXTURES, finalTexts, type FieldName } from "@field/shared";
import { useApp, useOrders, useView } from "../app-context";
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
  FIXTURE_LABEL,
  type FixtureTimers,
  type TranscriptSource,
  type SpeechModule,
} from "../extraction/transcript-source";
import { useTheme } from "../theme";
import { fonts, statusLabel } from "../tokens";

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

export function CaptureScreen({ deps }: { deps: CaptureDeps }) {
  const { colors, name: themeName, setMode } = useTheme();
  const model = useApp();
  const orders = useOrders();
  const { offline, queued, initialSync } = useView();
  const extractionDeps = useMemo(() => ({ connect: deps.connect }), [deps.connect]);
  const { fields, status, transcript, done, error, start, stop, edit } =
    useExtraction(extractionDeps);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ count: number; title: string } | null>(null);

  const target = orders.find((o) => o.id === targetId) ?? orders[0];
  const sources = availableSources(deps.env.platform);
  const running = status === "listening";

  const scroll = useRef<ScrollViewInstance>(null);
  const resultY = useRef(0);
  const showResult = () => scroll.current?.scrollTo({ y: resultY.current, animated: true });

  const play = (fixtureId: string) => {
    const fixture = TRANSCRIPT_FIXTURES.find((f) => f.id === fixtureId);
    if (!fixture) return;
    setSaved(null);
    showResult();
    if (target) setTargetId(target.id);
    if (offline) {
      if (target)
        model.queueCapture({ targetId: target.id, fixtureId, finals: finalTexts(fixture) });
      return;
    }
    setSpeechError(null);
    start(extractionConfigFor(deps.env, fixtureId), createFixtureSource(fixture, deps.timers));
  };

  const dictate = async () => {
    setSaved(null);
    if (target) setTargetId(target.id);
    let speech: SpeechModule;
    try {
      speech = await deps.loadSpeech();
    } catch (e) {
      setSpeechError(e instanceof Error ? e.message : String(e));
      return;
    }
    setSpeechError(null);
    start(extractionConfigFor(deps.env, ""), createDeviceSource(speech));
  };

  const accept = () => {
    if (!target) return;
    let count = 0;
    for (const name of FIELD_NAMES) {
      const value = fields[name]?.value;
      if (value === undefined || value === target[name]) continue;
      model.editField(target.id, name, value);
      count += 1;
    }
    setSaved({ count, title: target.title });
  };

  useEffect(() => {
    if (status === "done") showResult();
  }, [status]);

  const reviewing = status === "done" && saved === null;
  const busy = status === "listening" || reviewing;

  useEffect(() => {
    if (offline || busy || queued.length === 0) return;
    const item = model.takeQueued();
    if (!item) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setSaved(null);
    setTargetId(item.targetId);
    setSpeechError(null);
    /* eslint-enable react-hooks/set-state-in-effect */
    start(extractionConfigFor(deps.env, item.fixtureId), createQueuedSource(item.finals));
  }, [offline, busy, queued.length, model, start, deps.env]);

  return (
    <Screen>
      <ScrollView ref={scroll} contentContainerStyle={{ gap: 12 }}>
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
          {queued.length > 0 ? (
            <Panel title={QUEUED_LABEL}>
              {queued.map((q) => (
                <Row
                  key={q.id}
                  label={q.finals.join(" ")}
                  value={FIXTURE_LABEL}
                  trailing={<StatusPill status="warning" label={QUEUED_LABEL} />}
                />
              ))}
            </Panel>
          ) : null}

          <Panel title="Live transcript">
            <View style={{ padding: 12, gap: 8 }}>
              <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>
                {FIXTURE_LABEL}
              </Text>
              <Text style={{ color: colors.text, fontFamily: fonts.sans, fontSize: 14 }}>
                {transcript === "" ? "Nothing captured yet." : transcript}
              </Text>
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
                <Button label="Discard" variant="secondary" onPress={stop} />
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
      </ScrollView>
    </Screen>
  );
}
