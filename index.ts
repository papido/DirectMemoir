import "expo-blob";
import { registerRootComponent } from "expo";
import App from "./App";

declare const ErrorUtils: any;

// Global error and unhandled promise tracking
const globalAny = globalThis as any;
if (
  typeof globalAny.HermesInternal === "object" &&
  globalAny.HermesInternal?.enablePromiseRejectionTracker
) {
  globalAny.HermesInternal.enablePromiseRejectionTracker({
    allRejections: true,
    onUnhandled: (id: any, rejection: any) => {
      console.error(
        "UNHANDLED_PROMISE_REJECTION:",
        id,
        rejection?.message,
        rejection?.stack || rejection,
      );
    },
  });
}

if (typeof ErrorUtils !== "undefined") {
  const defaultHandler = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: any, isFatal?: boolean) => {
    console.error("GLOBAL_ERROR:", error?.message, error?.stack || error);
    defaultHandler(error, isFatal);
  });
}

registerRootComponent(App);
