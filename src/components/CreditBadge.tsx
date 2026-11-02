import React from "react";
import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Plus } from "lucide-react-native";
import { useAuthStore } from "../stores/authStore";
import { usePaywallStore } from "../stores/paywallStore";
import { THEME } from "../constants/theme";

export const CreditBadge: React.FC = () => {
  const credits = useAuthStore((s) => s.user?.credits_balance ?? 0);
  const openPaywall = usePaywallStore((s) => s.openPaywall);
  const handlePress = () => {
    console.log("[CreditBadge] Pressed -> Opening Paywall Modal");
    openPaywall();
  };

  return (
    <View style={styles.actions}>
    <TouchableOpacity
      activeOpacity={0.7}
      onPress={handlePress}
      hitSlop={{ top: 10, bottom: 10, left: 0, right: 10 }}
      style={styles.container}
    >
      <Text style={styles.creditsText}>
        {credits} {credits === 1 ? "Credit" : "Credits"}
      </Text>
      <View style={styles.addBtn}>
        <Plus size={12} color="#FFF" />
      </View>
    </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  actions: { flexDirection: "row", alignItems: "center" },
  container: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
    zIndex: 999,
    elevation: 10,
  },
  iconBox: {
    marginRight: 6,
  },
  creditsText: {
    color: "#FFF",
    fontSize: 13,
    fontWeight: "700",
    marginRight: 6,
  },
  addBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.full,
    width: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
  },
});
