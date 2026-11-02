import React, { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { Gift, X, ClipboardList, ArrowLeft, ShieldCheck, Play } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { WebView } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFreeRewardsStore } from '../stores/freeRewardsStore';
import { useAuthStore } from '../stores/authStore';
import { THEME } from '../constants/theme';
import { AdPrivacyControls } from './AdPrivacyControls';
import { nativeAdsAvailable } from '../services/rewardedAds';
import { CPX_RESEARCH_ENABLED } from '../services/freeRewards';
import { adWait, adWaitLabel } from '../services/adTiming';

export function FreeRewardsModal() {
  const r = useFreeRewardsStore();
  const accountId = useAuthStore(s => s.session?.user.id);
  const insets = useSafeAreaInsets();
  const [wallError, setWallError] = useState(false);
  const [browserURL, setBrowserURL] = useState<string | null>(null);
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
      if (elapsed % 120 === 0) void useFreeRewardsStore.getState().checkSurveys();
    }, 1000);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setTimerTick(value => value + 1);
        void useFreeRewardsStore.getState().refresh();
        void useFreeRewardsStore.getState().checkSurveys();
      }
    });
    return () => { clearInterval(tick); sub.remove(); };
  }, [r.visible]);
  useEffect(() => { setWallError(false); setBrowserURL(null); }, [r.wall?.url]);

  const state = r.status;
  const adsAvailable = nativeAdsAvailable() && !!state?.adsEnabled;
  const cpxAvailable = CPX_RESEARCH_ENABLED && !!state?.cpxEnabled;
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
  const close = () => { if (r.wall) r.closeWall(); else r.close(); };
  return (
    <Modal visible={r.visible} transparent animationType="fade" onRequestClose={close}>
      <View style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
        <View style={[styles.card, r.wall && styles.wallCard]}>
          {r.wall ? <>
            <View style={styles.wallHeader}>
              <Pressable accessibilityRole="button" accessibilityLabel="Back to free credits" hitSlop={10} onPress={r.closeWall}><ArrowLeft color="#FFF" size={22} /></Pressable>
              <Text style={styles.wallTitle}>{r.wall.provider === 'cpx' ? 'Quick survey' : 'Games & tasks'}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close free credits" hitSlop={10} onPress={r.close}><X color="#FFF" size={22} /></Pressable>
            </View>
            <Text style={styles.wallNote}>$0.13 in verified rewards = 1 credit. Rewards may take time to confirm.</Text>
            {wallError ? <View style={styles.wallError}><Text style={styles.description}>This page could not load. Go back and try again.</Text><Pressable onPress={r.closeWall}><Text style={styles.link}>Back to rewards</Text></Pressable></View>
              : Platform.OS === 'web' ? <View style={styles.wallError}><Text style={styles.description}>Open this reward in the DirectMemoir mobile app.</Text></View>
              : <WebView key={r.wall.url} source={{ uri: browserURL || r.wall.url }} style={styles.webview}
                  originWhitelist={['*']}
                  mixedContentMode="never" allowFileAccess={false} javaScriptCanOpenWindowsAutomatically={false}
                  onError={() => setWallError(true)} onHttpError={event => { if (event.nativeEvent.url === r.wall?.url) setWallError(true); }}
                  onShouldStartLoadWithRequest={request => {
                    if (/^https:\/\/(apps\.apple\.com|play\.google\.com)\//.test(request.url)) {
                      void Linking.openURL(request.url).catch(() => setWallError(true)); return false;
                    }
                    if (request.url === 'about:blank' || request.url.startsWith('https://')) return true;
                    if (request.url.startsWith('market://') || request.url.startsWith('itms-apps://')) void Linking.openURL(request.url).catch(() => setWallError(true));
                    return false;
                  }}
                  onOpenWindow={event => {
                    const url = event.nativeEvent.targetUrl;
                    if (/^https:\/\/(apps\.apple\.com|play\.google\.com)\//.test(url)) void Linking.openURL(url).catch(() => setWallError(true));
                    else if (url.startsWith('https://')) setBrowserURL(url);
                  }}
                />}
          </> : <ScrollView contentContainerStyle={styles.content} bounces={false}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close free credits" disabled={r.busy || r.adChecking || r.adLoading} onPress={r.close} style={styles.close} hitSlop={12}><X size={22} color={THEME.colors.textMuted} /></Pressable>
            <LinearGradient colors={['#10B981', '#06B6D4']} style={styles.gift}><Gift size={30} color="#FFF" /></LinearGradient>
            <Text style={styles.eyebrow}>A LITTLE EXTRA FOR YOUR NEXT FILM</Text>
            <Text style={styles.title}>Earn free credits</Text>
              <Text style={styles.description}>{adsAvailable ? (cpxAvailable ? 'Complete ads to build progress toward a credit, or earn credits with a short survey.' : 'Complete rewarded ads to build progress toward a credit.') : (cpxAvailable ? 'Rewarded ads are currently unavailable. Earn progress with a short survey. Every $0.13 in verified survey rewards earns 1 credit.' : 'Rewarded ads and CPX Research surveys are currently unavailable.')}</Text>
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
              <View style={styles.wallet}><Text style={styles.walletLabel}>Saved reward progress</Text><Text style={styles.walletValue}>${(Math.max(0, state?.offerMicros || 0) / 1000000).toFixed(3)} / $0.13</Text></View>
              {cpxAvailable && <>
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: r.busy || r.surveysLoading || !r.surveys?.available }} disabled={r.busy || r.surveysLoading || !r.surveys?.available} onPress={r.openSurvey} style={[styles.option, (r.busy || r.surveysLoading || !r.surveys?.available) && styles.disabled]}>
                <ClipboardList size={23} color="#67E8F9" /><View style={styles.optionCopy}><Text style={styles.buttonText}>Take a Quick Survey</Text><Text style={styles.optionSub}>{r.surveysLoading ? 'Checking short surveys…' : r.surveys?.available ? 'CPX Research · 5 minutes or less' : 'No short surveys available right now'}</Text></View>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={r.surveysLoading} onPress={r.checkSurveys}><Text style={styles.link}>Check survey availability again</Text></Pressable>
              <Text style={styles.helper}>Small survey rewards add up. Unconverted progress stays in your account. Credits are for your own account and cannot be transferred.</Text>
              </>}
              <AdPrivacyControls />
            {r.notice && <Text accessibilityLiveRegion="polite" style={styles.notice}>{r.notice}</Text>}
            {r.error && <Text accessibilityLiveRegion="polite" style={styles.error}>{r.error}</Text>}
            <View style={styles.verified}><ShieldCheck size={14} color={THEME.colors.textDim} /><Text style={styles.verifiedText}>Credits are added after reward verification.</Text></View>
          </ScrollView>}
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
  wallCard: { flex: 1, overflow: 'hidden', maxWidth: 700 }, wallHeader: { flexDirection: 'row', justifyContent: 'space-between', padding: 18, alignItems: 'center' },
  wallTitle: { fontSize: 16, fontWeight: '700', color: '#FFF' }, wallNote: { color: THEME.colors.textMuted, fontSize: 11, paddingHorizontal: 16, paddingBottom: 14 },
  webview: { flex: 1, backgroundColor: THEME.colors.surface }, wallError: { flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center' },
});
