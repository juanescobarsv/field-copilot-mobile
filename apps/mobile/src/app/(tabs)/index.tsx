import { apiEnv } from "../../boot";
import { CaptureScreen, type CaptureDeps } from "../../capture/CaptureScreen";
import { connectExtraction } from "../../extraction/connect";

const deps: CaptureDeps = {
  connect: connectExtraction,
  timers: {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
  env: apiEnv(),
  loadSpeech: async () => (await import("../../extraction/device-speech")).expoSpeech,
};

export default function Capture() {
  return <CaptureScreen deps={deps} />;
}
