// CineRelay: Main Application Entry & Native Stack Navigation
import React, { useEffect } from 'react';
import { StyleSheet, View, ActivityIndicator } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import { NavigationContainer, NavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator, NativeStackScreenProps } from '@react-navigation/native-stack';

import { useAuthStore } from './src/stores/authStore';
import { useRoomStore } from './src/stores/roomStore';
import { AuthScreen } from './src/screens/AuthScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { CreateRoomScreen } from './src/screens/CreateRoomScreen';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { StoryRoomScreen } from './src/screens/StoryRoomScreen';
import { GenerationStudioScreen } from './src/screens/GenerationStudioScreen';
import { FilmPremiereScreen } from './src/screens/FilmPremiereScreen';
import { MusicGenerationScreen } from './src/screens/MusicGenerationScreen';
import { MainTabNavigator } from './src/navigation/MainTabNavigator';
import { DirectorProfileModal } from './src/components/DirectorProfileModal';
import { PaywallModal } from './src/components/PaywallModal';
import { usePaywallStore } from './src/stores/paywallStore';
import { StoryRoom, ProjectType } from './src/types';
import { THEME } from './src/constants/theme';

export type RootStackParamList = {
  MainTabs: undefined;
  Home: undefined;
  CreateRoom: { initialProjectType?: ProjectType } | undefined;
  Lobby: { room: StoryRoom; openCheckInOnLoad?: boolean };
  StoryRoom: { room: StoryRoom; originTab?: 'HomeTab' | 'CrewTab' };
  GenerationStudio: { room: StoryRoom };
  FilmPremiere: { room: StoryRoom };
  MusicGeneration: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function App() {
  const { user, isLoading: authLoading, initialize: initAuth } = useAuthStore();
  const { joinRoomById, resetActiveRoom } = useRoomStore();
  const [isProfileOpen, setIsProfileOpen] = React.useState(false);
  const navigationRef = React.useRef<NavigationContainerRef<RootStackParamList>>(null);

  // Initialize Auth and Deep Linking
  useEffect(() => {
    initAuth();

    // Deep linking handler: cinerelay://room/{roomId}
    const handleDeepLink = async (event: { url: string }) => {
      const parsed = Linking.parse(event.url);
      if (parsed.path && parsed.path.startsWith('room/')) {
        const roomId = parsed.path.replace('room/', '');
        
        // If user is not yet logged in or guest initialized, create guest profile so they can enter room
        let currentUser = useAuthStore.getState().user;
        if (!currentUser) {
          await useAuthStore.getState().signInAsGuest();
          currentUser = useAuthStore.getState().user;
        }

        const ok = await joinRoomById(roomId);
        if (ok) {
          const room = useRoomStore.getState().activeRoom;
          if (room && navigationRef.current) {
            navigationRef.current.navigate('Lobby', { room, openCheckInOnLoad: true });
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

  // Whenever an authenticated or guest user is present, load their groups/rooms from database
  useEffect(() => {
    if (user?.id) {
      useRoomStore.getState().fetchUserRooms();
    }
  }, [user?.id]);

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
        <AuthScreen onAuthenticated={() => {}} />
      </>
    );
  }

  return (
    <SafeAreaProvider>
      <View style={styles.container}>
        <StatusBar style="light" />
        <NavigationContainer ref={navigationRef}>
        <Stack.Navigator
          initialRouteName="MainTabs"
          screenOptions={{
            headerShown: false,
            gestureEnabled: true,
            fullScreenGestureEnabled: true,
            animation: 'slide_from_right',
            contentStyle: { backgroundColor: THEME.colors.background },
          }}
        >
          <Stack.Screen name="MainTabs">
            {({ navigation }) => (
              <MainTabNavigator
                onOpenCreate={(mode) => {
                  navigation.navigate('CreateRoom', { initialProjectType: mode || 'normal_scene' });
                }}
                onOpenRoom={(room, directToStory, originTab) => {
                  if (directToStory) {
                    navigation.navigate('StoryRoom', { room, originTab });
                  } else if (room.status === 'completed') {
                    navigation.navigate('FilmPremiere', { room });
                  } else if (room.status === 'in_progress') {
                    navigation.navigate('StoryRoom', { room, originTab });
                  } else if (room.status === 'generating_media') {
                    navigation.navigate('GenerationStudio', { room });
                  } else {
                    navigation.navigate('Lobby', { room });
                  }
                }}
                onOpenPremiere={(room) => {
                  navigation.navigate('FilmPremiere', { room });
                }}
                onOpenProfileModal={() => {
                  setIsProfileOpen(true);
                }}
              />
            )}
          </Stack.Screen>

          <Stack.Screen name="CreateRoom">
            {({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'CreateRoom'>) => (
              <CreateRoomScreen
                initialProjectType={route.params?.initialProjectType || 'normal_scene'}
                onBack={() => navigation.goBack()}
                onRoomCreated={(room) => {
                  navigation.replace('Lobby', { room });
                }}
                onOpenMusicStudio={() => {
                  navigation.navigate('MusicGeneration');
                }}
              />
            )}
          </Stack.Screen>

          <Stack.Screen name="Lobby">
            {({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Lobby'>) => (
              <LobbyScreen
                room={route.params.room}
                openCheckInOnLoad={route.params.openCheckInOnLoad}
                onBack={() => {
                  resetActiveRoom();
                  navigation.navigate('MainTabs');
                }}
                onStartStory={() => {
                  navigation.navigate('StoryRoom', { room: route.params.room });
                }}
              />
            )}
          </Stack.Screen>

          <Stack.Screen name="StoryRoom">
            {({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'StoryRoom'>) => (
              <StoryRoomScreen
                room={route.params.room}
                onBack={() => {
                  if (navigation.canGoBack()) {
                    navigation.goBack();
                  } else if (route.params.originTab) {
                    navigation.navigate('MainTabs', { screen: route.params.originTab } as any);
                  } else {
                    navigation.navigate('MainTabs');
                  }
                }}
                onGenerationStarted={() => {
                  navigation.replace('GenerationStudio', { room: route.params.room });
                }}
              />
            )}
          </Stack.Screen>

          <Stack.Screen name="GenerationStudio">
            {({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'GenerationStudio'>) => (
              <GenerationStudioScreen
                room={route.params.room}
                onFinished={(completedRoom) => {
                  navigation.replace('FilmPremiere', { room: completedRoom });
                }}
              />
            )}
          </Stack.Screen>

          <Stack.Screen name="FilmPremiere">
            {({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'FilmPremiere'>) => (
              <FilmPremiereScreen
                room={route.params.room}
                onBack={() => {
                  resetActiveRoom();
                  navigation.navigate('MainTabs');
                }}
                onNewFilm={() => {
                  resetActiveRoom();
                  navigation.navigate('CreateRoom', { initialProjectType: 'normal_scene' });
                }}
              />
            )}
          </Stack.Screen>

          <Stack.Screen name="MusicGeneration">
            {({ navigation }) => (
              <MusicGenerationScreen
                onBack={() => navigation.goBack()}
                onTrackReady={(_trackId, _audioUrl) => {
                  navigation.navigate('CreateRoom', { initialProjectType: 'music_video' });
                }}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>

      {/* Global React Native Modals */}
      <PaywallModal />

      <DirectorProfileModal
        visible={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        onSwitchAccount={() => setIsProfileOpen(false)}
      />
    </View>
  </SafeAreaProvider>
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
