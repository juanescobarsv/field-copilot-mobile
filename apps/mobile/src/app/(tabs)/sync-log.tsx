import { Panel, Screen, StatusPill } from "../../components";

export default function SyncLog() {
  return (
    <Screen>
      <Panel title="Sync log">
        <StatusPill status="warning" label="Not built yet" />
      </Panel>
    </Screen>
  );
}
