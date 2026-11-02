module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_LEVELPLAY_NATIVE_ENABLED !== 'true') return config;
  const production = process.env.EAS_BUILD_PROFILE === 'production';
  const iosAppId = process.env.ADMOB_APP_ID_IOS;
  const androidAppId = process.env.ADMOB_APP_ID_ANDROID;
  if (production && (!iosAppId || !androidAppId)) {
    throw new Error('Rewarded-ad production builds require ADMOB_APP_ID_IOS and ADMOB_APP_ID_ANDROID.');
  }
  return {
    ...config,
    plugins: [...config.plugins,
      ['expo-location', {
        locationWhenInUsePermission: false,
        locationAlwaysPermission: false,
        locationAlwaysAndWhenInUsePermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      }],
      ['react-native-google-mobile-ads', {
        // This module supplies Google UMP consent. LevelPlay runs mediation.
        androidSdk: 'nextgen',
        iosAppId: iosAppId || 'ca-app-pub-3940256099942544~1458002511',
        androidAppId: androidAppId || 'ca-app-pub-3940256099942544~3347511713',
        delayAppMeasurementInit: true,
        userTrackingUsageDescription: 'Allow DirectMemoir and its advertising partners to use your device identifier to show relevant ads and measure ad performance.',
      }],
      './plugins/withLevelPlay',
    ],
  };
};
