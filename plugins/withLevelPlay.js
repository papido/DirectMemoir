const { withAppBuildGradle, withProjectBuildGradle, withPodfile, withInfoPlist,
  withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');
const { mergeContents } = require('@expo/config-plugins/build/utils/generateCode');
const skan = require('../config/levelplay-skadnetwork-ids.json');

// Keep Google adapter SDKs aligned with react-native-google-mobile-ads 17.4.0:
// Android Next Gen 1.5.0; iOS Google Mobile Ads 13.10.0.
const androidAdapters = {
  admob: '5.18.0', unityads: '5.15.0', facebook: '5.6.0',
  mintegral: '5.23.0', pangle: '5.27.0',
};
const iosAdapters = {
  AdMob: '5.15.0.0', UnityAds: '5.13.0.0', Facebook: '5.6.0.0',
  Mintegral: '5.22.0.0', Pangle: '5.38.0.0',
};
function block(source, tag, content) {
  const start = `// @generated begin ${tag}`;
  const end = `// @generated end ${tag}`;
  const begin = source.indexOf(start);
  if (begin !== -1) source = source.slice(0, begin) + source.slice(source.indexOf(end, begin) + end.length);
  return `${source.trimEnd()}\n\n${start}\n${content}\n${end}\n`;
}
module.exports = function withLevelPlay(config) {
  config = withAppBuildGradle(config, mod => {
    if (mod.modResults.language !== 'groovy') throw new Error('LevelPlay requires a Groovy app build.gradle.');
    mod.modResults.contents = block(mod.modResults.contents, 'levelplay-adapters',
      `dependencies {\n${Object.entries(androidAdapters).map(([name, version]) =>
        `  implementation 'com.unity3d.ads-mediation:${name}-adapter:${version}'`).join('\n')}\n` +
      "  implementation 'com.google.android.gms:play-services-ads-identifier:18.0.1'\n" +
      "  implementation 'com.google.android.gms:play-services-appset:16.0.2'\n}");
    return mod;
  });
  config = withProjectBuildGradle(config, mod => {
    mod.modResults.contents = block(mod.modResults.contents, 'levelplay-repositories',
      `allprojects { repositories {\n` +
      `  maven { url 'https://dl-maven-android.mintegral.com/repository/mbridge_android_sdk_oversea' }\n` +
      `  maven { url 'https://artifact.bytedance.com/repository/pangle' }\n} }`);
    return mod;
  });
  config = withPodfile(config, mod => {
    mod.modResults.contents = mergeContents({
      tag: 'levelplay-adapters', src: mod.modResults.contents,
      newSrc: Object.entries(iosAdapters).map(([name, version]) => `  pod 'IronSource${name}Adapter', '${version}'`).join('\n'),
      anchor: /use_expo_modules!/, offset: 1, comment: '#',
    }).contents;
    return mod;
  });
  config = withInfoPlist(config, mod => {
    const ids = new Set((mod.modResults.SKAdNetworkItems || []).map(x => x.SKAdNetworkIdentifier));
    skan.ids.forEach(id => ids.add(id));
    mod.modResults.SKAdNetworkItems = [...ids].sort().map(SKAdNetworkIdentifier => ({ SKAdNetworkIdentifier }));
    mod.modResults.NSAdvertisingAttributionReportEndpoint = 'https://postbacks-is.com';
    mod.modResults.NSAppTransportSecurity = { NSAllowsArbitraryLoads: true };
    return mod;
  });
  config = withDangerousMod(config, ['android', async mod => {
    const rules = path.join(mod.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
    const rule = '-keep class com.bytedance.sdk.** { *; }';
    const previous = fs.existsSync(rules) ? fs.readFileSync(rules, 'utf8') : '';
    if (!previous.includes(rule)) fs.writeFileSync(rules, `${previous.trimEnd()}\n\n# Pangle rewarded ads\n${rule}\n`);
    return mod;
  }]);
  return withAndroidManifest(config, mod => {
    mod.modResults.manifest['uses-permission'] ||= [];
    for (const permission of ['com.google.android.gms.permission.AD_ID', 'android.permission.ACCESS_NETWORK_STATE']) {
      if (!mod.modResults.manifest['uses-permission'].some(x => x.$['android:name'] === permission)) {
        mod.modResults.manifest['uses-permission'].push({ $: { 'android:name': permission } });
      }
    }
    return mod;
  });
};
