const { withPodfile } = require("@expo/config-plugins");

// RevenueCat 5.32.0's implicit memberwise initializer becomes ambiguous with
// newer Swift compilers. Apply the upstream initializer relocation after Pods
// have been installed, including in EAS and regenerated native projects.
module.exports = function withRevenueCatSwiftFix(config) {
  return withPodfile(config, (mod) => {
    const marker = "patch_revenuecat_swift!";
    if (!mod.modResults.contents.includes(marker)) {
      const hook = "post_install do |installer|";
      if (!mod.modResults.contents.includes(hook)) {
        throw new Error("RevenueCat Swift compatibility fix requires the Expo Podfile post_install hook.");
      }
      mod.modResults.contents = mod.modResults.contents.replace(hook, `${hook}
    require File.join(__dir__, '..', 'scripts', 'fix-revenuecat-swift')
    revenuecat_target = installer.pod_targets.find { |target| target.pod_name == 'RevenueCat' }
    patch_revenuecat_swift!(installer.sandbox.root.to_s, revenuecat_target&.root_spec&.version&.to_s)`);
    }
    return mod;
  });
};
