// CineRelay: Main Application Entry & State Router
import React, { useEffect, useState } from 'react';
import { StyleSheet, View, ActivityIndicator } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';

import { useAuthStore } from './src/stores/authStore';
import { useRoomStore } from './src/stores/roomStore';
import { AuthScreen } from './src/screens/AuthScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { CreateRoomModal } from './src/screens/CreateRoomModal';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { StoryRoomScreen } from './src/screens/StoryRoomScreen';
import { GenerationStudioScreen } from './src/screens/GenerationStudioScreen';
import { FilmPremiereScreen } from './src/screens/FilmPremiereScreen';
import { MusicGenerationScreen } from './src/screens/MusicGenerationScreen';
import { PaywallModal } from './src/components/PaywallModal';
import { StoryRoom, ProjectType } from './src/types';
import { THEME } from './src/constants/theme';

type CurrentScreen = 'auth' | 'home' | 'lobby' | 'story_room' | 'generating' | 'premiere' | 'music_generation';

export default function App() {
  const { user, isLoading: authLoading, initialize: initAuth } = useAuthStore();
  const { activeRoom, joinRoomById, resetActiveRoom } = useRoomStore();

  const [screen, setScreen] = useState<CurrentScreen>('home');
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [createProjectType, setCreateProjectType] = useState<ProjectType>('normal_scene');
  const [targetRoom, setTargetRoom] = useState<StoryRoom | null>(null);

  // Initialize Auth and Deep Linking
  useEffect(() => {
    initAuth();

    // Deep linking handler: cinerelay://room/{roomId}
    const handleDeepLink = async (event: { url: string }) => {
      const parsed = Linking.parse(event.url);
      if (parsed.path && parsed.path.startsWith('room/')) {
        const roomId = parsed.path.replace('room/', '');
        const ok = await joinRoomById(roomId);
        if (ok) {
          const room = useRoomStore.getState().activeRoom;
          if (room) {
            setTargetRoom(room);
            setScreen('lobby');
          }
        }
      }
    };

    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink({ url });
    });

    const sub = Linking.addEventListener('url', handleDeepLink);
    return () => sub.remove();
  }, []);

  // Show loading indicator during initial auth check
  if (authLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={THEME.colors.primary} />
      </View>
    );
  }

  // If user is not logged in, gate strictly on AuthScreen
  if (!user) {
    return (
      <>
        <StatusBar style="light" />
        <AuthScreen onAuthenticated={() => setScreen('home')} />
      </>
    );
  }

  const handleRoomCreated = (room: StoryRoom) => {
    setTargetRoom(room);
    setCreateModalVisible(false);
    setScreen('lobby');
  };

  const handleOpenRoom = (room: StoryRoom) => {
    setTargetRoom(room);
    if (room.status === 'completed') {
      setScreen('premiere');
    } else if (room.status === 'in_progress') {
      setScreen('story_room');
    } else if (room.status === 'generating_media') {
      setScreen('generating');
    } else {
      setScreen('lobby');
    }
  };

  const renderActiveScreen = () => {
    switch (screen) {
      case 'lobby':
        return targetRoom ? (
          <LobbyScreen
            room={targetRoom}
            onBack={() => {
              resetActiveRoom();
              setScreen('home');
            }}
            onStartStory={() => setScreen('story_room')}
          />
        ) : null;

      case 'story_room':
        return targetRoom ? (
          <StoryRoomScreen
            room={targetRoom}
            onBack={() => setScreen('home')}
            onGenerationStarted={() => setScreen('generating')}
          />
        ) : null;

      case 'generating':
        return targetRoom ? (
          <GenerationStudioScreen
            room={targetRoom}
            onFinished={(completedRoom) => {
              setTargetRoom(completedRoom);
              setScreen('premiere');
            }}
          />
        ) : null;

      case 'premiere':
        return targetRoom ? (
          <FilmPremiereScreen
            room={targetRoom}
            onBack={() => {
              resetActiveRoom();
              setScreen('home');
            }}
            onNewFilm={() => {
              resetActiveRoom();
              setScreen('home');
              setCreateModalVisible(true);
            }}
          />
        ) : null;

      case 'music_generation':
        return (
          <MusicGenerationScreen
            onBack={() => setScreen('home')}
            onTrackReady={(_trackId, _audioUrl) => {
              setScreen('home');
              setCreateModalVisible(true);
            }}
          />
        );

      case 'home':
      default:
        return (
          <HomeScreen
            onOpenCreate={(mode) => {
              setCreateProjectType(mode || 'normal_scene');
              setCreateModalVisible(true);
            }}
            onOpenRoom={handleOpenRoom}
            onOpenPremiere={(room) => {
              setTargetRoom(room);
              setScreen('premiere');
            }}
          />
        );
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      {renderActiveScreen()}

      {/* Creation Modal */}
      <CreateRoomModal
        visible={createModalVisible}
        initialProjectType={createProjectType}
        onClose={() => setCreateModalVisible(false)}
        onRoomCreated={handleRoomCreated}
        onOpenMusicStudio={() => setScreen('music_generation')}
      />

      {/* Global RevenueCat Paywall Modal */}
      <PaywallModal />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  loadingContainer: {
    flex: 1,
    backgroundColor: THEME.colors.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
