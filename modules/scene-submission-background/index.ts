import { requireOptionalNativeModule } from "expo-modules-core";

interface SceneSubmissionBackgroundNative {
  beginBackgroundExecution?: () => Promise<void>;
  endBackgroundExecution?: () => Promise<void>;
}

export default requireOptionalNativeModule<SceneSubmissionBackgroundNative>(
  "SceneSubmissionBackground",
);
