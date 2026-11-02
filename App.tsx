// CineRelay: Main Application Entry & Native Stack Navigation
import React, { useEffect } from "react";
import { StyleSheet, View, ActivityIndicator, Modal, Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import * as Linking from "expo-linking";
import {
  NavigationContainer,
  NavigationContainerRef,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  NativeStackScreenProps,
} from "@react-navigation/native-stack";

import { useAuthStore } from "./src/stores/authStore";
import { useRoomStore } from "./src/stores/roomStore";
import { AuthScreen } from "./src/screens/AuthScreen";
import { LegalAgreementGate } from "./src/components/LegalAgreementGate";
import { useLegalAgreementStore } from "./src/stores/legalAgreementStore";
import { HomeScreen } from "./src/screens/HomeScreen";
import { CreateRoomScreen } from "./src/screens/CreateRoomScreen";
import { LobbyScreen } from "./src/screens/LobbyScreen";
import { StoryRoomScreen } from "./src/screens/StoryRoomScreen";
import { DirectSceneScreen } from "./src/screens/DirectSceneScreen";
import { FilmPremiereScreen } from "./src/screens/FilmPremiereScreen";
import { MainTabNavigator } from "./src/navigation/MainTabNavigator";
import { DirectorProfileModal } from "./src/components/DirectorProfileModal";
import { PaywallModal } from "./src/components/PaywallModal";
import { FreeRewardsModal } from "./src/components/FreeRewardsModal";
import { usePaywallStore } from "./src/stores/paywallStore";
import { StoryRoom } from "./src/types";
import { THEME } from "./src/constants/theme";
import type { SoloSceneDraft } from "./src/types/solo";

export type RootStackParamList = {
  MainTabs: undefined;
  Home: undefined;
  CreateRoom: undefined;
  DirectScene: { draft?: SoloSceneDraft } | undefined;
  Lobby: { room: StoryRoom; openCheckInOnLoad?: boolean };
  StoryRoom: { room: StoryRoom; originTab?: "HomeTab" | "CrewTab" };
  FilmPremiere: { room: StoryRoom };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

function extractRoomIdFromUrl(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = Linking.parse(url);
    if (
      parsed.queryParams?.roomId &&
      typeof parsed.queryParams.roomId === "string"
    ) {
      return parsed.queryParams.roomId.trim();
    }
    if (
      parsed.queryParams?.room &&
      typeof parsed.queryParams.room === "string"
    ) {
      return parsed.queryParams.room.trim();
    }
    // Handling directmemoir://room/{id} or cinerelay://room/{id} where hostname='room' and path='{id}'
    if (parsed.hostname === "room" && parsed.path) {
      const clean = parsed.path.replace(/^\//, "").split("/")[0]?.trim();
      if (clean) return clean;
    }
    // Handling exp://.../--/room/{id} or https://.../room/{id}
    if (parsed.path) {
      const parts = parsed.path.split("/");
      const roomIdx = parts.indexOf("room");
      if (roomIdx !== -1 && parts[roomIdx + 1]) {
        return parts[roomIdx + 1].trim();
      }
    }
    // Direct regex match fallback
    const match = url.match(/(?:\/room\/|:\/\/room\/)([a-zA-Z0-9_-]+)/);
    if (match && match[1]) {
      return match[1].trim();
    }
  } catch (err) {
    console.warn("Error parsing deep link url:", err);
  }
  return null;
}

export default function App() {
  const { user, isLoading: authLoading, initialize: initAuth } = useAuthStore();
  const { joinRoomById, resetActiveRoom } = useRoomStore();
  const [isGuestLinkOpen, setIsGuestLinkOpen] = React.useState(false);
  const [isProfileOpen, setIsProfileOpen] = React.useState(false);
  const navigationRef =
    React.useRef<NavigationContainerRef<RootStackParamList>>(null);

  // Initialize Auth and Deep Linking
  useEffect(() => {
    initAuth();

    // Deep linking handler: directmemoir://room/{roomId}, cinerelay://room/{roomId}, or auth callback
    const handleDeepLink = async (event: { url: string }) => {
      const url = event.url;
      if (!url) return;

      // Handle OAuth Redirect / Auth Callback
      if (
        url.includes("auth/callback") ||
        url.includes("#access_token") ||
        url.includes("code=")
      ) {
        await useAuthStore.getState().handleOAuthCallback(url);
        return;
      }

      const roomId = extractRoomIdFromUrl(url);
      if (roomId) {
        // Joining a room requires an account. Ask the invite recipient to sign
        // in first; they can reopen the invite link after authentication.
        const currentUser = useAuthStore.getState().user;
        if (!currentUser) {
          Alert.alert(
            "Sign in required",
            "Create an account or sign in, then open the invite link again to join this crew.",
          );
          return;
        }

        await useLegalAgreementStore.getState().load(currentUser.id);
        if (useLegalAgreementStore.getState().acceptedAccountId !== currentUser.id) {
          Alert.alert("Review the terms", "Review and accept the updated terms in DirectMemoir, then reopen this crew link.");
          return;
        }
        const ok = await joinRoomById(roomId);
        if (ok) {
          const room = useRoomStore.getState().activeRoom;
          if (room && navigationRef.current) {
            // Join room crew members: navigate to Crew tab with this room selected (NOT starting movies automatically)
            navigationRef.current.navigate("MainTabs", {
              screen: "CrewTab",
              params: { selectedRoomId: room.id },
            } as any);
          }
        } else {
          const message = useRoomStore.getState().error;
          Alert.alert(
            message?.startsWith("JOIN_REQUEST_PENDING:") ? "Join request sent" : "Unable to join crew",
            message?.startsWith("JOIN_REQUEST_PENDING:")
              ? "An existing crew member needs to approve your request before you can join."
              : message || "Please try again.",
          );
        }
      }
    };

    Linking.getInitialURL().then((url) => {
      if (url) handleDeepLink({ url });
    });

    const sub = Linking.addEventListener("url", handleDeepLink);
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
      <SafeAreaProvider>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={THEME.colors.primary} />
        </View>
      </SafeAreaProvider>
    );
  }

  // If user is not logged in, gate strictly on AuthScreen
  if (!user) {
    return (
      <SafeAreaProvider>
        <StatusBar style="light" />
        <AuthScreen onAuthenticated={() => {}} />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <LegalAgreementGate accountId={user.id}>
      <View style={styles.container}>
        <StatusBar style="light" />
        <NavigationContainer ref={navigationRef}>
          <Stack.Navigator
            initialRouteName="MainTabs"
            screenOptions={{
              headerShown: false,
              gestureEnabled: true,
              fullScreenGestureEnabled: true,
              animation: "slide_from_right",
              contentStyle: { backgroundColor: THEME.colors.background },
            }}
          >
            <Stack.Screen name="MainTabs">
              {({ navigation }) => (
                <MainTabNavigator
                  onOpenCreate={() => navigation.navigate("CreateRoom")}
                  onOpenDirectScene={(draft) =>
                    navigation.navigate("DirectScene", { draft })
                  }
                  onOpenRoom={(room, directToStory, originTab) => {
                    if (directToStory) {
                      navigation.navigate("StoryRoom", { room, originTab });
                    } else if (room.status === "completed") {
                      navigation.navigate("FilmPremiere", { room });
                    } else if (room.status === "in_progress") {
                      navigation.navigate("StoryRoom", { room, originTab });
                    } else if (room.status === "generating_media") {
                      navigation.navigate("MainTabs", {
                        screen: "CrewTab",
                        params: { selectedRoomId: room.id },
                      } as any);
                    } else {
                      navigation.navigate("Lobby", { room });
                    }
                  }}
                  onOpenPremiere={(room) => {
                    navigation.navigate("FilmPremiere", { room });
                  }}
                  onOpenProfileModal={() => {
                    setIsProfileOpen(true);
                  }}
                />
              )}
            </Stack.Screen>

            <Stack.Screen name="DirectScene">
              {({
                route,
                navigation,
              }: NativeStackScreenProps<RootStackParamList, "DirectScene">) => (
                <DirectSceneScreen
                  initialDraft={route.params?.draft}
                  onBack={() => navigation.goBack()}
                  onSceneSubmitted={() => navigation.goBack()}
                />
              )}
            </Stack.Screen>

            <Stack.Screen name="CreateRoom">
              {({ navigation }: NativeStackScreenProps<RootStackParamList, "CreateRoom">) => (
                <CreateRoomScreen
                  onBack={() => navigation.goBack()}
                  onRoomCreated={(room) => {
                    navigation.replace("Lobby", { room });
                  }}
                />
              )}
            </Stack.Screen>

            <Stack.Screen name="Lobby">
              {({
                route,
                navigation,
              }: NativeStackScreenProps<RootStackParamList, "Lobby">) => (
                <LobbyScreen
                  room={route.params.room}
                  openCheckInOnLoad={route.params.openCheckInOnLoad}
                  onBack={() => {
                    resetActiveRoom();
                    navigation.navigate("MainTabs");
                  }}
                  onStartStory={() => {
                    navigation.navigate("StoryRoom", {
                      room: route.params.room,
                    });
                  }}
                />
              )}
            </Stack.Screen>

            <Stack.Screen name="StoryRoom">
              {({
                route,
                navigation,
              }: NativeStackScreenProps<RootStackParamList, "StoryRoom">) => (
                <StoryRoomScreen
                  key={`${route.params.room.id}:${route.params.room.movie_id || route.params.room.id}:${route.params.room.target_scene_index || 1}`}
                  room={route.params.room}
                  onSceneSubmitted={() => {
                    navigation.popTo("MainTabs", {
                      screen: "CrewTab",
                      params: { selectedRoomId: route.params.room.id },
                    } as any);
                  }}
                  onBack={() => {
                    if (navigation.canGoBack()) {
                      navigation.goBack();
                    } else if (route.params.originTab) {
                      navigation.navigate("MainTabs", {
                        screen: route.params.originTab,
                      } as any);
                    } else {
                      navigation.navigate("MainTabs");
                    }
                  }}
                />
              )}
            </Stack.Screen>

            <Stack.Screen name="FilmPremiere">
              {({
                route,
                navigation,
              }: NativeStackScreenProps<
                RootStackParamList,
                "FilmPremiere"
              >) => (
                <FilmPremiereScreen
                  room={route.params.room}
                  onBack={() => {
                    resetActiveRoom();
                    navigation.navigate("MainTabs");
                  }}
                  onNewFilm={() => {
                    resetActiveRoom();
                    navigation.navigate("CreateRoom");
                  }}
                />
              )}
            </Stack.Screen>
          </Stack.Navigator>
        </NavigationContainer>

        {/* Global React Native Modals */}
        <PaywallModal />
        <FreeRewardsModal />
        <Modal visible={isGuestLinkOpen} onRequestClose={() => setIsGuestLinkOpen(false)}>
          <AuthScreen
            mode="linkGuest"
            onAuthenticated={() => setIsGuestLinkOpen(false)}
            onCancel={() => setIsGuestLinkOpen(false)}
          />
        </Modal>

        <DirectorProfileModal
          visible={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
          onSwitchAccount={() => {
            setIsProfileOpen(false);
            if (useAuthStore.getState().session?.user?.is_anonymous) setIsGuestLinkOpen(true);
          }}
        />
      </View>
      </LegalAgreementGate>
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
    justifyContent: "center",
    alignItems: "center",
  },
});
