import { useEffect, useState } from "react";
import { Text, View } from "react-native";

export default function SpikeDb() {
  const [count, setCount] = useState<string>("pending");
  useEffect(() => {
    void (async () => {
      try {
        const { openExpoDb } = await import("../db/expo-db");
        const db = await openExpoDb("spike.db");
        db.exec("CREATE TABLE IF NOT EXISTS spike (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT)");
        const rows = db.all("SELECT COUNT(*) AS n FROM spike") as { n: number }[];
        const before = rows[0]?.n ?? -1;
        if (before === 0) db.run("INSERT INTO spike (v) VALUES (?)", ["kept"]);
        setCount(`rows-before:${before}`);
      } catch (error) {
        setCount(`error:${String(error)}`);
      }
    })();
  }, []);
  return (
    <View>
      <Text testID="spike-result">{count}</Text>
    </View>
  );
}
