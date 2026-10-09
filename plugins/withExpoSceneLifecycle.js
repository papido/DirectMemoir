const { withAppDelegate, withInfoPlist } = require("@expo/config-plugins");

// iOS 27 requires UIScene adoption. Expo owns the scene window and forwards
// lifecycle events and deep links to the app delegate and its subscribers.
module.exports = function withExpoSceneLifecycle(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: "Default Configuration",
            UISceneDelegateClassName: "EXExpoAppSceneDelegate",
          },
        ],
      },
    };
    return mod;
  });

  return withAppDelegate(config, (mod) => {
    if (mod.modResults.language !== "swift") {
      throw new Error("Expo scene lifecycle requires a Swift AppDelegate.");
    }
    let contents = mod.modResults.contents;
    if (!contents.includes("ExpoReactNativeFactoryProvider")) {
      const declaration = "class AppDelegate: ExpoAppDelegate {";
      if (!contents.includes(declaration)) {
        throw new Error("Cannot configure Expo scene lifecycle: unexpected AppDelegate declaration.");
      }
      contents = contents.replace(
        declaration,
        "class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {"
      );
    }
    const legacyStartup = /#if os\(iOS\) \|\| os\(tvOS\)\s+window = UIWindow\(frame: UIScreen\.main\.bounds\)\s+factory\.startReactNative\([\s\S]*?\)\s*#endif/;
    contents = contents.replace(legacyStartup,
      "    // ExpoAppSceneDelegate creates the scene window and starts React Native.");
    if (contents.includes("factory.startReactNative(")) {
      throw new Error("Cannot configure Expo scene lifecycle: unexpected legacy React Native startup.");
    }
    mod.modResults.contents = contents;
    return mod;
  });
};
