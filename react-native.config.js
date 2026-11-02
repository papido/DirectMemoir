// A rollout switch for builds made before ad-network registration is complete.
// Keep the native and bundled JS flag identical in EAS and local prebuilds.
const disabled = process.env.EXPO_PUBLIC_LEVELPLAY_NATIVE_ENABLED !== 'true';
module.exports = {
  dependencies: disabled ? {
    'unity-levelplay-mediation': { platforms: { ios: null, android: null } },
    'react-native-google-mobile-ads': { platforms: { ios: null, android: null } },
  } : {},
};
