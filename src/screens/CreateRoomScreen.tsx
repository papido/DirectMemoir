// CreateRoomScreen: Film Title, Musical Genre, BPM, Key Setup & 1-2 Reference Images (Camera & Gallery)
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
  Image,
  Alert,
  Keyboard,
} from 'react-native';
import { Sparkles, Sliders, Music, Film, ImagePlus, Trash2, Camera, ImageIcon, UserCheck, Edit3, Clock, ArrowLeft, X } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { GenreCard } from '../components/GenreCard';
import { GENRES, BPM_PRESETS, MUSICAL_KEYS } from '../constants/music';
import { useRoomStore } from '../stores/roomStore';
import { GenreConfig, StoryRoom, ProjectType } from '../types';
import { THEME } from '../constants/theme';

interface CreateRoomScreenProps {
  initialProjectType?: ProjectType;
  onBack: () => void;
  onRoomCreated: (room: StoryRoom) => void;
  onOpenMusicStudio?: () => void;
}

export const CreateRoomScreen: React.FC<CreateRoomScreenProps> = ({
  initialProjectType = 'normal_scene',
  onBack,
  onRoomCreated,
  onOpenMusicStudio,
}) => {
  const [projectType, setProjectType] = useState<ProjectType>(initialProjectType);
  const [title, setTitle] = useState('');
  const [selectedGenre, setSelectedGenre] = useState<GenreConfig>(GENRES[0]);
  const [bpm, setBpm] = useState<number>(GENRES[0].defaultBpm);
  const [musicalKey, setMusicalKey] = useState<string>(GENRES[0].defaultKey);
  const [referenceImages, setReferenceImages] = useState<string[]>([]);
  const [characterADesc, setCharacterADesc] = useState('');
  const [characterBDesc, setCharacterBDesc] = useState('');
  const [characterMode, setCharacterMode] = useState<'text' | 'photos'>('text');
  const [pickerModalVisible, setPickerModalVisible] = useState(false);

  const { createRoom, isLoading } = useRoomStore();

  React.useEffect(() => {
    if (initialProjectType) {
      setProjectType(initialProjectType);
    }
  }, [initialProjectType]);

  const handleSelectGenre = (genre: GenreConfig) => {
    setSelectedGenre(genre);
    setBpm(genre.defaultBpm);
    setMusicalKey(genre.defaultKey);
  };

  const handleOpenSourcePicker = () => {
    if (referenceImages.length >= 2) {
      Alert.alert('Maximum Reached', 'You can upload up to 2 reference images per film.');
      return;
    }
    setPickerModalVisible(true);
  };

  const handlePickFromCamera = async () => {
    setPickerModalVisible(false);
    try {
      const permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Camera access is needed to capture reference photos.');
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        setReferenceImages((prev) => [...prev, result.assets[0].uri]);
      }
    } catch (err: any) {
      console.warn('Camera error:', err);
      Alert.alert('Camera Error', err?.message || 'Failed to capture photo.');
    }
  };

  const handlePickFromGallery = async () => {
    setPickerModalVisible(false);
    try {
      let permissionResult = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      }
      if (!permissionResult.granted) {
        Alert.alert('Permission Required', 'Photo library access is needed to pick reference art.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.65,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        setReferenceImages((prev) => [...prev, result.assets[0].uri]);
      }
    } catch (err: any) {
      console.warn('Gallery picker error:', err);
      Alert.alert('Gallery Error', err?.message || 'Failed to pick image.');
    }
  };

  const handleRemoveImage = (indexToRemove: number) => {
    setReferenceImages((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleBack = () => {
    setReferenceImages([]);
    setCharacterADesc('');
    setCharacterBDesc('');
    setTitle('');
    onBack();
  };

  React.useEffect(() => {
    return () => {
      setReferenceImages([]);
      setCharacterADesc('');
      setCharacterBDesc('');
      setTitle('');
    };
  }, []);

  const handleCreate = async () => {
    if (!title.trim()) return;
    const room = await createRoom(
      title.trim(),
      selectedGenre.name,
      bpm,
      musicalKey,
      referenceImages,
      characterADesc.trim(),
      characterBDesc.trim(),
      projectType
    );
    if (room) {
      setTitle('');
      setReferenceImages([]);
      setCharacterADesc('');
      setCharacterBDesc('');
      onRoomCreated(room);
    }
  };

  return (
    <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <TouchableOpacity
              onPress={handleBack}
              style={styles.backBtn}
              activeOpacity={0.7}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <ArrowLeft size={22} color="#FFF" />
            </TouchableOpacity>
            <View style={styles.iconWrap}>
              {projectType === 'normal_scene' ? (
                <Film size={16} color="#8B5CF6" />
              ) : (
                <Music size={16} color="#EC4899" />
              )}
            </View>
            <Text style={styles.headerTitle}>
              {projectType === 'normal_scene' ? 'New Normal Scene (30s)' : 'New Music Video (2m)'}
            </Text>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onScrollBeginDrag={() => Keyboard.dismiss()}
        >
          {/* Project Type Callout (Locked to mode selected from home screen) */}
          <View style={styles.projectTypeCard}>
            <View style={styles.projectTypeBadgeHeader}>
              <View style={[
                styles.projectTypeBadge,
                projectType === 'normal_scene' ? styles.badgeNormalScene : styles.badgeMusicVideo
              ]}>
                {projectType === 'normal_scene' ? (
                  <Film size={14} color="#FFF" />
                ) : (
                  <Music size={14} color="#FFF" />
                )}
                <Text style={styles.projectTypeBadgeText}>
                  {projectType === 'normal_scene' ? 'Normal Scene Mode' : 'Music Video Mode'}
                </Text>
              </View>
            </View>

            <View style={styles.projectTypeInfoRow}>
              <Clock size={13} color={projectType === 'normal_scene' ? '#8B5CF6' : '#EC4899'} />
              <Text style={styles.projectTypeInfoText}>
                {projectType === 'normal_scene'
                  ? 'Duration: Strictly 30 seconds (3 scenes • 2 shots per scene with voice lip-sync)'
                  : 'Duration: Strictly 2 minutes (12 scenes • AI soundtrack & cinematic visuals)'}
              </Text>
            </View>
          </View>

          {/* Film Title */}
          <Text style={styles.label}>Movie Title</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Cyber City Midnight"
            placeholderTextColor={THEME.colors.textDim}
            value={title}
            onChangeText={setTitle}
          />

          {/* Character Casting: Photos or Text Description */}
          <View style={styles.sectionTitleRow}>
            <UserCheck size={16} color={projectType === 'normal_scene' ? '#8B5CF6' : '#EC4899'} />
            <Text style={styles.sectionTitle}>Character Casting (A & B)</Text>
          </View>
          <Text style={styles.sectionSubtitle}>
            Define your 2 lead characters either by describing them in text or by uploading reference photos:
          </Text>

          {/* Mode Switcher: Text vs Photos */}
          <View style={styles.castingModeRow}>
            <TouchableOpacity
              style={[
                styles.castingModeBtn,
                characterMode === 'text' && (projectType === 'normal_scene' ? styles.castingModeBtnActivePurple : styles.castingModeBtnActive),
              ]}
              onPress={() => setCharacterMode('text')}
              activeOpacity={0.8}
            >
              <Text style={[styles.castingModeBtnText, characterMode === 'text' && styles.castingModeBtnTextActive]}>
                ✍️   Describe by Text
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.castingModeBtn,
                characterMode === 'photos' && (projectType === 'normal_scene' ? styles.castingModeBtnActivePurple : styles.castingModeBtnActive),
              ]}
              onPress={() => setCharacterMode('photos')}
              activeOpacity={0.8}
            >
              <Text style={[styles.castingModeBtnText, characterMode === 'photos' && styles.castingModeBtnTextActive]}>
                📷   Upload Photos ({referenceImages.length}/2)
              </Text>
            </TouchableOpacity>
          </View>

          {/* OPTION 1: Describe Characters by Text */}
          {characterMode === 'text' && (
            <View style={styles.textCastingCard}>
              <View style={styles.presetsRow}>
                <Text style={styles.presetsLabel}>Quick Presets:</Text>
                <TouchableOpacity
                  style={styles.presetTag}
                  onPress={() => {
                    setCharacterADesc('Leo, office worker in rumpled dress shirt and loosened tie, desperately craving sugar');
                    setCharacterBDesc('Mia, sharp colleague in smart casual blazer with lightning-fast reflexes and a competitive smirk');
                  }}
                >
                  <Text style={[styles.presetTagText, projectType === 'normal_scene' && styles.presetTagTextPurple]}>🍩 Last Doughnut</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.presetTag}
                  onPress={() => {
                    setCharacterADesc('Cyberpunk lead vocalist with glowing purple implants, sharp jawline, and mirrored jacket');
                    setCharacterBDesc('Netrunner co-star with messy dark hair, holographic neon visor, and leather streetwear');
                  }}
                >
                  <Text style={[styles.presetTagText, projectType === 'normal_scene' && styles.presetTagTextPurple]}>Cyber Duo</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.presetTag}
                  onPress={() => {
                    setCharacterADesc('80s synthwave singer with wild retro curls, headband, and vibrant neon windbreaker');
                    setCharacterBDesc('Lead guitarist with vintage denim vest, aviator sunglasses, and 80s electric guitar');
                  }}
                >
                  <Text style={[styles.presetTagText, projectType === 'normal_scene' && styles.presetTagTextPurple]}>80s Rockers</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.presetTag}
                  onPress={() => {
                    setCharacterADesc('Film noir detective in shadowy fedora, classic trench coat, and cigarette smoke');
                    setCharacterBDesc('Mysterious lounge singer in elegant crimson evening gown and dark gloves');
                  }}
                >
                  <Text style={[styles.presetTagText, projectType === 'normal_scene' && styles.presetTagTextPurple]}>Film Noir</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.presetTag}
                  onPress={() => {
                    setCharacterADesc('Anime musician with spiky blue hair, oversized streetwear hoodie, and confident grin');
                    setCharacterBDesc('Calm companion with headphone around neck, silver bob haircut, and aesthetic jacket');
                  }}
                >
                  <Text style={[styles.presetTagText, projectType === 'normal_scene' && styles.presetTagTextPurple]}>Anime Pair</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.charInputLabel}>Character A (Lead Vocalist)</Text>
              <TextInput
                style={[styles.input, styles.charTextInput]}
                placeholder="e.g. Charismatic singer with sharp jawline, messy dark hair, and neon leather jacket"
                placeholderTextColor={THEME.colors.textDim}
                value={characterADesc}
                onChangeText={setCharacterADesc}
                multiline
                numberOfLines={2}
              />

              <Text style={styles.charInputLabel}>Character B (Co-Star / Companion)</Text>
              <TextInput
                style={[styles.input, styles.charTextInput]}
                placeholder="e.g. Co-star guitarist with blonde bob, cat-eye makeup, and vintage denim vest"
                placeholderTextColor={THEME.colors.textDim}
                value={characterBDesc}
                onChangeText={setCharacterBDesc}
                multiline
                numberOfLines={2}
              />

              <View style={[styles.promptInjectNotice, projectType === 'normal_scene' && styles.promptInjectNoticePurple]}>
                <Sparkles size={13} color={projectType === 'normal_scene' ? '#8B5CF6' : '#EC4899'} />
                <Text style={[styles.promptInjectNoticeText, projectType === 'normal_scene' && styles.promptInjectNoticeTextPurple]}>
                  These descriptions will be injected directly into the 10-second video prompts to establish Character A & B's visual identity!
                </Text>
              </View>
            </View>
          )}

          {/* OPTION 2: Upload Photos (Camera or Gallery) */}
          {characterMode === 'photos' && (
            <View>
              <View style={styles.imageGrid}>
                {referenceImages.map((uri, index) => (
                  <View key={index} style={styles.imagePreviewWrap}>
                    <Image source={{ uri }} style={styles.imagePreview} />
                    <View style={styles.imageTagBadge}>
                      <Text style={styles.imageTagText}>
                        {index === 0 ? 'Character A Photo' : 'Character B Photo'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      style={styles.deleteImageBtn}
                      onPress={() => handleRemoveImage(index)}
                      activeOpacity={0.8}
                    >
                      <Trash2 size={14} color="#FFF" />
                    </TouchableOpacity>
                  </View>
                ))}

                {referenceImages.length < 2 && (
                  <TouchableOpacity
                    style={styles.addImageBtn}
                    onPress={handleOpenSourcePicker}
                    activeOpacity={0.8}
                  >
                    <ImagePlus size={24} color={THEME.colors.primaryLight} />
                    <Text style={styles.addImageText}>
                      {referenceImages.length === 0 ? 'Upload Character A' : 'Upload Character B'}
                    </Text>
                    <Text style={styles.addImageSub}>Camera or Gallery (16:9)</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}

          {/* Musical Genre, Tempo & Key Pickers (Only for Music Video mode) */}
          {projectType === 'music_video' && (
            <>
              {/* Musical Genre Picker */}
              <View style={[styles.sectionTitleRow, { marginTop: 22 }]}>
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
                <Sliders size={16} color="#EC4899" />
                <Text style={styles.sectionTitle}>Tempo (BPM): {bpm}</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.presetsScroll}>
                {BPM_PRESETS.map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    onPress={() => setBpm(preset)}
                    style={[styles.presetChip, bpm === preset && styles.selectedPresetChipPink]}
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
                <Sparkles size={16} color="#EC4899" />
                <Text style={styles.sectionTitle}>Musical Key: {musicalKey}</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.presetsScroll}>
                {MUSICAL_KEYS.map((key) => (
                  <TouchableOpacity
                    key={key}
                    onPress={() => setMusicalKey(key)}
                    style={[styles.presetChip, musicalKey === key && styles.selectedPresetChipPink]}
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
            </>
          )}

          {/* Custom Suno v5.5 Music Video & Demucs Stems Option */}
          {projectType === 'music_video' && onOpenMusicStudio && (
            <TouchableOpacity
              style={styles.customMusicCard}
              onPress={() => {
                onBack();
                onOpenMusicStudio();
              }}
              activeOpacity={0.8}
            >
              <View style={styles.customMusicLeft}>
                <View style={styles.musicIconWrap}>
                  <Music size={20} color="#F59E0B" />
                </View>
                <View style={styles.customMusicTextWrap}>
                  <View style={styles.musicBadgeRow}>
                    <Text style={styles.customMusicTitle}>Suno v5.5 Music Video</Text>
                    <View style={styles.newBadge}>
                      <Text style={styles.newBadgeText}>GPU STEMS</Text>
                    </View>
                  </View>
                  <Text style={styles.customMusicSub}>
                    Generate custom soundtrack & isolate Vocals vs Beat with Demucs before video creation
                  </Text>
                </View>
              </View>
              <Sparkles size={16} color="#F59E0B" />
            </TouchableOpacity>
          )}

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
              <Text style={styles.submitBtnText}>
                {projectType === 'normal_scene' ? 'Create Normal Scene (30s)' : 'Create Music Video (2m)'}
              </Text>
            )}
          </TouchableOpacity>
        </ScrollView>

        {/* Image Source Selection Modal (Camera vs Gallery) */}
        <Modal
          visible={pickerModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setPickerModalVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.sourcePickerCard}>
              <View style={styles.pickerHeader}>
                <Text style={styles.pickerTitle}>Add Reference Image</Text>
                <TouchableOpacity onPress={() => setPickerModalVisible(false)}>
                  <X size={18} color={THEME.colors.textMuted} />
                </TouchableOpacity>
              </View>
              <Text style={styles.pickerSub}>
                Choose how you want to add your character or concept art:
              </Text>

              {/* Camera Option */}
              <TouchableOpacity
                style={styles.sourceOptionBtn}
                onPress={handlePickFromCamera}
                activeOpacity={0.8}
              >
                <View style={[
                  styles.sourceIconBox,
                  { backgroundColor: projectType === 'normal_scene' ? 'rgba(139, 92, 246, 0.15)' : 'rgba(236, 72, 153, 0.15)' }
                ]}>
                  <Camera size={22} color={projectType === 'normal_scene' ? '#8B5CF6' : '#EC4899'} />
                </View>
                <View style={styles.sourceTextWrap}>
                  <Text style={styles.sourceOptionTitle}>Snap Photo with Camera</Text>
                  <Text style={styles.sourceOptionSub}>Capture character sketch or scenery live</Text>
                </View>
              </TouchableOpacity>

              {/* Gallery Option */}
              <TouchableOpacity
                style={styles.sourceOptionBtn}
                onPress={handlePickFromGallery}
                activeOpacity={0.8}
              >
                <View style={[styles.sourceIconBox, { backgroundColor: 'rgba(139, 92, 246, 0.15)' }]}>
                  <ImageIcon size={22} color="#8B5CF6" />
                </View>
                <View style={styles.sourceTextWrap}>
                  <Text style={styles.sourceOptionTitle}>Choose from Photo Gallery</Text>
                  <Text style={styles.sourceOptionSub}>Pick concept art or mood board from photos</Text>
                </View>
              </TouchableOpacity>

              {/* Cancel Button */}
              <TouchableOpacity
                style={styles.cancelPickerBtn}
                onPress={() => setPickerModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.cancelPickerText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
    </View>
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
  backBtn: {
    marginRight: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtn: {
    padding: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  projectTypeCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginBottom: 18,
  },
  projectTypeBadgeHeader: {
    flexDirection: 'row',
    marginBottom: 8,
  },
  projectTypeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: THEME.radius.full,
    gap: 6,
  },
  badgeNormalScene: {
    backgroundColor: THEME.colors.primary,
  },
  badgeMusicVideo: {
    backgroundColor: '#EC4899',
  },
  projectTypeBadgeText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  projectTypeInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    gap: 6,
  },
  projectTypeInfoText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    lineHeight: 15,
    flex: 1,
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
    marginBottom: 16,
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
    lineHeight: 16,
    marginBottom: 12,
  },
  castingModeRow: {
    flexDirection: 'row',
    marginBottom: 12,
  },
  castingModeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    paddingVertical: 10,
    marginRight: 6,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  castingModeBtnActive: {
    borderColor: '#EC4899',
    backgroundColor: 'rgba(236, 72, 153, 0.2)',
  },
  castingModeBtnActivePurple: {
    borderColor: '#8B5CF6',
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
  },
  castingModeBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  castingModeBtnTextActive: {
    color: '#FFF',
    fontWeight: '800',
  },
  textCastingCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  presetsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  presetsLabel: {
    color: THEME.colors.textDim,
    fontSize: 11,
    fontWeight: '700',
    marginRight: 6,
  },
  presetTag: {
    backgroundColor: THEME.colors.surfaceHighlight,
    borderRadius: THEME.radius.full,
    paddingVertical: 3,
    paddingHorizontal: 8,
    marginRight: 4,
    marginBottom: 4,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  presetTagText: {
    color: '#EC4899',
    fontSize: 10,
    fontWeight: '700',
  },
  presetTagTextPurple: {
    color: '#8B5CF6',
  },
  charInputLabel: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  charTextInput: {
    height: 52,
    paddingTop: 8,
    fontSize: 12,
    marginBottom: 10,
  },
  promptInjectNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(236, 72, 153, 0.1)',
    borderRadius: THEME.radius.sm,
    padding: 8,
    borderWidth: 1,
    borderColor: 'rgba(236, 72, 153, 0.25)',
  },
  promptInjectNoticePurple: {
    backgroundColor: 'rgba(139, 92, 246, 0.1)',
    borderColor: 'rgba(139, 92, 246, 0.25)',
  },
  promptInjectNoticeText: {
    color: '#EC4899',
    fontSize: 10,
    fontWeight: '600',
    marginLeft: 6,
    flex: 1,
  },
  promptInjectNoticeTextPurple: {
    color: '#8B5CF6',
  },
  imageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 10,
  },
  imagePreviewWrap: {
    width: '48%',
    height: 110,
    borderRadius: THEME.radius.md,
    overflow: 'hidden',
    position: 'relative',
    marginRight: '4%',
    marginBottom: 8,
    borderWidth: 1.5,
    borderColor: THEME.colors.primary,
  },
  imagePreview: {
    width: '100%',
    height: '100%',
  },
  imageTagBadge: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  imageTagText: {
    color: '#FFF',
    fontSize: 10,
    fontWeight: '700',
  },
  deleteImageBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: 'rgba(239, 68, 68, 0.85)',
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addImageBtn: {
    width: '48%',
    height: 110,
    borderRadius: THEME.radius.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(139, 92, 246, 0.5)',
    backgroundColor: THEME.colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  addImageText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 6,
  },
  addImageSub: {
    color: THEME.colors.textDim,
    fontSize: 10,
    textAlign: 'center',
    marginTop: 2,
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
  selectedPresetChipPink: {
    borderColor: '#EC4899',
    backgroundColor: 'rgba(236, 72, 153, 0.2)',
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
    marginTop: 5,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(5, 7, 10, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  sourcePickerCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 20,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  pickerTitle: {
    color: '#FFF',
    fontSize: 17,
    fontWeight: '700',
  },
  pickerSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginBottom: 16,
  },
  sourceOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  sourceIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  sourceTextWrap: {
    flex: 1,
  },
  sourceOptionTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  sourceOptionSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginTop: 2,
  },
  cancelPickerBtn: {
    alignItems: 'center',
    paddingVertical: 12,
    marginTop: 4,
  },
  cancelPickerText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  customMusicCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 14,
    marginTop: 18,
    marginBottom: 4,
    borderWidth: 1.5,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  customMusicLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  musicIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  customMusicTextWrap: {
    flex: 1,
  },
  musicBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  customMusicTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '800',
  },
  newBadge: {
    backgroundColor: '#F59E0B',
    paddingVertical: 1,
    paddingHorizontal: 5,
    borderRadius: 3,
    marginLeft: 6,
  },
  newBadgeText: {
    color: '#000',
    fontSize: 8,
    fontWeight: '900',
  },
  customMusicSub: {
    color: THEME.colors.textDim,
    fontSize: 11,
    lineHeight: 15,
  },
});
