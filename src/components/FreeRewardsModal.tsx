import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Gift, X, ShieldCheck, Play } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFreeRewardsStore } from '../stores/freeRewardsStore';
import { useAuthStore } from '../stores/authStore';
import { THEME } from '../constants/theme';
import { AdPrivacyControls } from './AdPrivacyControls';
import { nativeAdsAvailable } from '../services/rewardedAds';
import { adWait, adWaitLabel } from '../services/adTiming';

export function FreeRewardsModal() {
  const r = useFreeRewardsStore();
  const accountId = useAuthStore(s => s.session?.user.id);
  const insets = useSafeAreaInsets();
  const [, setTimerTick] = useState(0);
  useEffect(() => () => { useFreeRewardsStore.getState().reset(); }, []);
  useEffect(() => {
    if (r.owner && r.owner !== accountId) r.reset();
  }, [accountId, r.owner]);
  useEffect(() => {
    if (!r.visible) return;
    let elapsed = 0;
    const tick = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      setTimerTick(value => value + 1);
      elapsed++;
      if (elapsed % 5 === 0) void useFreeRewardsStore.getState().refresh();
    }, 1000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setTimerTick(value => value + 1);
        void useFreeRewardsStore.getState().refresh();
      }
    });
    return () => { clearInterval(tick); sub.remove(); };
  }, [r.visible]);

  const state = r.status;
  const adsAvailable = nativeAdsAvailable() && !!state?.adsEnabled;
  const adPending = !!state?.adPendingId;
  const adLimitReached = (state?.adRemaining ?? 0) < 1;
  const wait = adWait(state, r.adStatusReceivedAt);
  const adWaiting = wait.seconds > 0;
  const networkBlocked = Platform.OS === 'ios' && r.adNetworkStatus === 'blocked';
  const networkUnavailable = Platform.OS === 'ios' && (r.adNetworkStatus === 'blocked' || r.adNetworkStatus === 'checking');
  const adButtonDisabled = r.busy || r.adChecking || r.adLoading || adPending || adLimitReached || adWaiting || networkUnavailable;
  const adButtonText = networkBlocked ? 'Ads unavailable on this network'
    : networkUnavailable ? (r.adNetworkStatus === 'unavailable' ? 'Connection check unavailable' : 'Checking connection…')
    : adLimitReached ? 'Daily ad limit reached'
    : adWaiting ? `${wait.cooldown ? 'Ad cooldown' : 'Next ad in'} ${adWaitLabel(wait.seconds)}`
    : adPending ? 'Waiting for ad confirmation…' : r.adChecking ? 'Checking connection…'
    : r.adLoading ? 'Finding an ad…' : r.busy ? 'Starting ad…' : 'Watch an ad · Earn progress';
  return (
    <Modal visible={r.visible} transparent animationType="fade" onRequestClose={r.close}>
      <View style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.card}>
          <ScrollView contentContainerStyle={styles.content} bounces={false}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close free credits" disabled={r.busy || r.adChecking || r.adLoading} onPress={r.close} style={styles.close} hitSlop={12}><X size={22} color={THEME.colors.textMuted} /></Pressable>
            <LinearGradient colors={['#10B981', '#06B6D4']} style={styles.gift}><Gift size={30} color="#FFF" /></LinearGradient>
            <Text style={styles.eyebrow}>A LITTLE EXTRA FOR YOUR NEXT FILM</Text>
            <Text style={styles.title}>Earn free credits</Text>
              <Text style={styles.description}>{adsAvailable ? 'Complete rewarded ads to build progress toward a credit.' : 'Rewarded ads are currently unavailable.'}</Text>
              {adsAvailable && <>
                <View accessibilityLiveRegion="polite" style={styles.rewardDisclosure}>
                  <Text style={styles.rewardDisclosureTitle}>When ad rewards arrive</Text>
                  <Text style={styles.rewardDisclosureText}>Ad revenue is verified from LevelPlay reports, so progress is not immediate. It usually appears about 3½–4½ days after watching and may take longer. Ad earnings vary, and an ad can earn $0. Each $0.13 of confirmed revenue progress earns 1 credit.</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={adButtonText}
                  accessibilityState={{ disabled: adButtonDisabled, busy: r.adChecking || r.adLoading || r.busy }}
                  disabled={adButtonDisabled}
                  onPress={r.watchAd}
                  style={[styles.option, adButtonDisabled && styles.disabled]}>
                  {r.adChecking || r.adLoading ? <ActivityIndicator color="#6EE7B7" /> : <Play size={23} color="#6EE7B7" />}<View style={styles.optionCopy}>
                    <Text style={styles.buttonText}>{adButtonText}</Text>
                    <Text style={styles.optionSub}>{state.adRemaining ?? 0} of {state.adDailyLimit ?? 20} ad starts left today · {wait.cooldown ? (state.adBatchLimit ?? 5) : (state.adBatchCompleted ?? 0)}/{state.adBatchLimit ?? 5} completed in this group</Text>
                  </View>
                </Pressable>
                {networkUnavailable && r.adNetworkStatus !== 'checking' && <>
                  <Text style={styles.helper}>Turn off your VPN or try another network, then check again.</Text>
                  <Pressable accessibilityRole="button" onPress={r.checkAdNetwork}><Text style={styles.link}>Check connection again</Text></Pressable>
                </>}
                {Platform.OS === 'android' && <View style={styles.locationOption}>
                  <View style={styles.optionCopy}>
                    <Text style={styles.buttonText}>Compare location country (optional)</Text>
                    <Text style={styles.optionSub}>Uses your device’s location service when you tap Watch. DirectMemoir receives only the country for comparison. You can earn rewards with this off.</Text>
                  </View>
                  <Switch accessibilityLabel="Compare location country (optional)" value={r.locationChecksEnabled}
                    disabled={r.busy || r.adChecking || r.adLoading} onValueChange={r.setLocationChecks} />
                </View>}
                <Text style={styles.helper}>You can stop at any time. Wait 15 seconds between ads, with a 10-minute cooldown after every 5 confirmed completions. Up to {state.adDailyLimit ?? 20} ad starts per day, resetting at midnight UTC. Skipped or abandoned ads use a daily slot. Reports are checked daily; unmatched or delayed reports may take longer to confirm. A credit is added when confirmed progress reaches $0.13.</Text>
                <View style={styles.wallet}><Text style={styles.walletLabel}>Ad reward progress{state.adRevenuePending ? ` · ${state.adRevenuePending} awaiting confirmation` : ''}</Text><Text style={styles.walletValue}>${(Math.floor((state.adRevenueNanos || 0) / 100000) / 10000).toFixed(4)} / $0.13</Text></View>
              </>}
              <AdPrivacyControls />
            {r.notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{r.notice}</Text>}
            {r.error && <Text accessibilityLiveRegion="polite" style={styles.error}>{r.error}</Text>}
            <View style={styles.verified}><ShieldCheck size={14} color={THEME.colors.textDim} /><Text style={styles.verifiedText}>Credits are added after reward verification.</Text></View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', paddingHorizontal: 18 },
  card: { backgroundColor: THEME.colors.surface, borderRadius: 26, maxHeight: '100%', width: '100%', maxWidth: 480, alignSelf: 'center', borderWidth: 1, borderColor: THEME.colors.border },
  content: { padding: 24, alignItems: 'center' }, close: { alignSelf: 'flex-end' },
  gift: { width: 66, height: 66, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 22 },
  eyebrow: { color: '#6EE7B7', fontSize: 9, letterSpacing: 1.3, fontWeight: '800', textAlign: 'center' },
  title: { fontSize: 28, fontWeight: '800', color: '#FFF', marginTop: 8 },
  description: { color: THEME.colors.textMuted, fontSize: 14, lineHeight: 22, textAlign: 'center' },
  progress: { flexDirection: 'row', gap: 12, marginTop: 26 },
  step: { width: 38, height: 38, borderRadius: 19, backgroundColor: THEME.colors.surfaceHighlight, alignItems: 'center', justifyContent: 'center' },
  stepDone: { backgroundColor: '#047857' }, stepText: { color: '#FFF', fontWeight: '700' },
  progressLabel: { color: '#CBD5E1', fontSize: 12, marginTop: 12, marginBottom: 22 },
  primaryButton: { backgroundColor: '#059669', borderRadius: 14, padding: 17, flexDirection: 'row', gap: 10, width: '100%', justifyContent: 'center', alignItems: 'center' },
  buttonText: { color: '#FFF', fontWeight: '700', fontSize: 13 }, disabled: { opacity: 0.45 },
  helper: { color: THEME.colors.textMuted, fontSize: 12, lineHeight: 19, textAlign: 'center', marginTop: 14 },
  rewardDisclosure: { width: '100%', backgroundColor: '#102B2A', borderColor: '#1F5A50', borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 16 },
  rewardDisclosureTitle: { color: '#A7F3D0', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  rewardDisclosureText: { color: '#D1D5DB', fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 6 },
  wallet: { width: '100%', backgroundColor: '#0D2427', borderRadius: 14, padding: 16, marginTop: 22, marginBottom: 8 },
  walletLabel: { color: '#94A3B8', fontSize: 12 }, walletValue: { color: '#6EE7B7', fontSize: 21, fontWeight: '700', marginTop: 5 },
  option: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, backgroundColor: THEME.colors.surfaceHighlight, borderRadius: 14, marginTop: 12 },
  optionCopy: { flex: 1 }, optionSub: { color: THEME.colors.textMuted, fontSize: 11, marginTop: 6 },
  locationOption: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  link: { color: '#67E8F9', fontSize: 12, paddingVertical: 15 },
  notice: { color: '#6EE7B7', textAlign: 'center', marginTop: 16, lineHeight: 20 },
  error: { color: '#FCA5A5', fontSize: 12, textAlign: 'center', marginTop: 14, lineHeight: 19 },
  verified: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 24 }, verifiedText: { color: THEME.colors.textDim, fontSize: 10 },
});
