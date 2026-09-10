// CrewScreen: Directing crew hub, horizontal crew rooms icons, member row & video generation workspace
import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Image,
  TextInput,
  Modal,
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
} from 'react-native';
import {
  Users,
  UserPlus,
  Plus,
  Film,
  Clapperboard,
  Music,
  Play,
  Share2,
  Crown,
  Sparkles,
  ArrowRight,
  CheckCircle,
  Clock,
  Volume2,
  X,
} from 'lucide-react-native';
import { useAuthStore } from '../stores/authStore';
import { useRoomStore } from '../stores/roomStore';
import { CreditBadge } from '../components/CreditBadge';
import { InviteModal } from '../components/InviteModal';
import { ScenePreviewModal } from '../components/ScenePreviewModal';
import { StoryRoom, ProjectType } from '../types';
import { THEME } from '../constants/theme';
import { GENRES } from '../constants/music';

const SCREEN_HEIGHT = Dimensions.get('window').height;

interface CrewScreenProps {
  route?: {
    params?: {
      initialMode?: ProjectType;
      openCreate?: boolean;
    };
  };
  onOpenRoom: (room: StoryRoom, directToStory?: boolean, originTab?: 'HomeTab' | 'CrewTab') => void;
  onOpenCreate: () => void;
}

export const CrewScreen: React.FC<CrewScreenProps> = ({ route, onOpenRoom, onOpenCreate }) => {
  const currentUser = useAuthStore((s) => s.user);
  const {
    userRooms,
    activeRoom,
    members,
    turns,
    loadRoomDetails,
    createRoom,
    updateRoom,
    deleteRoom,
    fetchUserRooms,
    isLoading: isRoomLoading,
  } = useRoomStore();

  // Selected Room ID in Crew Tab
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [isInviteModalVisible, setIsInviteModalVisible] = useState(false);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [containerHeight, setContainerHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  // Modal Animation values: backdrop fades in, center modal springs up from bottom
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(SCREEN_HEIGHT)).current;

  useEffect(() => {
    if (isCreateModalOpen) {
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
  }, [isCreateModalOpen]);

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
      setIsCreateModalOpen(false);
      if (callback) callback();
    });
  };

  // New room modal inputs
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [newRoomMode, setNewRoomMode] = useState<ProjectType>('normal_scene');
  const [newRoomGenre, setNewRoomGenre] = useState(GENRES[0].name);
  const [isSubmittingNewRoom, setIsSubmittingNewRoom] = useState(false);

  // Scene preview modal state
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState('');

  // Direct first scene title modal state
  const [isSceneTitleModalOpen, setIsSceneTitleModalOpen] = useState(false);
  const [sceneTitleInput, setSceneTitleInput] = useState('');
  const [isDirectingScene, setIsDirectingScene] = useState(false);

  // Find currently selected room
  const selectedRoom = userRooms.find((r) => r.id === selectedRoomId) || (userRooms.length > 0 ? userRooms[0] : null);

  // Fetch user rooms from database on mount or when user changes
  useEffect(() => {
    fetchUserRooms();
  }, [currentUser?.id]);

  // Synchronize selection on mount or when userRooms change
  useEffect(() => {
    if (!selectedRoomId && userRooms.length > 0) {
      setSelectedRoomId(userRooms[0].id);
    }
  }, [userRooms, selectedRoomId]);

  // Load selected room turns, members, and details
  useEffect(() => {
    if (selectedRoom?.id) {
      loadRoomDetails(selectedRoom.id);
    }
  }, [selectedRoom?.id]);

  const handleSelectRoom = (roomId: string) => {
    setSelectedRoomId(roomId);
  };

  // Delete Crew Room on Long Press with confirmation alert
  const handleDeleteRoom = (room: StoryRoom) => {
    Alert.alert(
      'Delete Crew Room',
      `Are you sure you want to delete "${room.title}"? This will remove all scenes and members from this crew room.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteRoom(room.id);
              if (selectedRoomId === room.id) {
                const remaining = userRooms.filter((r) => r.id !== room.id);
                setSelectedRoomId(remaining.length > 0 ? remaining[0].id : null);
              }
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to delete crew room.');
            }
          },
        },
      ]
    );
  };

  // Direct First Scene Mode Choice (Normal Scene vs Music Video)
  const [directMode, setDirectMode] = useState<ProjectType>(
    route?.params?.initialMode || selectedRoom?.project_type || 'normal_scene'
  );
  const [directGenre, setDirectGenre] = useState<string>(
    selectedRoom?.genre || GENRES[0].name
  );

  // Track initialMode received from navigation
  const lastParamModeRef = useRef<ProjectType | null>(null);

  useEffect(() => {
    if (route?.params?.initialMode && route.params.initialMode !== lastParamModeRef.current) {
      lastParamModeRef.current = route.params.initialMode;
      const mode = route.params.initialMode;
      setDirectMode(mode);
      setNewRoomMode(mode);
      if (userRooms.length === 0 || route.params.openCreate) {
        setIsCreateModalOpen(true);
      }
    }
  }, [route?.params?.initialMode, route?.params?.openCreate, userRooms.length]);

  // Sync mode with selected room when selectedRoom changes
  const prevRoomIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedRoom) {
      if (selectedRoom.id !== prevRoomIdRef.current) {
        prevRoomIdRef.current = selectedRoom.id;
        if (!route?.params?.initialMode) {
          setDirectMode(selectedRoom.project_type || 'normal_scene');
        }
      }
      if (selectedRoom.genre) {
        setDirectGenre(selectedRoom.genre);
      }
    }
  }, [selectedRoom?.id, selectedRoom?.project_type, selectedRoom?.genre, route?.params?.initialMode]);

  // Open modal to insert/edit scene title before directing
  const handleOpenDirectFirstSceneModal = () => {
    if (!selectedRoom) return;
    setSceneTitleInput('');
    setIsSceneTitleModalOpen(true);
  };

  // Close modal and clear text box
  const handleCloseSceneTitleModal = () => {
    if (isDirectingScene) return;
    setSceneTitleInput('');
    setIsSceneTitleModalOpen(false);
  };

  // Confirm scene title, persist to database & store, and direct user to director workspace
  const handleConfirmDirectFirstScene = async () => {
    if (!selectedRoom) return;

    setIsDirectingScene(true);
    const isMusicVideo = directMode === 'music_video';
    const trimmedTitle = sceneTitleInput.trim();
    const sceneTitle = trimmedTitle || (isMusicVideo ? 'Music Video Scene 1' : 'Scene 1');

    const updatedRoom: StoryRoom = {
      ...selectedRoom,
      current_scene_title: sceneTitle,
      project_type: directMode,
      duration_mode: isMusicVideo ? '2m' : '30s',
      genre: isMusicVideo ? directGenre : (selectedRoom.genre || 'Cinematic'),
      status: 'in_progress', // Start directing right away!
    };

    try {
      await updateRoom(selectedRoom.id, {
        project_type: directMode,
        duration_mode: isMusicVideo ? '2m' : '30s',
        genre: updatedRoom.genre,
        status: 'in_progress',
        current_scene_title: sceneTitle,
      });
    } catch (err) {
      console.warn('Failed to update room mode before directing:', err);
    } finally {
      setIsDirectingScene(false);
      setIsSceneTitleModalOpen(false);
      setSceneTitleInput('');
      // Direct user straight into the StoryRoom directing screen (bypassing lobby), remembering CrewTab origin
      onOpenRoom(updatedRoom, true, 'CrewTab');
    }
  };

  // Create room with Admin as only member
  const handleCreateRoomSubmit = async () => {
    if (!newRoomTitle.trim()) {
      Alert.alert('Room Title Required', 'Please enter a name for your crew room.');
      return;
    }

    try {
      setIsSubmittingNewRoom(true);
      const genreObj = GENRES.find((g) => g.name === newRoomGenre) || GENRES[0];
      const created = await createRoom(
        newRoomTitle.trim(),
        genreObj.name,
        genreObj.defaultBpm,
        genreObj.defaultKey,
        [],
        undefined,
        undefined,
        newRoomMode
      );

      if (created) {
        setIsCreateModalOpen(false);
        setNewRoomTitle('');
        setSelectedRoomId(created.id);
        await loadRoomDetails(created.id);
      }
    } catch (err: any) {
      Alert.alert('Create Error', err?.message || 'Failed to create crew room.');
    } finally {
      setIsSubmittingNewRoom(false);
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <View style={styles.headerTitleRow}>
          <View style={styles.crewIconBadge}>
            <Users size={18} color={THEME.colors.primary} />
          </View>
          <View>
            <Text style={styles.headerTitle}>Film Crew</Text>
            <Text style={styles.headerSubtitle}>Direct together in real-time</Text>
          </View>
        </View>
        <CreditBadge />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
        overScrollMode="never"
        onLayout={(e) => setContainerHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => setContentHeight(h)}
        scrollEnabled={containerHeight > 0 && contentHeight > containerHeight + 15}
      >
        {/* Horizontal Crew Rooms Bar */}
        <View style={styles.crewBarSection}>
          <View style={styles.crewBarHeaderRow}>
            <Text style={styles.crewBarTitle}>CREW ROOMS</Text>
            <Text style={styles.crewBarSubtitle}>Select a room or start a new set</Text>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.horizontalRoomsList}
          >
            {/* Horizontal Crew Room Cards (Rendered on the left) */}
            {userRooms.map((room) => {
              const isSelected = selectedRoom?.id === room.id;

              return (
                <TouchableOpacity
                  key={room.id}
                  style={[
                    styles.roomChipCard,
                    isSelected && styles.roomChipCardSelected,
                  ]}
                  onPress={() => handleSelectRoom(room.id)}
                  onLongPress={() => handleDeleteRoom(room)}
                  delayLongPress={500}
                  activeOpacity={0.8}
                >
                  <Text style={styles.roomChipTitle} numberOfLines={2}>
                    {room.title}
                  </Text>
                  {isSelected && <View style={styles.activeDotBadge} />}
                </TouchableOpacity>
              );
            })}

            {/* Start New Crew Room Button (Rendered on the right of rooms) */}
            <TouchableOpacity
              style={styles.addRoomCard}
              onPress={() => setIsCreateModalOpen(true)}
              activeOpacity={0.8}
            >
              <View style={styles.addRoomCircle}>
                <Plus size={20} color="#FFF" />
              </View>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {/* Selected Room Content Area (Below Horizontal Crew Rooms Bar) */}
        {!selectedRoom ? (
          <View style={styles.emptyStateCard}>
            <Users size={36} color={THEME.colors.textDim} style={{ marginBottom: 12 }} />
            <Text style={styles.emptyStateTitle}>No Crew Room Selected</Text>
            <Text style={styles.emptyStateDesc}>
              Start a new crew room to begin directing with friends as the admin and add your collaborators!
            </Text>
            <TouchableOpacity
              style={styles.emptyStartBtn}
              onPress={() => setIsCreateModalOpen(true)}
              activeOpacity={0.8}
            >
              <Plus size={16} color="#FFF" style={{ marginRight: 6 }} />
              <Text style={styles.emptyStartBtnText}>Start New Crew Room</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.roomDetailWorkspace}>
            {/* Unified Big Card: Crew Members & Video Generation */}
            <View style={styles.unifiedWorkspaceCard}>
              {/* Top Section: Crew Members */}
              <View style={styles.membersSectionHeader}>
                <View style={styles.membersHeaderLeft}>
                  <Users size={16} color={THEME.colors.primaryLight} />
                  <Text style={styles.membersSectionTitle}>Crew Members</Text>
                  <View style={styles.memberCountBadge}>
                    <Text style={styles.memberCountText}>
                      {members.length > 0 ? members.length : 1}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Members Avatar Row */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.membersAvatarRow}
              >
                {/* Admin Member (Always shown first) */}
                <View style={styles.memberAvatarCol}>
                  <View style={styles.avatarBorderWrapper}>
                    <Image
                      source={{
                        uri:
                          (members[0]?.profile?.avatar_url) ||
                          currentUser?.avatar_url ||
                          'https://api.dicebear.com/7.x/bottts/png?seed=admin',
                      }}
                      style={styles.memberAvatarImg}
                    />
                    <View style={styles.adminCrownBadge}>
                      <Crown size={10} color="#000" />
                    </View>
                  </View>
                  <Text style={styles.memberNameText} numberOfLines={1}>
                    {members[0]?.profile?.username || currentUser?.username || 'Admin'}
                  </Text>
                  <Text style={styles.memberRoleTag}>Admin / Host</Text>
                </View>

                {/* Remaining Crew Members */}
                {members.slice(1).map((m, idx) => (
                  <View key={m.user_id || idx} style={styles.memberAvatarCol}>
                    <View style={styles.avatarBorderWrapperMuted}>
                      <Image
                        source={{
                          uri:
                            m.profile?.avatar_url ||
                            `https://api.dicebear.com/7.x/bottts/png?seed=${m.user_id}`,
                        }}
                        style={styles.memberAvatarImg}
                      />
                    </View>
                    <Text style={styles.memberNameText} numberOfLines={1}>
                      {m.profile?.username || `Director ${idx + 2}`}
                    </Text>
                    <Text style={styles.memberRoleTag}>Director</Text>
                  </View>
                ))}

                {/* Quick Add Member Pill */}
                <TouchableOpacity
                  style={styles.inviteDashedCard}
                  onPress={() => setIsInviteModalVisible(true)}
                  activeOpacity={0.8}
                >
                  <View style={styles.inviteDashedCircle}>
                    <UserPlus size={16} color="#A78BFA" />
                  </View>
                  <Text style={styles.inviteDashedText}>Invite</Text>
                </TouchableOpacity>
              </ScrollView>

              {/* Divider between Crew Members and Member Video Generation */}
              <View style={styles.workspaceCardDivider} />

              {/* Bottom Section: Video Generation by Members */}
              <View style={styles.videoGenSection}>
                <View style={styles.videoGenSectionHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Sparkles size={16} color="#8B5CF6" />
                    <Text style={styles.videoGenTitle}>Members Video Generation</Text>
                  </View>
                </View>

                {/* Master Video Preview if Finished */}
                {(selectedRoom.final_video_url || selectedRoom.master_video_url) ? (
                  <View style={styles.masterVideoCard}>
                    <View style={styles.masterVideoHeader}>
                      <View style={styles.completedBadge}>
                        <CheckCircle size={14} color="#10B981" />
                        <Text style={styles.completedBadgeText}>MASTER FILM COMPLETED</Text>
                      </View>
                      <TouchableOpacity
                        style={styles.watchPremiereBtn}
                        onPress={() => onOpenRoom(selectedRoom)}
                        activeOpacity={0.8}
                      >
                        <Play size={12} color="#FFF" fill="#FFF" />
                        <Text style={styles.watchPremiereBtnText}>Premiere Screening</Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.masterVideoDesc}>
                      All scenes have been generated and edited together by the film crew!
                    </Text>
                  </View>
                ) : null}

                {/* Generated Scene Turns by Members */}
                {turns.length === 0 ? (
                  <View style={styles.noScenesCard}>
                    {/* Top Badge */}
                    <View style={styles.directSceneBadgeRow}>
                      <View style={styles.directSceneBadge}>
                        <Sparkles size={13} color="#F59E0B" />
                        <Text style={styles.directSceneBadgeText}>DIRECT FIRST SCENE</Text>
                      </View>
                      <View style={styles.sceneCounterPill}>
                        <Text style={styles.sceneCounterPillText}>Scene 1 Set</Text>
                      </View>
                    </View>

                    <Text style={styles.noScenesTitle}>Choose Production Format</Text>
                    <Text style={styles.noScenesDesc}>
                      Select your production format to start directing Scene 1 with your crew:
                    </Text>

                    {/* Mode Choices: Normal Scene (30s) vs Music Video (2m) */}
                    <View style={styles.directChoiceRow}>
                      <TouchableOpacity
                        style={[
                          styles.directChoiceTab,
                          directMode === 'normal_scene' && styles.directChoiceTabActive,
                        ]}
                        onPress={() => setDirectMode('normal_scene')}
                        activeOpacity={0.8}
                      >
                        <View
                          style={[
                            styles.directChoiceIconBox,
                            directMode === 'normal_scene' && styles.directChoiceIconBoxActive,
                          ]}
                        >
                          <Film
                            size={18}
                            color={directMode === 'normal_scene' ? '#22D3EE' : THEME.colors.textDim}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text
                              style={[
                                styles.directChoiceTitle,
                                directMode === 'normal_scene' && styles.directChoiceTitleActive,
                              ]}
                            >
                              Normal Scene
                            </Text>
                            <View style={styles.durationChipCyan}>
                              <Text style={styles.durationChipTextCyan}>30s</Text>
                            </View>
                          </View>
                          <Text style={styles.directChoiceSubtitle}>
                            3 scenes • 2 shots • Live voice dialogue & lip-sync
                          </Text>
                        </View>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.directChoiceTab,
                          directMode === 'music_video' && styles.directChoiceTabActivePink,
                        ]}
                        onPress={() => setDirectMode('music_video')}
                        activeOpacity={0.8}
                      >
                        <View
                          style={[
                            styles.directChoiceIconBox,
                            directMode === 'music_video' && styles.directChoiceIconBoxActivePink,
                          ]}
                        >
                          <Music
                            size={18}
                            color={directMode === 'music_video' ? '#F472B6' : THEME.colors.textDim}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text
                              style={[
                                styles.directChoiceTitle,
                                directMode === 'music_video' && styles.directChoiceTitleActivePink,
                              ]}
                            >
                              Music Video
                            </Text>
                            <View style={styles.durationChipPink}>
                              <Text style={styles.durationChipTextPink}>2m</Text>
                            </View>
                          </View>
                          <Text style={styles.directChoiceSubtitle}>
                            12 scenes • AI soundtrack & lyrics • Visual continuity
                          </Text>
                        </View>
                      </TouchableOpacity>
                    </View>

                    {/* Combined Action Button: Direct First Scene + Start Normal Scene or Start Music Video */}
                    <TouchableOpacity
                      style={[
                        styles.directFirstSceneBtn,
                        directMode === 'music_video'
                          ? styles.directFirstSceneBtnPink
                          : styles.directFirstSceneBtnCyan,
                      ]}
                      onPress={handleOpenDirectFirstSceneModal}
                      activeOpacity={0.8}
                    >
                      <Sparkles size={17} color="#FFF" />
                      <Text style={styles.directFirstSceneBtnText} numberOfLines={2}>
                        {directMode === 'normal_scene'
                          ? 'Direct First Scene\n(Start 30s Normal Scene)'
                          : 'Direct First Scene\n(Start 2m Music Video)'}
                      </Text>
                      <ArrowRight size={17} color="#FFF" />
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.turnsList}>
                    {turns.map((turn, index) => {
                      const hasClipVideo = Boolean(turn.clip_video_url);
                      const thumbUrl = turn.last_frame_url;
                      const isVoiceAttached = Boolean(turn.shot_1_audio_url || turn.shot_2_audio_url);

                      return (
                        <View key={turn.id || index} style={styles.sceneTurnCard}>
                          <View style={styles.sceneTurnHeader}>
                            <View style={styles.sceneTurnLeft}>
                              <View style={styles.sceneNumberBadge}>
                                <Text style={styles.sceneNumberText}>SCENE {index + 1}</Text>
                              </View>
                              <Text style={styles.sceneAuthorText}>
                                By @{turn.author_profile?.username || 'Crew Member'}
                              </Text>
                            </View>

                            {hasClipVideo ? (
                              <TouchableOpacity
                                style={styles.playClipBtn}
                                activeOpacity={0.8}
                                onPress={() => {
                                  const audio = turn.audio_segment_url || turn.shot_1_audio_url || selectedRoom.final_song_url || null;
                                  setPreviewVideoUrl(turn.clip_video_url || null);
                                  setPreviewAudioUrl(audio);
                                  setPreviewTitle(`Scene ${index + 1} (10s Cut)`);
                                }}
                              >
                                <Play size={11} color="#FFF" fill="#FFF" />
                                <Text style={styles.playClipBtnText}>Watch (10s)</Text>
                              </TouchableOpacity>
                            ) : (
                              <View style={styles.generatingClipBadge}>
                                <ActivityIndicator size="small" color="#F59E0B" />
                                <Text style={styles.generatingClipText}>Rendering Video</Text>
                              </View>
                            )}
                          </View>

                          {/* Dialogue / Voice Highlights */}
                          {isVoiceAttached && (
                            <View style={styles.voiceAttachedTag}>
                              <Volume2 size={12} color="#10B981" />
                              <Text style={styles.voiceAttachedTagText}>
                                Actor Reference Voice Attached
                              </Text>
                            </View>
                          )}

                          <Text style={styles.sceneScriptText} numberOfLines={3}>
                            {turn.scene_text}
                          </Text>

                          {/* Video Thumbnail if available */}
                          {thumbUrl && (
                            <TouchableOpacity
                              style={styles.thumbWrap}
                              activeOpacity={0.9}
                              onPress={() => {
                                if (turn.clip_video_url) {
                                  const audio = turn.audio_segment_url || turn.shot_1_audio_url || selectedRoom.final_song_url || null;
                                  setPreviewVideoUrl(turn.clip_video_url);
                                  setPreviewAudioUrl(audio);
                                  setPreviewTitle(`Scene ${index + 1} (10s Cut)`);
                                }
                              }}
                            >
                              <Image source={{ uri: thumbUrl }} style={styles.thumbImg} />
                              <View style={styles.thumbOverlay}>
                                <View style={styles.thumbPlayCircle}>
                                  <Play size={14} color="#FFF" fill="#FFF" />
                                </View>
                                <Text style={styles.thumbText}>Play 10s Scene Video</Text>
                              </View>
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })}

                    {/* Continue Next Scene Prompt Card */}
                    {turns.length < (selectedRoom.project_type === 'music_video' ? 12 : 3) && (
                      <TouchableOpacity
                        style={styles.nextTurnCard}
                        onPress={() => onOpenRoom(selectedRoom, false, 'CrewTab')}
                        activeOpacity={0.8}
                      >
                        <View style={styles.nextTurnIcon}>
                          <Plus size={18} color="#8B5CF6" />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.nextTurnTitle}>
                            Direct Scene {turns.length + 1}
                          </Text>
                          <Text style={styles.nextTurnDesc}>
                            {selectedRoom.project_type === 'music_video'
                              ? 'Continue the 2-minute song story with the next 10-second scene.'
                              : 'Write character dialogue, record actor voice, and direct 2 shots.'}
                          </Text>
                        </View>
                        <ArrowRight size={16} color={THEME.colors.primaryLight} />
                      </TouchableOpacity>
                    )}
                  </View>
                )}
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      {/* Admin "Start New Crew Room" Modal */}
      <Modal
        visible={isCreateModalOpen}
        transparent
        animationType="none"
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
          <Animated.View
            style={[
              styles.modalCard,
              {
                transform: [{ translateY }],
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Users size={18} color="#8B5CF6" />
                <Text style={styles.modalTitle}>Start New Crew Room</Text>
              </View>
              <TouchableOpacity
                onPress={() => animateDismiss()}
                style={styles.modalCloseBtn}
                activeOpacity={0.8}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              You will start as the sole Admin / Host, and you can invite your film crew right inside the room.
            </Text>

            {/* Room Title */}
            <Text style={styles.inputLabel}>Crew Room Title</Text>
            <TextInput
              style={styles.textInput}
              placeholder="e.g. Chill Guys"
              placeholderTextColor={THEME.colors.textDim}
              value={newRoomTitle}
              onChangeText={setNewRoomTitle}
            />

            {/* Submit Button */}
            <TouchableOpacity
              style={styles.modalSubmitBtn}
              onPress={handleCreateRoomSubmit}
              disabled={isSubmittingNewRoom}
              activeOpacity={0.8}
            >
              {isSubmittingNewRoom ? (
                <ActivityIndicator size="small" color="#FFF" />
              ) : (
                <>
                  <Plus size={18} color="#FFF" style={{ marginRight: 6 }} />
                  <Text style={styles.modalSubmitBtnText}>Create Crew Room</Text>
                </>
              )}
            </TouchableOpacity>
          </Animated.View>
        </View>
      </Modal>

      {/* Scene Title Modal (Prompt before Directing First Scene) */}
      <Modal
        visible={isSceneTitleModalOpen}
        transparent
        animationType="fade"
        onRequestClose={handleCloseSceneTitleModal}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={styles.backdropBackground}
            activeOpacity={1}
            onPress={handleCloseSceneTitleModal}
          />
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Clapperboard
                  size={20}
                  color={directMode === 'music_video' ? '#EC4899' : '#06B6D4'}
                />
                <Text style={styles.modalTitle}>Name Your Scene</Text>
              </View>
              <TouchableOpacity
                onPress={handleCloseSceneTitleModal}
                style={styles.modalCloseBtn}
                activeOpacity={0.8}
                disabled={isDirectingScene}
              >
                <X size={20} color="#FFF" />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalSub}>
              Enter a title for this scene. It will be displayed at the top bar of your director workspace.
            </Text>

            {/* Scene Title Input */}
            <Text style={styles.inputLabel}>Scene Title</Text>
            <TextInput
              style={[
                styles.textInput,
                directMode === 'music_video' ? styles.textInputFocusPink : styles.textInputFocusCyan,
              ]}
              placeholder={directMode === 'music_video' ? 'e.g. Neon Streets - Music Video' : 'e.g. The Alleyway Encounter'}
              placeholderTextColor={THEME.colors.textDim}
              value={sceneTitleInput}
              onChangeText={setSceneTitleInput}
              autoFocus
              selectTextOnFocus
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={handleConfirmDirectFirstScene}
              editable={!isDirectingScene}
            />

            {/* Buttons Row */}
            <View style={styles.modalButtonsRow}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={handleCloseSceneTitleModal}
                disabled={isDirectingScene}
                activeOpacity={0.8}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.modalConfirmBtn,
                  directMode === 'music_video'
                    ? styles.modalConfirmBtnPink
                    : styles.modalConfirmBtnCyan,
                ]}
                onPress={handleConfirmDirectFirstScene}
                disabled={isDirectingScene}
                activeOpacity={0.8}
              >
                {isDirectingScene ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <>
                    <Sparkles size={16} color="#FFF" />
                    <Text style={styles.modalConfirmBtnText}>Direct Scene</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* WhatsApp, iMessage & Link Invite Modal */}
      {selectedRoom && (
        <InviteModal
          visible={isInviteModalVisible}
          room={selectedRoom}
          onClose={() => setIsInviteModalVisible(false)}
        />
      )}

      {/* 10-Second Scene Video Preview Modal */}
      {previewVideoUrl && (
        <ScenePreviewModal
          videoUrl={previewVideoUrl}
          audioUrl={previewAudioUrl}
          title={previewTitle}
          onClose={() => {
            setPreviewVideoUrl(null);
            setPreviewAudioUrl(null);
          }}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 54,
    paddingBottom: 16,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  crewIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.3)',
  },
  headerTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  scrollContent: {
    paddingBottom: 24,
  },

  /* Horizontal Crew Rooms Bar */
  crewBarSection: {
    paddingTop: 8,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderColor: THEME.colors.border,
    backgroundColor: 'rgba(15, 23, 42, 0.4)',
  },
  crewBarHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingLeft: 24,
    paddingRight: 12,
    marginBottom: 8,
  },
  crewBarTitle: {
    color: '#8B5CF6',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  crewBarSubtitle: {
    color: THEME.colors.textDim,
    fontSize: 12,
  },
  horizontalRoomsList: {
    paddingLeft: 24,
    paddingRight: 12,
    gap: 8,
  },
  addRoomCard: {
    width: 40,
    height: 40,
    borderRadius: THEME.radius.md,
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
    borderWidth: 1.5,
    borderColor: 'rgba(139, 92, 246, 0.4)',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addRoomCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: THEME.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addRoomText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  roomChipCard: {
    minWidth: 60,
    maxWidth: 140,
    height: 40,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  roomChipCardSelected: {
    borderColor: '#8B5CF6',
    borderWidth: 1.5,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
  },
  activeDotBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#A78BFA',
  },
  roomChipTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '800',
    textAlign: 'center',
  },

  /* Empty State */
  emptyStateCard: {
    margin: 12,
    padding: 18,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    alignItems: 'center',
  },
  emptyStateTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptyStateDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 12,
  },
  emptyStartBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: THEME.radius.full,
  },
  emptyStartBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },

  /* Selected Room Detail Workspace */
  roomDetailWorkspace: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 16,
  },

  /* Big Unified Card (Crew Members + Member Video Generation) */
  unifiedWorkspaceCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginTop: 2
  },
  workspaceCardDivider: {
    height: 1,
    backgroundColor: THEME.colors.border,
    marginHorizontal: -4,
    marginTop: 6,
    marginBottom: 8,
    opacity: 0.75,
  },
  membersSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },

  /* Members Section */
  membersSectionCard: {
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.lg,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  membersHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  membersHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  membersSectionTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  memberCountBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: THEME.radius.full,
  },
  memberCountText: {
    color: THEME.colors.primaryLight,
    fontSize: 11,
    fontWeight: '800',
  },
  addMemberBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: THEME.radius.full,
    gap: 4,
  },
  addMemberBtnText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  membersAvatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 2,
  },
  memberAvatarCol: {
    alignItems: 'center',
    width: 68,
  },
  avatarBorderWrapper: {
    position: 'relative',
    borderWidth: 2,
    borderColor: '#8B5CF6',
    borderRadius: 24,
    padding: 2,
    marginBottom: 4,
  },
  avatarBorderWrapperMuted: {
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    borderRadius: 24,
    padding: 2,
    marginBottom: 4,
  },
  memberAvatarImg: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#334155',
  },
  adminCrownBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    backgroundColor: '#F59E0B',
    borderRadius: 8,
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberNameText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  memberRoleTag: {
    color: THEME.colors.textMuted,
    fontSize: 9,
    marginTop: 1,
  },
  inviteDashedCard: {
    alignItems: 'center',
    width: 60,
  },
  inviteDashedCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: '#8B5CF6',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  inviteDashedText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '700',
  },

  /* Room Banner */
  roomBannerCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  roomBannerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  roomBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  projectModePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  projectModeScene: {
    backgroundColor: 'rgba(6, 182, 212, 0.15)',
  },
  projectModeMv: {
    backgroundColor: 'rgba(236, 72, 153, 0.15)',
  },
  projectModePillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  genreBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  genreBadgeText: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  roomDetailTitle: {
    color: '#FFF',
    fontSize: 19,
    fontWeight: '800',
  },
  enterStudioBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: THEME.radius.md,
    gap: 4,
  },
  enterStudioBtnText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  roomBannerSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },

  /* Video Generation Section */
  videoGenSection: {
    gap: 8,
  },
  videoGenSectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4
  },
  videoGenTitle: {
    color: '#FFF',
    fontSize: 20,
    fontWeight: '700',
  },
  videoGenSub: {
    color: '#8B5CF6',
    fontSize: 12,
    fontWeight: '700',
  },
  masterVideoCard: {
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    borderRadius: THEME.radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.3)',
  },
  masterVideoHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  completedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  completedBadgeText: {
    color: '#10B981',
    fontSize: 11,
    fontWeight: '800',
  },
  watchPremiereBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10B981',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  watchPremiereBtnText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  masterVideoDesc: {
    color: THEME.colors.textMuted,
    fontSize: 11,
  },
  noScenesCard: {
    gap: 8,
  },
  directSceneBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  directSceneBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: THEME.radius.full,
    gap: 4,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.3)',
  },
  directSceneBadgeText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  sceneCounterPill: {
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: THEME.radius.full,
  },
  sceneCounterPillText: {
    color: '#A78BFA',
    fontSize: 10,
    fontWeight: '700',
  },
  noScenesTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  noScenesDesc: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    lineHeight: 17,
    marginBottom: 6,
  },
  directChoiceRow: {
    gap: 6,
  },
  directChoiceTab: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderRadius: THEME.radius.md,
    padding: 8,
    borderWidth: 1.5,
    borderColor: THEME.colors.border,
    gap: 10,
  },
  directChoiceTabActive: {
    borderColor: '#06B6D4',
    backgroundColor: 'rgba(6, 182, 212, 0.1)',
  },
  directChoiceTabActivePink: {
    borderColor: '#EC4899',
    backgroundColor: 'rgba(236, 72, 153, 0.1)',
  },
  directChoiceIconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  directChoiceIconBoxActive: {
    backgroundColor: 'rgba(6, 182, 212, 0.2)',
  },
  directChoiceIconBoxActivePink: {
    backgroundColor: 'rgba(236, 72, 153, 0.2)',
  },
  directChoiceTitle: {
    color: THEME.colors.textMuted,
    fontSize: 16,
    fontWeight: '700',
  },
  directChoiceTitleActive: {
    color: '#22D3EE',
  },
  directChoiceTitleActivePink: {
    color: '#F472B6',
  },
  durationChipCyan: {
    backgroundColor: 'rgba(6, 182, 212, 0.2)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  durationChipTextCyan: {
    color: '#22D3EE',
    fontSize: 9,
    fontWeight: '800',
  },
  durationChipPink: {
    backgroundColor: 'rgba(236, 72, 153, 0.2)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  durationChipTextPink: {
    color: '#F472B6',
    fontSize: 9,
    fontWeight: '800',
  },
  directChoiceSubtitle: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    marginTop: 5,
  },
  directGenreSection: {
    marginTop: 1,
    gap: 4,
  },
  directGenreLabel: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  directGenreScroll: {
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 1,
  },
  directGenreChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: THEME.radius.full,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  directGenreChipSelected: {
    backgroundColor: 'rgba(236, 72, 153, 0.2)',
    borderColor: '#EC4899',
  },
  directGenreChipTextSelected: {
    color: '#F472B6',
    fontWeight: '700',
  },
  directFirstSceneBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    minHeight: 52,
    borderRadius: THEME.radius.md,
    marginTop: 6,
    marginBottom: 2,
  },
  directFirstSceneBtnCyan: {
    backgroundColor: '#0891B2',
  },
  directFirstSceneBtnPink: {
    backgroundColor: '#DB2777',
  },
  directFirstSceneBtnText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
    flex: 1,
    marginHorizontal: 8,
    lineHeight: 19,
  },
  turnsList: {
    gap: 8,
  },
  sceneTurnCard: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  sceneTurnHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  sceneTurnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sceneNumberBadge: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sceneNumberText: {
    color: THEME.colors.primaryLight,
    fontSize: 10,
    fontWeight: '800',
  },
  sceneAuthorText: {
    color: THEME.colors.textMuted,
    fontSize: 12,
  },
  playClipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#8B5CF6',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  playClipBtnText: {
    color: '#FFF',
    fontSize: 11,
    fontWeight: '700',
  },
  generatingClipBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    gap: 6,
  },
  generatingClipText: {
    color: '#F59E0B',
    fontSize: 10,
    fontWeight: '700',
  },
  voiceAttachedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    marginBottom: 6,
    alignSelf: 'flex-start',
  },
  voiceAttachedTagText: {
    color: '#10B981',
    fontSize: 11,
    fontWeight: '600',
  },
  sceneScriptText: {
    color: '#FFF',
    fontSize: 12,
    lineHeight: 18,
  },
  thumbWrap: {
    marginTop: 8,
    height: 95,
    borderRadius: 8,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: '#000',
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  thumbOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.35)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  thumbPlayCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(139, 92, 246, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbText: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '600',
  },
  nextTurnCard: {
    backgroundColor: 'rgba(139, 92, 246, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.25)',
    borderRadius: THEME.radius.md,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  nextTurnIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(139, 92, 246, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextTurnTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 1,
  },
  nextTurnDesc: {
    color: THEME.colors.textMuted,
    fontSize: 10,
    lineHeight: 14,
  },

  /* Modal */
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  backdropBackground: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  dismissArea: {
    flex: 1,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: THEME.colors.surface,
    borderRadius: THEME.radius.xl,
    padding: 22,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  modalTitle: {
    color: '#FFF',
    fontSize: 18,
    fontWeight: '800',
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalSub: {
    color: THEME.colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 16,
  },
  inputLabel: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 6,
  },
  textInput: {
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    paddingHorizontal: 12,
    height: 42,
    color: '#FFF',
    fontSize: 13,
    marginBottom: 14,
  },
  modeToggleRow: {
    gap: 8,
    marginBottom: 14,
  },
  modeOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.colors.surfaceSubtle,
    borderRadius: THEME.radius.md,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    padding: 10,
  },
  modeOptionBtnActive: {
    borderColor: '#06B6D4',
    backgroundColor: 'rgba(6, 182, 212, 0.12)',
  },
  modeOptionBtnActivePink: {
    borderColor: '#EC4899',
    backgroundColor: 'rgba(236, 72, 153, 0.12)',
  },
  modeOptionTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
  modeOptionDesc: {
    color: THEME.colors.textDim,
    fontSize: 11,
    marginTop: 2,
  },
  genreScroll: {
    marginBottom: 18,
  },
  genreChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: THEME.radius.full,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    marginRight: 8,
  },
  genreChipSelected: {
    backgroundColor: 'rgba(139, 92, 246, 0.2)',
    borderColor: '#8B5CF6',
  },
  genreChipText: {
    color: THEME.colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  genreChipTextSelected: {
    color: THEME.colors.primaryLight,
    fontWeight: '700',
  },
  modalSubmitBtn: {
    backgroundColor: THEME.colors.primary,
    borderRadius: THEME.radius.md,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSubmitBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: THEME.radius.md,
    backgroundColor: THEME.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelBtnText: {
    color: THEME.colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  modalConfirmBtn: {
    flex: 1.6,
    height: 44,
    borderRadius: THEME.radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modalConfirmBtnCyan: {
    backgroundColor: '#06B6D4',
  },
  modalConfirmBtnPink: {
    backgroundColor: '#EC4899',
  },
  modalConfirmBtnText: {
    color: '#FFF',
    fontSize: 13,
    fontWeight: '700',
  },
  textInputFocusCyan: {
    borderColor: 'rgba(6, 182, 212, 0.5)',
  },
  textInputFocusPink: {
    borderColor: 'rgba(236, 72, 153, 0.5)',
  },
});
