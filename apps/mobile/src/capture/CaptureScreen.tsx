import { useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { FIELD_NAMES, TRANSCRIPT_FIXTURES, WorkOrderStatus, type FieldName } from "@field/shared";
import { useApp, useOrders } from "../app-context";
import {
  Button,
  ConfidenceMeter,
  EmptyState,
  Panel,
  Row,
  Screen,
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
  type SpeechModule,
} from "../extraction/transcript-source";
import { useTheme } from "../theme";
import { fonts } from "../tokens";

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

export function CaptureScreen({ deps }: { deps: CaptureDeps }) {
  const { colors, name: themeName, setMode } = useTheme();
  const model = useApp();
  const orders = useOrders();
  const extractionDeps = useMemo(() => ({ connect: deps.connect }), [deps.connect]);
  const { fields, status, transcript, done, error, start, stop, edit } =
    useExtraction(extractionDeps);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ count: number; title: string } | null>(null);

  const target = orders.find((o) => o.id === targetId) ?? orders[0];
  const sources = availableSources(deps.env.platform);
  const running = status === "listening";

  const play = (fixtureId: string) => {
    const fixture = TRANSCRIPT_FIXTURES.find((f) => f.id === fixtureId);
    if (!fixture) return;
    setSaved(null);
    if (target) setTargetId(target.id);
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

  const reviewing = status === "done" && saved === null;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        <Panel title="Record to update">
          {target ? (
            orders.map((o) => (
              <Row
                key={o.id}
                label={o.title}
                value={o.asset}
                onPress={() => setTargetId(o.id)}
                trailing={
                  o.id === target.id ? <StatusPill status="good" label="Selected" /> : undefined
                }
              />
            ))
          ) : (
            <EmptyState title="No records yet" body="Wait for the first sync, then capture." />
          )}
        </Panel>

        <Panel title="Capture">
          {TRANSCRIPT_FIXTURES.map((f) => (
            <Row
              key={f.id}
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
              <StatusPill status="serious" label={`Failed: ${speechError ?? error ?? "unknown"}`} />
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
                      {String(f.value)}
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
              <Button label="Accept" onPress={accept} disabled={!target} />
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
        <Button
          label={`Theme: ${themeName}. Switch`}
          variant="secondary"
          onPress={() => setMode(themeName === "dark" ? "light" : "dark")}
        />
      </ScrollView>
    </Screen>
  );
}

function StatusChoice({ value, onChange }: { value: string; onChange(v: string): void }) {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: colors.text2, fontFamily: fonts.sansMedium, fontSize: 12 }}>
        {FIELD_LABELS.status}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {WorkOrderStatus.options.map((s) => (
          <Button
            key={s}
            label={s === value ? `✓ ${s}` : s}
            variant={s === value ? "primary" : "secondary"}
            onPress={() => onChange(s)}
          />
        ))}
      </View>
    </View>
  );
}
