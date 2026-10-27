import React, { useEffect } from "react";
import { View, StyleSheet, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Home, Users, User, Flag, Laugh } from "lucide-react-native";
import { HomeScreen } from "../screens/HomeScreen";
import { SoloScreen } from "../screens/SoloScreen";
import { CrewScreen } from "../screens/CrewScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { ReportsScreen } from "../screens/ReportsScreen";
import { useAuthStore } from "../stores/authStore";
import { useReportAdminStore } from "../stores/reportAdminStore";
import { StoryRoom } from "../types";
import { THEME } from "../constants/theme";
import type { SoloSceneDraft } from "../types/solo";

export type MainTabParamList = {
  HomeTab: undefined;
  SoloTab: undefined;
  CrewTab:
    | {
        openCreate?: boolean;
        createRequestId?: number;
        selectedRoomId?: string;
      }
    | undefined;
  ProfileTab: undefined;
  ReportsTab: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

interface MainTabNavigatorProps {
  onOpenCreate: () => void;
  onOpenDirectScene: (draft?: SoloSceneDraft) => void;
  onOpenRoom: (
    room: StoryRoom,
    directToStory?: boolean,
    originTab?: "HomeTab" | "CrewTab",
  ) => void;
  onOpenPremiere: (room: StoryRoom) => void;
  onOpenProfileModal?: () => void;
}

export const MainTabNavigator: React.FC<MainTabNavigatorProps> = ({
  onOpenCreate,
  onOpenDirectScene,
  onOpenRoom,
  onOpenPremiere,
  onOpenProfileModal,
}) => {
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((state) => state.session?.user?.id ?? null);
  const { isAdmin, userId: checkedUserId, checkAccess } = useReportAdminStore();
  useEffect(() => {
    void checkAccess(userId);
  }, [userId, checkAccess]);
  // Apple HIG safe area: on devices with Home Indicator, insets.bottom is typically 34pt.
  // On devices without Home Indicator (iPhone SE / iPad), insets.bottom is 0pt.
  const bottomInset =
    insets.bottom > 0 ? insets.bottom : Platform.OS === "ios" ? 12 : 6;
  // Apple standard content height is 52pt (exceeds 44pt minimum touch target requirement) + bottom inset
  const tabBarHeight = 52 + bottomInset;

  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: [
          styles.tabBar,
          {
            height: tabBarHeight,
            paddingBottom: bottomInset,
            paddingTop: 6,
          },
        ],
        tabBarActiveTintColor: THEME.colors.primaryLight,
        tabBarInactiveTintColor: THEME.colors.textDim,
        tabBarLabelStyle: styles.tabBarLabel,
        tabBarItemStyle: styles.tabBarItem,
      }}
    >
      <Tab.Screen
        name="HomeTab"
        options={{
          tabBarLabel: "Home",
          tabBarIcon: ({ color, focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <Home size={22} color={color} strokeWidth={focused ? 2.5 : 2} />
            </View>
          ),
        }}
      >
        {({ navigation }) => (
          <HomeScreen
            onOpenCreate={onOpenCreate}
            onOpenDirectScene={() => onOpenDirectScene()}
            onOpenCrew={(openCreate) => {
              navigation.navigate("CrewTab", {
                openCreate,
                createRequestId: Date.now(),
              });
            }}
            onOpenCrewRoom={(roomId) => {
              navigation.navigate("CrewTab", { selectedRoomId: roomId });
            }}
            onOpenRoom={onOpenRoom}
            onOpenPremiere={onOpenPremiere}
            onOpenProfile={onOpenProfileModal}
          />
        )}
      </Tab.Screen>

      <Tab.Screen
        name="SoloTab"
        options={{
          tabBarLabel: "Solo",
          tabBarIcon: ({ color, focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <Laugh size={22} color={color} strokeWidth={focused ? 2.5 : 2} />
            </View>
          ),
        }}
      >
        {() => (
          <SoloScreen
            onOpenProfile={onOpenProfileModal}
            onOpenDirectScene={onOpenDirectScene}
          />
        )}
      </Tab.Screen>

      <Tab.Screen
        name="CrewTab"
        options={{
          tabBarLabel: "Crew",
          tabBarIcon: ({ color, focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <Users size={22} color={color} strokeWidth={focused ? 2.5 : 2} />
            </View>
          ),
        }}
      >
        {({ route }) => (
          <CrewScreen
            route={route}
            onOpenRoom={onOpenRoom}
            onOpenCreate={onOpenCreate}
            onOpenProfileModal={onOpenProfileModal}
          />
        )}
      </Tab.Screen>

      {isAdmin && checkedUserId === userId && userId && (
        <Tab.Screen
          name="ReportsTab"
          component={ReportsScreen}
          options={{
            tabBarLabel: "Reports",
            tabBarIcon: ({ color, focused }) => (
              <View
                style={[
                  styles.iconContainer,
                  focused && styles.iconContainerActive,
                ]}
              >
                <Flag size={22} color={color} strokeWidth={focused ? 2.5 : 2} />
              </View>
            ),
          }}
        />
      )}

      <Tab.Screen
        name="ProfileTab"
        options={{
          tabBarLabel: "Profile",
          tabBarIcon: ({ color, focused }) => (
            <View
              style={[
                styles.iconContainer,
                focused && styles.iconContainerActive,
              ]}
            >
              <User size={22} color={color} strokeWidth={focused ? 2.5 : 2} />
            </View>
          ),
        }}
      >
        {() => <ProfileScreen onOpenProfileModal={onOpenProfileModal} />}
      </Tab.Screen>
    </Tab.Navigator>
  );
};

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: THEME.colors.surface,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    elevation: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
  tabBarItem: {
    paddingVertical: 0,
  },
  tabBarLabel: {
    fontSize: 11,
    fontWeight: "700",
    marginTop: 0,
    letterSpacing: 0.3,
  },
  iconContainer: {
    alignItems: "center",
    justifyContent: "center",
    width: 38,
    height: 26,
    borderRadius: 13,
  },
  iconContainerActive: {
    backgroundColor: "rgba(139, 92, 246, 0.15)",
  },
});
