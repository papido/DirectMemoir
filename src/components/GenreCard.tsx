// GenreCard Component: Visual genre card with BPM, key, and accent lighting
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Radio, Zap, Film, Headphones, Moon, Activity, Check } from 'lucide-react-native';
import { GenreConfig } from '../types';
import { THEME } from '../constants/theme';

interface GenreCardProps {
  genre: GenreConfig;
  isSelected: boolean;
  onSelect: (genre: GenreConfig) => void;
}

export const GenreCard: React.FC<GenreCardProps> = ({ genre, isSelected, onSelect }) => {
  const renderIcon = () => {
    const props = { size: 20, color: genre.accentColor };
    switch (genre.iconName) {
      case 'radio':
        return <Radio {...props} />;
      case 'zap':
        return <Zap {...props} />;
      case 'film':
        return <Film {...props} />;
      case 'headphones':
        return <Headphones {...props} />;
      case 'moon':
        return <Moon {...props} />;
      case 'activity':
      default:
        return <Activity {...props} />;
    }
  };

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={() => onSelect(genre)}
      style={[
        styles.card,
        isSelected && [styles.selectedCard, { borderColor: genre.accentColor }],
      ]}
    >
      <View style={styles.topRow}>
        <View style={[styles.iconWrap, { backgroundColor: `${genre.accentColor}20` }]}>
          {renderIcon()}
        </View>
        <View style={styles.chipsRow}>
          <View style={styles.chip}>
            <Text style={styles.chipText}>{genre.defaultBpm} BPM</Text>
          </View>
          <View style={styles.chip}>
            <Text style={styles.chipText}>{genre.defaultKey}</Text>
          </View>
          {isSelected && (
            <View style={[styles.checkChip, { backgroundColor: genre.accentColor }]}>
              <Check size={12} color="#000" />
            </View>
          )}
        </View>
      </View>

      <Text style={styles.genreName}>{genre.name}</Text>
      <Text style={styles.tagline}>{genre.tagline}</Text>
      <Text style={styles.description} numberOfLines={2}>
        {genre.description}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
  },
  selectedCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chip: {
    backgroundColor: THEME.colors.surfaceHighlight,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: THEME.radius.full,
    marginLeft: 6,
  },
  chipText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  checkChip: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  genreName: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 2,
  },
  tagline: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  description: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
});
