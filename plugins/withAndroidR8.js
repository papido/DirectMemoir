const { withGradleProperties } = require("@expo/config-plugins");

module.exports = function withAndroidR8(config) {
  return withGradleProperties(config, (mod) => {
    const property = mod.modResults.find(
      (entry) =>
        entry.type === "property" &&
        entry.key === "android.enableMinifyInReleaseBuilds",
    );

    if (property) {
      property.value = "true";
    } else {
      mod.modResults.push({
        type: "property",
        key: "android.enableMinifyInReleaseBuilds",
        value: "true",
      });
    }

    return mod;
  });
};
