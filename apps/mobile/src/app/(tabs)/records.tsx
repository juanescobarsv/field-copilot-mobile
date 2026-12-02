import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useRouter } from "expo-router";
import { useOrders, useView } from "../../app-context";
import { matchesQuery, pillFor } from "../../app-model";
import {
  EmptyState,
  ErrorState,
  Panel,
  Row,
  SampleBadge,
  Screen,
  Skeleton,
  StatusPill,
  TextField,
} from "../../components";

export default function Records() {
  const orders = useOrders();
  const view = useView();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const shown = orders.filter((o) => matchesQuery(o, query));

  let body;
  if (orders.length === 0) {
    body =
      view.initialSync === "pending" && view.offline ? (
        <EmptyState
          title="Offline, no records yet"
          body="No records are stored on this device. They download when you go online."
        />
      ) : view.initialSync === "pending" ? (
        <Skeleton />
      ) : view.initialSync === "failed" ? (
        <ErrorState
          title="Cannot reach the server"
          body="No records are stored on this device yet. Sync retries automatically."
        />
      ) : (
        <EmptyState title="No records yet" body="Captured and synced work orders appear here." />
      );
  } else if (shown.length === 0) {
    body = <EmptyState title="No records match" body="Try a title, site, asset or note." />;
  } else {
    body = shown.map((o) => {
      const pill = pillFor(view, o.id);
      return (
        <Row
          key={o.id}
          testID={`record-${o.id}`}
          label={o.title}
          value={`${o.site} · ${o.asset}`}
          onPress={() => router.push(`/records/${o.id}`)}
          trailing={
            <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
              {o.sample ? <SampleBadge /> : null}
              <StatusPill status={pill.status} label={pill.label} />
            </View>
          }
        />
      );
    });
  }

  return (
    <Screen>
      <TextField
        label="Search records"
        testID="records-search"
        value={query}
        onChangeText={setQuery}
        placeholder="Title, site, asset or notes"
      />
      <ScrollView>
        <Panel title="Records">{body}</Panel>
      </ScrollView>
    </Screen>
  );
}
