import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { TRANSCRIPT_FIXTURES, WorkOrderStatus, finalTexts } from "@field/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useApp, useOrders, useView } from "../../app-context";
import { pillFor } from "../../app-model";
import {
  Button,
  EmptyState,
  ErrorState,
  Panel,
  Row,
  SampleBadge,
  Screen,
  Skeleton,
  StatusChoice,
  StatusPill,
} from "../../components";
import { useTheme } from "../../theme";
import { fonts, statusLabel } from "../../tokens";

const DEMO = process.env.EXPO_PUBLIC_DEMO !== "0";

const FIXTURE_TEXTS = TRANSCRIPT_FIXTURES.map((f) => finalTexts(f).join(" "));
const fromFixtures = (transcript: string) =>
  transcript.split("\n").every((line) => FIXTURE_TEXTS.includes(line));

const STATUS_OPTIONS = WorkOrderStatus.options;
const nextStatus = (current: string) =>
  STATUS_OPTIONS[(STATUS_OPTIONS.indexOf(current as never) + 1) % STATUS_OPTIONS.length] ?? "open";

export default function RecordDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const model = useApp();
  const orders = useOrders();
  const view = useView();
  const router = useRouter();
  const { colors } = useTheme();
  const [simulation, setSimulation] = useState<string | null>(null);
  const order = orders.find((o) => o.id === id);
  useEffect(() => {
    if (id) model.markSeen(id);
  }, [id, model]);
  const goBack = () => router.dismissTo("/(tabs)/records");
  const back = <Button label="Back to records" variant="secondary" onPress={goBack} />;

  if (!order) {
    return (
      <Screen>
        {back}
        <Panel title="Record">
          {view.initialSync === "pending" ? (
            <Skeleton />
          ) : view.initialSync === "failed" ? (
            <ErrorState
              title="Cannot reach the server"
              body="This record is not on this device. Sync retries automatically."
            />
          ) : (
            <ErrorState title="Record not found" body={`No record with id ${id}.`} />
          )}
        </Panel>
      </Screen>
    );
  }

  const pill = pillFor(view, order.id);
  const text = { color: colors.text, fontFamily: fonts.sans, fontSize: 14, padding: 12 } as const;
  return (
    <Screen>
      {back}
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        <Panel title="Record">
          <View style={{ padding: 12, gap: 8 }}>
            <Text
              accessibilityRole="header"
              style={{ color: colors.text, fontFamily: fonts.sansMedium, fontSize: 20 }}
            >
              {order.title}
            </Text>
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              {order.sample ? <SampleBadge /> : null}
              <StatusPill status={pill.status} label={pill.label} />
            </View>
          </View>
          <Row label="Status" value={statusLabel(order.status)} />
          <Row label="Site" value={order.site} />
          <Row label="Asset" value={order.asset} />
        </Panel>
        <Panel title="Change status">
          <View style={{ padding: 12 }}>
            <StatusChoice
              value={order.status}
              onChange={(v) => model.editField(order.id, "status", v)}
            />
          </View>
          {DEMO ? (
            <View style={{ padding: 12, gap: 6 }}>
              <Text style={{ color: colors.text2, fontFamily: fonts.mono, fontSize: 12 }}>
                Demo control, not a real second device
              </Text>
              <Button
                label="Simulate edit from device B"
                variant="secondary"
                onPress={() =>
                  model.simulateDeviceB(order.id, nextStatus(order.status)).then(
                    () => setSimulation("Device B changed the status. The next sync merges it."),
                    (e: unknown) =>
                      setSimulation(
                        `Device B edit not sent. ${e instanceof Error ? e.message : e}`,
                      ),
                  )
                }
              />
              {simulation ? (
                <Text
                  role="status"
                  style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 12 }}
                >
                  {simulation}
                </Text>
              ) : null}
            </View>
          ) : null}
        </Panel>
        <Panel title="Notes">
          {order.notes ? (
            <Text style={text}>{order.notes}</Text>
          ) : (
            <EmptyState title="No notes" body="Nothing recorded." />
          )}
        </Panel>
        <Panel title="Parts used">
          {order.partsUsed.length === 0 ? (
            <EmptyState title="No parts" body="No parts were logged." />
          ) : (
            order.partsUsed.map((p) => <Row key={p.id} label={p.name} value={`x${p.qty}`} />)
          )}
        </Panel>
        <Panel title="Follow-ups">
          {order.followUps.length === 0 ? (
            <EmptyState title="No follow-ups" body="Nothing to follow up." />
          ) : (
            order.followUps.map((f) => <Row key={f.id} label={f.text} />)
          )}
        </Panel>
        {order.transcript ? (
          <Panel title={fromFixtures(order.transcript) ? "Transcript fixture" : "Transcript"}>
            <Text style={text}>{order.transcript}</Text>
          </Panel>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
