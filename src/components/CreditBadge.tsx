import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Zap, Plus } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuthStore } from '../stores/authStore';
import { usePaywallStore } from '../stores/paywallStore';
import { RootStackParamList } from '../../App';
import { THEME } from '../constants/theme';

export const CreditBadge: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const credits = useAuthStore((s) => s.user?.credits_balance ?? 0);
  const openPaywall = usePaywallStore((s) => s.openPaywall);

  const handlePress = () => {
    openPaywall();
    try {
      navigation.navigate('Paywall');
    } catch (e) {
      // Handled via effect sync if not mounted in navigation context yet
    }
  };

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={handlePress}
      style={styles.container}
    >
      <View style={styles.iconBox}>
        <Zap size={14} color="#F59E0B" fill="#F59E0B" />
      </View>
      <Text style={styles.creditsText}>
        {credits} {credits === 1 ? 'Credit' : 'Credits'}
      </Text>
      <View style={styles.addBtn}>
        <Plus size={12} color="#FFF" />
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  iconBox: {
    marginRight: 6,
  },
  creditsText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
    marginRight: 6,
  },
  addBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.full,
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
