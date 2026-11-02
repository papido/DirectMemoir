import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { adDoNotSell, nativeAdsAvailable } from '../services/rewardedAds';
import { useFreeRewardsStore } from '../stores/freeRewardsStore';

export function AdPrivacyControls() {
  const r = useFreeRewardsStore();
  const [working, setWorking] = useState(false);
  useEffect(() => {
    void adDoNotSell().then(value => useFreeRewardsStore.setState({ adDoNotSell: value })).catch(() => {});
  }, []);
  if (!nativeAdsAvailable()) return null;
  const disabled = working || r.busy || r.adLoading;
  return <View style={styles.container}>
    <Pressable accessibilityRole="button" disabled={disabled} onPress={async () => {
      setWorking(true);
      try {
        await r.adPrivacy();
        if (!useFreeRewardsStore.getState().error) Alert.alert('Ad privacy', 'Your available consent choices have been updated. You can also turn off ad data sharing below.');
      } finally { setWorking(false); }
    }}><Text style={styles.link}>Ad privacy choices</Text></Pressable>
    <View style={styles.row}>
      <View style={styles.copy}><Text style={styles.label}>Do not sell or share my ad data</Text>
        <Text style={styles.note}>Send this preference to supported ad partners.</Text></View>
      <Switch accessibilityLabel="Do not sell or share my ad data" value={r.adDoNotSell} disabled={disabled}
        onValueChange={async value => { setWorking(true); try { await r.setAdDataSharing(value); } finally { setWorking(false); } }} />
    </View>
  </View>;
}
const styles = StyleSheet.create({
  container: { marginTop: 12, width: '100%' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  copy: { flex: 1 }, link: { color: '#67E8F9', fontSize: 12, paddingVertical: 10 },
  label: { color: '#CBD5E1', fontSize: 12 }, note: { color: '#94A3B8', fontSize: 11, marginTop: 3 },
});
