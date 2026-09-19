import React, { useRef, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Animated,
  PanResponder,
  Dimensions,
} from 'react-native';
import { X, Zap, Sparkles, Check, Film, ShieldCheck, Gift } from 'lucide-react-native';
import { usePaywallStore } from '../stores/paywallStore';
import { useAuthStore } from '../stores/authStore';
import { CreditPackage } from '../types';
import { THEME } from '../constants/theme';

const SCREEN_HEIGHT = Dimensions.get('window').height;

interface PaywallModalProps {
  visible?: boolean;
  onDismiss?: () => void;
}

export const PaywallModal: React.FC<PaywallModalProps> = ({ visible, onDismiss }) => {
  const {
    isOpen: storeIsOpen,
    packages,
    selectedPackage,
    selectPackage,
    buyPackage,
    restore,
    isPurchasing,
    error,
    successMessage,
    closePaywall,
  } = usePaywallStore();

  const isVisible = visible !== undefined ? visible : storeIsOpen;

  const credits = useAuthStore((s) => s.user?.credits_balance ?? 0);

  // Animation values: backdrop fades in, sheet slides up from bottom
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;

  useEffect(() => {
    if (isVisible) {
      translateY.setValue(SCREEN_HEIGHT);
      backdropOpacity.setValue(0);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 250,
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 25,
          stiffness: 220,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [isVisible]);

  const animateDismiss = (callback?: () => void) => {
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SCREEN_HEIGHT,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(() => {
      closePaywall();
      if (onDismiss) {
        onDismiss();
      }
      if (callback) callback();
    });
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => Math.abs(gestureState.dy) > 2,
      onMoveShouldSetPanResponderCapture: (_, gestureState) => Math.abs(gestureState.dy) > 2,
      onPanResponderMove: (_, gestureState) => {
        if (gestureState.dy > 0) {
          translateY.setValue(gestureState.dy);
        }
      },
      onPanResponderRelease: (_, gestureState) => {
        if (gestureState.dy > 80 || gestureState.vy > 0.5) {
          animateDismiss();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            damping: 22,
            stiffness: 220,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateY, {
          toValue: 0,
          damping: 22,
          stiffness: 220,
          useNativeDriver: true,
        }).start();
      },
    })
  ).current;

  const handlePurchase = () => {
    if (selectedPackage) {
      buyPackage(selectedPackage);
    }
  };

  return (
    <Modal
      visible={isVisible}
      animationType="none"
      transparent
      onRequestClose={() => animateDismiss()}
    >
      <View style={styles.modalOverlay}>
        <Animated.View style={[styles.backdropBackground, { opacity: backdropOpacity }]}>
          <TouchableOpacity
            style={styles.dismissArea}
            activeOpacity={1}
            onPress={() => animateDismiss()}
          />
        </Animated.View>
        <Animated.View style={[styles.sheet, { transform: [{ translateY }] }]}>
          {/* Swipe Grabber Handle */}
          <View {...panResponder.panHandlers} style={styles.grabberHandleContainer}>
            <View style={styles.grabberBar} />
          </View>

          {/* Top Header */}
          <View style={styles.header}>
            <View style={styles.badgeRow}>
              <View style={styles.creditChip}>
                <Zap size={14} color="#F59E0B" fill="#F59E0B" />
                <Text style={styles.creditChipText}>{credits} Credits Left</Text>
              </View>
            </View>
            <TouchableOpacity onPress={() => animateDismiss()} style={styles.closeBtn} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
              <X size={20} color={THEME.colors.textMuted} />
            </TouchableOpacity>
          </View>

      <View style={styles.scrollContent}>
            {/* Title & Pitch */}
            <View style={styles.titleSection}>
              <View style={styles.crownIcon}>
                <Sparkles size={28} color="#F59E0B" />
              </View>
              <Text style={styles.mainTitle}>Get Film Credits</Text>
              <Text style={styles.mainSub}>
                1 Credit = 10s Scene Generation, Retake, or Friends Highlight. Master stitch is free with watermark or 1 credit for clean HD export.
              </Text>
            </View>

            {/* Error or Success feedback */}
            {error ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {successMessage ? (
              <View style={styles.successBanner}>
                <Check size={18} color="#10B981" />
                <Text style={styles.successText}>{successMessage}</Text>
              </View>
            ) : null}

            {/* Package Cards */}
            <View style={styles.packageList}>
              {packages.map((pkg: CreditPackage) => {
                const isSelected = selectedPackage?.id === pkg.id;
                const unitPrice = (parseFloat(pkg.priceString.replace('$', '')) / pkg.credits).toFixed(2);
                return (
                  <TouchableOpacity
                    key={pkg.id}
                    activeOpacity={0.8}
                    onPress={() => selectPackage(pkg)}
                    style={[
                      styles.packageCard,
                      isSelected && styles.selectedPackageCard,
                      pkg.popular && styles.popularCardBorder,
                    ]}
                  >
                    {pkg.popular && (
                      <View style={styles.popularBadge}>
                        <Text style={styles.popularBadgeText}>MOST POPULAR</Text>
                      </View>
                    )}
                    {pkg.bestValue && (
                      <View style={[styles.popularBadge, { backgroundColor: '#10B981' }]}>
                        <Text style={styles.popularBadgeText}>BEST VALUE</Text>
                      </View>
                    )}

                    <View style={styles.cardLeft}>
                      <View style={styles.radioOuter}>
                        {isSelected && <View style={styles.radioInner} />}
                      </View>
                      <View style={styles.packDetails}>
                        <Text style={styles.packageTitle}>{pkg.title}</Text>
                        <Text style={styles.packageSub}>{pkg.subtitle}</Text>
                      </View>
                    </View>

                    <View style={styles.cardRight}>
                      <Text style={styles.packagePrice}>{pkg.priceString}</Text>
                      <Text style={styles.perFilmText}>
                        ${unitPrice}/credit
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Features Checklist */}
            <View style={styles.featuresList}>
              <View style={styles.featureItem}>
                <Check size={16} color="#8B5CF6" style={styles.featCheck} />
                <Text style={styles.featureText}>10s photorealistic video scenes (Fal.ai MiniMax H3 Turbo)</Text>
              </View>
              <View style={styles.featureItem}>
                <Check size={16} color="#8B5CF6" style={styles.featCheck} />
                <Text style={styles.featureText}>Instant 10s Friends Highlights & comedy clips</Text>
              </View>
              <View style={styles.featureItem}>
                <Check size={16} color="#8B5CF6" style={styles.featCheck} />
                <Text style={styles.featureText}>Watermark-free master HD film export & camera roll download</Text>
              </View>
            </View>

            {/* Purchase CTA */}
            <TouchableOpacity
              style={styles.purchaseBtn}
              activeOpacity={0.8}
              onPress={handlePurchase}
              disabled={isPurchasing}
            >
              {isPurchasing ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <>
                  <Film size={18} color="#FFF" style={{ marginRight: 8 }} />
                  <Text style={styles.purchaseBtnText}>
                    Purchase {selectedPackage?.title} ({selectedPackage?.priceString})
                  </Text>
                </>
              )}
            </TouchableOpacity>

            {/* Free Referral Incentive Notice */}
            <View style={styles.referralHintCard}>
              <Gift size={14} color="#F59E0B" />
              <Text style={styles.referralHintText}>
                Want free credits? <Text style={{ color: '#F59E0B', fontWeight: '700' }}>Invite friends to your crew room</Text> to earn +1 credit for every friend who joins!
              </Text>
            </View>

            {/* Restore & Security */}
            <View style={styles.footerRow}>
              <TouchableOpacity onPress={restore} disabled={isPurchasing}>
                <Text style={styles.restoreText}>Restore Purchases</Text>
              </TouchableOpacity>
              <View style={styles.secureBadge}>
                <ShieldCheck size={12} color={THEME.colors.textMuted} />
                <Text style={styles.secureText}>Powered by RevenueCat</Text>
              </View>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdropBackground: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  dismissArea: {
    flex: 1,
  },
  sheet: {
    width: '100%',
    backgroundColor: THEME.colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: THEME.colors.border,
    paddingTop: 8,
    paddingHorizontal: 20,
    paddingBottom: 32,
  },
  grabberHandleContainer: {
    width: '100%',
    alignItems: 'center',
    paddingTop: 4,
    paddingBottom: 4,
    backgroundColor: 'transparent',
  },
  grabberBar: {
    width: 44,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  creditChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  creditChipText: {
    color: '#F59E0B',
    fontSize: 12,
    fontWeight: '700',
    marginLeft: 5,
  },
  closeBtn: {
    padding: 6,
    borderRadius: THEME.radius.full,
    backgroundColor: THEME.colors.surfaceHighlight,
  },
  scrollContent: {
    paddingBottom: 16,
  },
  titleSection: {
    alignItems: 'center',
    marginBottom: 20,
  },
  crownIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  mainTitle: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 6,
  },
  mainSub: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 12,
  },
  errorBanner: {
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    padding: 10,
    borderRadius: 8,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#EF4444',
  },
  errorText: {
    color: '#EF4444',
    fontSize: 12,
    textAlign: 'center',
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    padding: 10,
    borderRadius: 8,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#10B981',
  },
  successText: {
    color: '#10B981',
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 6,
  },
  packageList: {
    marginBottom: 16,
  },
  packageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    position: 'relative',
  },
  selectedPackageCard: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
  },
  popularCardBorder: {
    borderColor: 'rgba(245, 158, 11, 0.5)',
  },
  popularBadge: {
    position: 'absolute',
    top: -10,
    right: 16,
    backgroundColor: '#F59E0B',
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 4,
  },
  popularBadgeText: {
    color: '#000',
    fontSize: 10,
    fontWeight: '800',
  },
  cardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: THEME.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: THEME.colors.primary,
  },
  packDetails: {
    flex: 1,
  },
  packageTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
  },
  packageSub: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  cardRight: {
    alignItems: 'flex-end',
  },
  packagePrice: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
  },
  perFilmText: {
    color: THEME.colors.textDim,
    fontSize: 10,
    marginTop: 2,
  },
  featuresList: {
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: THEME.radius.md,
    padding: 12,
    marginBottom: 20,
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  featCheck: {
    marginRight: 8,
  },
  featureText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    flex: 1,
  },
  purchaseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    paddingVertical: 16,
    marginBottom: 14,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  purchaseBtnText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  restoreText: {
    color: THEME.colors.textDim,
    fontSize: 12,
    textDecorationLine: 'underline',
  },
  secureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  secureText: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginLeft: 4,
  },
  referralHintCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    borderRadius: THEME.radius.md,
    padding: 10,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.25)',
    gap: 8,
  },
  referralHintText: {
    color: 'rgba(255, 255, 255, 0.8)',
    fontSize: 11,
    lineHeight: 15,
    flex: 1,
  },
});
