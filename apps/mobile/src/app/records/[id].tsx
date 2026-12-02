import { ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useOrders, useView } from "../../app-context";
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
  StatusPill,
} from "../../components";
import { useTheme } from "../../theme";
import { fonts } from "../../tokens";

export default function RecordDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const orders = useOrders();
  const view = useView();
  const router = useRouter();
  const { colors } = useTheme();
  const order = orders.find((o) => o.id === id);
  const back = (
    <Button label="Back to records" variant="secondary" onPress={() => router.push("/records")} />
  );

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
          <Row label="Status" value={order.status} />
          <Row label="Site" value={order.site} />
          <Row label="Asset" value={order.asset} />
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
          <Panel title={order.sample ? "Transcript fixture" : "Transcript"}>
            <Text style={text}>{order.transcript}</Text>
          </Panel>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
