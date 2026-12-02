import { Platform } from "react-native";
import { ExpoSpeechRecognitionModule } from "expo-speech-recognition";
import type { SpeechModule } from "./transcript-source";

const ANDROID_TRUE_ON_DEVICE_API = 33;

export function supportsOnDeviceOn(
  os: string,
  version: string | number,
  librarySupports: boolean,
): boolean {
  if (os === "android" && Number(version) < ANDROID_TRUE_ON_DEVICE_API) return false;
  return librarySupports;
}

export const expoSpeech: SpeechModule = {
  start: (options) => ExpoSpeechRecognitionModule.start(options),
  supportsOnDevice: () =>
    supportsOnDeviceOn(
      Platform.OS,
      Platform.Version,
      ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
    ),
  requestPermissions: async () =>
    (await ExpoSpeechRecognitionModule.requestPermissionsAsync()).granted,
  stop: () => ExpoSpeechRecognitionModule.stop(),
  onResult: (listener) =>
    ExpoSpeechRecognitionModule.addListener("result", (e) => {
      const transcript = e.results[0]?.transcript;
      if (transcript) listener({ isFinal: e.isFinal, transcript });
    }),
  onEnd: (listener) => ExpoSpeechRecognitionModule.addListener("end", () => listener()),
  onError: (listener) =>
    ExpoSpeechRecognitionModule.addListener("error", (e) =>
      listener({ error: e.error, message: e.message }),
    ),
};
