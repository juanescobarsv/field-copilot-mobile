import { ScrollView, Text, View } from "react-native";
import type { Hlc } from "@field/shared";
import { useApp, useView } from "../../app-context";
import { isBlocked, pendingTotal } from "../../app-model";
import { EmptyState, ErrorState, Panel, Screen } from "../../components";
import { useTheme } from "../../theme";
import { fonts } from "../../tokens";

const hlcText = (h: Hlc | null) => (h ? `${h.wall}:${h.counter}:${h.node}` : "HLC unknown");
const valueText = (v: unknown) =>
  v === undefined ? "value unknown" : typeof v === "string" ? v : JSON.stringify(v);
const clockText = (ms: number) => new Date(ms).toISOString().slice(11, 19);

export default function SyncLog() {
  const view = useView();
  const app = useApp();
  const { colors } = useTheme();
  const waiting = pendingTotal(view);
  const mono = { color: colors.text2, fontFamily: fonts.mono, fontSize: 12 } as const;
  const line = {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  } as const;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12 }}>
        {isBlocked(view) ? (
          <Panel title="Status">
            <ErrorState
              title="Sync is blocked"
              body={`${waiting} ${waiting === 1 ? "change" : "changes"} waiting. Last error: ${view.lastError ?? "unknown"}. Retrying with backoff.`}
              action={{ label: "Retry now", onPress: app.requestSync }}
            />
          </Panel>
        ) : null}
        <Panel title="Conflicts">
          {view.conflicts.length === 0 ? (
            <EmptyState title="No conflicts" body="Concurrent edits that lost a merge show here." />
          ) : (
            view.conflicts.map((c) => (
              <View key={c.id} style={line}>
                <Text style={{ color: colors.text, fontFamily: fonts.sansMedium, fontSize: 14 }}>
                  {`${c.workOrderId} ${c.field}${c.itemId ? ` (${c.itemId})` : ""}`}
                </Text>
                <Text style={mono}>
                  {`winner "${valueText(c.winnerValue)}" ${c.winnerMutationId} · ${hlcText(c.winnerHlc)}`}
                </Text>
                <Text style={mono}>
                  {`loser "${valueText(c.loserValue)}" ${c.loserMutationId} (${c.loserNode}) · ${hlcText(c.loserHlc)}`}
                </Text>
                <Text style={{ color: colors.text2, fontFamily: fonts.sans, fontSize: 12 }}>
                  {c.rule}
                </Text>
              </View>
            ))
          )}
        </Panel>
        <Panel title="Sync events">
          {view.events.length === 0 ? (
            <EmptyState title="No sync events yet" body="Pushes, pulls and retries show here." />
          ) : (
            view.events.map((e, i) => (
              <View key={`${e.at}-${i}`} style={line}>
                <Text testID="sync-event" style={mono}>{`${clockText(e.at)} ${e.text}`}</Text>
              </View>
            ))
          )}
        </Panel>
      </ScrollView>
    </Screen>
  );
}
