import { AppState, Platform } from "react-native";
import NativeComposer from "../../modules/scene-reference-composer";

let holders = 0;
let starting: Promise<void> = Promise.resolve();
let subscription: ReturnType<typeof AppState.addEventListener> | undefined;
let warnedAboutOldBuild = false;

/** Keep preparation alive until the server accepts the render, then release iOS time. */
export async function acquireBackgroundExecution(): Promise<() => void> {
  const begin = NativeComposer?.beginBackgroundExecution;
  const end = NativeComposer?.endBackgroundExecution;
  if (Platform.OS !== "ios") return () => {};
  if (!begin || !end) {
    if (!warnedAboutOldBuild) {
      warnedAboutOldBuild = true;
      console.warn("Rebuild the iOS development app to enable background scene submission.");
    }
    return () => {};
  }
  const beginSafely = () => begin().catch((error) => {
    console.warn("Could not extend scene submission background time:", error);
  });
  // Increment before awaiting native setup so preparation and admission can
  // transfer ownership without briefly ending the shared background task.
  holders++;
  if (holders === 1) {
    starting = beginSafely();
    subscription = AppState.addEventListener("change", (state) => {
      // An earlier iOS allowance may have expired while suspended. A resumed
      // submission gets a fresh allowance before another background transition.
      if (state === "active" && holders > 0) void beginSafely();
    });
  }
  await starting;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders--;
    if (holders === 0) {
      subscription?.remove();
      subscription = undefined;
      void end().catch((error) => console.warn("Could not end scene submission background time:", error));
    }
  };
}
