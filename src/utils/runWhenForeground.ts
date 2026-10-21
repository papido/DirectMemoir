import { AppState } from "react-native";

/** Run a UI action once the app is active; return a cancellation function. */
export function runWhenForeground(action: () => void): () => void {
  let finished = false;
  let subscription: ReturnType<typeof AppState.addEventListener> | undefined;
  const run = () => {
    if (finished || AppState.currentState !== "active") return;
    finished = true;
    subscription?.remove();
    action();
  };
  if (AppState.currentState === "active") {
    run();
  } else {
    subscription = AppState.addEventListener("change", run);
    // Cover a foreground transition while registering the listener.
    run();
  }
  return () => {
    finished = true;
    subscription?.remove();
  };
}
