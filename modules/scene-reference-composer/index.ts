import { requireOptionalNativeModule } from "expo-modules-core";

export interface ComposerCapabilities {
  supported: boolean;
  neuralEngineAvailable: boolean;
  reason?: string;
}

export interface ExtractedPerson {
  id: number;
  uri: string;
  width: number;
  height: number;
}

export interface ComposedImage {
  uri: string;
  width: number;
  height: number;
}

interface SceneReferenceComposerNative {
  beginBackgroundExecution?: () => Promise<void>;
  endBackgroundExecution?: () => Promise<void>;
  getCapabilities(): Promise<ComposerCapabilities>;
  extractPeople(personUri: string): Promise<ExtractedPerson[]>;
  compose(cutoutUri: string, backgroundUri: string): Promise<ComposedImage>;
}

// Older binaries and non-Apple platforms can still start the app safely.
export default requireOptionalNativeModule<SceneReferenceComposerNative>(
  "SceneReferenceComposer",
);
