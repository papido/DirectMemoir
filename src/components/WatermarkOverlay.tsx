import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Film } from 'lucide-react-native';

interface WatermarkOverlayProps {
  watermarked?: boolean;
}

export const WatermarkOverlay: React.FC<WatermarkOverlayProps> = ({ watermarked = false }) => {
  if (!watermarked) return null;

  return (
    <View pointerEvents="none" style={styles.overlayContainer}>
      {/* Semi-transparent center badge */}
      <View style={styles.centerBadge}>
        <Film size={14} color="rgba(255, 255, 255, 0.75)" style={{ marginRight: 6 }} />
        <Text style={styles.watermarkText}>DIRECTMEMOIR • PREVIEW</Text>
      </View>

      {/* Subtle bottom-right anchor */}
      <View style={styles.bottomCorner}>
        <Text style={styles.cornerText}>Made with DirectMemoir</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
 overlayContainer: {
 ...StyleSheet.absoluteFill,
 justifyContent: 'center',
 alignItems: 'center',
 zIndex: 15,
 },
 centerBadge: {
 flexDirection: 'row',
 alignItems: 'center',
 backgroundColor: 'rgba(0, 0, 0, 0.42)',
 paddingVertical: 5,
 paddingHorizontal: 12,
 borderRadius: 20,
 borderWidth: 1,
 borderColor: 'rgba(255, 255, 255, 0.25)',
 },
 watermarkText: {
 color: 'rgba(255, 255, 255, 0.85)',
 fontSize: 11,
 fontWeight: '800',
 letterSpacing: 1.5,
 textTransform: 'uppercase',
 },
 bottomCorner: {
 position: 'absolute',
 bottom: 8,
 right: 12,
 backgroundColor: 'rgba(0, 0, 0, 0.35)',
 paddingHorizontal: 6,
 paddingVertical: 2,
 borderRadius: 4,
 },
 cornerText: {
 color: 'rgba(255, 255, 255, 0.65)',
 fontSize: 9,
 fontWeight: '600',
 letterSpacing: 0.5,
 },
});
