import { useCallback, useEffect, useRef, useState } from "react";
import type { DoneFrame, FieldFrame, FieldName } from "@field/shared";
import type { ExtractionConfig, ExtractionConnection, ExtractionEvents } from "./connect";
import { applyFieldFrame, editField, type FieldsState } from "./fields";
import type { TranscriptSource } from "./transcript-source";

export type ExtractionStatus = "idle" | "listening" | "done" | "error";

export type UseExtractionDeps = {
  connect(config: ExtractionConfig, events: ExtractionEvents): ExtractionConnection;
};

export function useExtraction(deps: UseExtractionDeps) {
  const [fields, setFields] = useState<FieldsState>({});
  const [status, setStatus] = useState<ExtractionStatus>("idle");
  const [transcript, setTranscript] = useState("");
  const [done, setDone] = useState<DoneFrame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connRef = useRef<ExtractionConnection | null>(null);
  const sourceRef = useRef<TranscriptSource | null>(null);
  const sessionRef = useRef(0);

  const stop = useCallback(() => {
    sessionRef.current += 1;
    sourceRef.current?.stop();
    connRef.current?.close();
    sourceRef.current = null;
    connRef.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const clear = useCallback(
    (next: ExtractionStatus) => {
      stop();
      setFields({});
      setTranscript("");
      setDone(null);
      setError(null);
      setStatus(next);
    },
    [stop],
  );
  const reset = useCallback(() => clear("idle"), [clear]);

  const start = useCallback(
    (config: ExtractionConfig, source: TranscriptSource) => {
      clear("listening");
      const session = sessionRef.current;
      let settled = false;
      const settle = (next: "done" | "error", message?: string): boolean => {
        if (settled || sessionRef.current !== session) return false;
        settled = true;
        if (message !== undefined) setError(message);
        setStatus(next);
        return true;
      };
      const conn = deps.connect(config, {
        onFrame(frame) {
          if (frame.type === "field") setFields((s) => applyFieldFrame(s, frame));
          else if (frame.type === "done") {
            if (settle("done")) setDone(frame);
          } else settle("error", frame.message);
        },
        onError: (e) => settle("error", e.message),
        onClose: () => settle("error", "stream_closed"),
      });
      connRef.current = conn;
      sourceRef.current = source;
      conn.send({ type: "start" });
      source.start({
        onPartial(text) {
          setTranscript(text);
          conn.send({ type: "partial", text });
        },
        onFinal(text) {
          setTranscript(text);
          conn.send({ type: "final", text });
        },
        onEnd: () => conn.send({ type: "end" }),
        onError: (e) => settle("error", e.message),
      });
    },
    [deps, clear],
  );

  const edit = useCallback(
    (name: FieldName, value: FieldFrame["value"]) => setFields((s) => editField(s, name, value)),
    [],
  );

  return { fields, status, transcript, done, error, start, reset, edit };
}
