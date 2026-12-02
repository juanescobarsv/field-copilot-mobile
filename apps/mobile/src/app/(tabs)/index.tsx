import { Button, Panel, Screen, StatusPill } from "../../components";
import { useTheme } from "../../theme";

export default function Capture() {
  const { name, setMode } = useTheme();
  return (
    <Screen>
      <Panel title="Capture">
        <StatusPill status="warning" label="Not built yet" />
      </Panel>
      <Button
        label={`Theme: ${name}. Switch`}
        variant="secondary"
        onPress={() => setMode(name === "dark" ? "light" : "dark")}
      />
    </Screen>
  );
}
