// CreateRoomModal: Film Title, Musical Genre, BPM, and Key Setup
import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { X, Sparkles, Sliders, Music, Film } from 'lucide-react-native';
import { GenreCard } from '../components/GenreCard';
import { GENRES, BPM_PRESETS, MUSICAL_KEYS } from '../constants/music';
import { useRoomStore } from '../stores/roomStore';
import { GenreConfig, StoryRoom } from '../types';
import { THEME } from '../constants/theme';

interface CreateRoomModalProps {
  visible: boolean;
  onClose: () => void;
  onRoomCreated: (room: StoryRoom) => void;
}

export const CreateRoomModal: React.FC<CreateRoomModalProps> = ({
  visible,
  onClose,
  onRoomCreated,
}) => {
  const [title, setTitle] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<GenreConfig>(GENRES[0]);
  const [bpm, setBpm] = useState<number>(GENRES[0].defaultBpm);
  const [musicalKey, setMusicalKey] = useState<string>(GENRES[0].defaultKey);

  const { createRoom, isLoading } = useRoomStore();

  const handleSelectGenre = (genre: GenreConfig) => {
    setSelectedGenre(genre);
    setBpm(genre.defaultBpm);
    setMusicalKey(genre.defaultKey);
  };

  const handleCreate = async () => {
    if (!title.trim()) return;
    const room = await createRoom(title.trim(), selectedGenre.name, bpm, musicalKey);
    if (room) {
      setTitle('');
      onRoomCreated(room);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.iconWrap}>
              <Film size={18} color="#8B5CF6" />
            </View>
            <Text style={styles.headerTitle}>New Film Relay</Text>
          </View>
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <X size={22} color={THEME.colors.textMuted} />
          </TouchableOpacity>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Film Title */}
          <Text style={styles.label}>Movie Title</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Cyber City Midnight"
            placeholderTextColor={THEME.colors.textDim}
            value={title}
            onChangeText={setTitle}
          />

          {/* Musical Genre Picker */}
          <View style={styles.sectionTitleRow}>
            <Music size={16} color="#8B5CF6" />
            <Text style={styles.sectionTitle}>Shared Musical Genre</Text>
          </View>
          <Text style={styles.sectionSubtitle}>
            Every scene written will be scored to this genre's synchronized tempo & key:
          </Text>

          {GENRES.map((genre) => (
            <GenreCard
              key={genre.id}
              genre={genre}
              isSelected={selectedGenre.id === genre.id}
              onSelect={handleSelectGenre}
            />
          ))}

          {/* Tempo & BPM */}
          <View style={styles.sectionTitleRow}>
            <Sliders size={16} color="#F59E0B" />
            <Text style={styles.sectionTitle}>Tempo (BPM): {bpm}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.presetsScroll}>
            {BPM_PRESETS.map((preset) => (
              <TouchableOpacity
                key={preset}
                onPress={() => setBpm(preset)}
                style={[styles.presetChip, bpm === preset && styles.selectedPresetChip]}
              >
                <Text
                  style={[
                    styles.presetChipText,
                    bpm === preset && styles.selectedPresetChipText,
                  ]}
                >
                  {preset} BPM
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {/* Musical Key */}
          <View style={styles.sectionTitleRow}>
            <Sparkles size={16} color="#06B6D4" />
            <Text style={styles.sectionTitle}>Musical Key: {musicalKey}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.presetsScroll}>
            {MUSICAL_KEYS.map((key) => (
              <TouchableOpacity
                key={key}
                onPress={() => setMusicalKey(key)}
                style={[styles.presetChip, musicalKey === key && styles.selectedPresetChip]}
              >
                <Text
                  style={[
                    styles.presetChipText,
                    musicalKey === key && styles.selectedPresetChipText,
                  ]}
                >
                  {key}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {/* Submit Button */}
          <TouchableOpacity
            style={[styles.submitBtn, !title.trim() && styles.disabledSubmitBtn]}
            onPress={handleCreate}
            disabled={!title.trim() || isLoading}
            activeOpacity={0.8}
          >
            {isLoading ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <Text style={styles.submitBtnText}>Open Writers Lobby</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  headerTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  closeBtn: {
    padding: 6,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  label: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 8,
  },
  input: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 14,
    height: 48,
    color: '#FFF',
    fontSize: 15,
    marginBottom: 20,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 10,
    marginBottom: 4,
  },
  sectionTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginLeft: 6,
  },
  sectionSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginBottom: 12,
  },
  presetsScroll: {
    flexDirection: 'row',
    marginBottom: 18,
  },
  presetChip: {
    backgroundColor: THEME.colors.surfaceSubtle,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginRight: 8,
  },
  selectedPresetChip: {
    borderColor: THEME.colors.primary,
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
  },
  presetChipText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  selectedPresetChipText: {
    color: '#FFF',
    fontWeight: '700',
  },
  submitBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.lg,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
    shadowColor: THEME.colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  disabledSubmitBtn: {
    opacity: 0.5,
  },
  submitBtnText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
