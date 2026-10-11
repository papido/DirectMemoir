// Zustand Room Store: Turn Sequencing, Realtime Subscriptions & AI Generation Pipeline with Visual Continuity
import { create } from "zustand";
import { Alert } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  supabase,
  invokeOrchestrateMedia,
  uploadReferenceImage,
  deleteCrewRoomWithMedia,
} from "../services/supabase";
import { extractLastFrameFromVideo } from "../services/videoFrame";
import { createMicroSceneStory, recordMicroSceneInput } from "../services/microSceneStory";
import { movieSceneCount } from "../utils/movieScenes";
import { MAX_CREW_MEMBERS } from "../constants/limits";
import { useAuthStore, generateUUID } from "./authStore";
import {
  StoryRoom,
  StoryTurn,
  RoomMember,
  DurationMode,
} from "../types";

const getUserRoomsStorageKey = (userId: string) =>
  `@cinerelay_user_rooms_${userId}`;

interface RoomState {
  activeRoom: StoryRoom | null;
  turns: StoryTurn[];
  members: RoomMember[];
  userRooms: StoryRoom[];
  completedFilms: StoryRoom[];

  isLoading: boolean;
  isGenerating: boolean;
  generatingSceneIndex: number | null;
  generatingMovieId: string | null;
  generationStage: number; // 0: idle, 1: screenplay/lyrics, 2: music, 3: video, 4: mastering
  generationProgress: string;
  extractedFrames: string[];
  error: string | null;

  fetchUserRooms: () => Promise<void>;
  createRoom: (
    title: string,
    genre: string,
    bpm: number,
    musicalKey: string,
    referenceImages?: string[],
    characterADesc?: string,
    characterBDesc?: string,
    plotSummary?: string,
  ) => Promise<StoryRoom | null>;
  joinRoomById: (roomId: string) => Promise<boolean>;
  loadRoomDetails: (roomId: string) => Promise<void>;
  subscribeToRoom: (roomId: string) => void;
  unsubscribeFromRoom: () => void;
  submitTurn: (
    sceneText: string,
    shotData?: Partial<StoryTurn>,
    targetRoom?: StoryRoom,
  ) => Promise<boolean>;
  startMediaGeneration: (
    roomId?: string,
    blockIndex?: number,
    isFinal?: boolean,
    turnIndex?: number,
    roomData?: StoryRoom,
    turnsData?: StoryTurn[],
  ) => Promise<void>;
  updateRoom: (roomId: string, updates: Partial<StoryRoom>) => Promise<void>;
  deleteRoom: (roomId: string) => Promise<boolean>;
  leaveRoom: (roomId: string) => Promise<boolean>;
  resetActiveRoom: () => void;
  claimScene: (
    roomId: string,
    sceneIndex: number,
    username?: string,
    movieId?: string,
  ) => Promise<{
    success: boolean;
    error?: string;
    claimed_by?: string;
    assigned_to?: string;
    expires_at?: string | null;
    scene_claims?: StoryRoom["scene_claims"];
  }>;
  releaseSceneClaim: (
    roomId: string,
    movieId?: string,
    sceneIndex?: number,
  ) => Promise<boolean>;
}

export const useRoomStore = create<RoomState>((set, get) => {
  let activeChannel: any = null;
  const authOwnerId = (authState: ReturnType<typeof useAuthStore.getState>) =>
    authState.session?.user?.id ?? authState.user?.id ?? null;
  let roomsOwnerId = authOwnerId(useAuthStore.getState());
  let roomFetchVersion = 0;
  let roomsCacheHydratedForUserId: string | null = null;

  const resetRoomStateForOwner = (ownerId: string | null) => {
    roomsOwnerId = ownerId;
    roomFetchVersion += 1;
    roomsCacheHydratedForUserId = null;
    if (activeChannel) {
      void supabase.removeChannel(activeChannel);
      activeChannel = null;
    }
    set({
      activeRoom: null,
      turns: [],
      members: [],
      userRooms: [],
      completedFilms: [],
      isLoading: false,
      isGenerating: false,
      generatingSceneIndex: null,
      generatingMovieId: null,
      generationStage: 0,
      generationProgress: "",
      extractedFrames: [],
      error: null,
    });
  };

  useAuthStore.subscribe((authState, previousAuthState) => {
    const nextUserId = authOwnerId(authState);
    const previousUserId = authOwnerId(previousAuthState);
    if (nextUserId === previousUserId) return;

    resetRoomStateForOwner(nextUserId);
  });

  return {
    activeRoom: null,
    turns: [],
    members: [],
    userRooms: [],
    completedFilms: [],
    isLoading: false,
    isGenerating: false,
    generatingSceneIndex: null,
    generatingMovieId: null,
    generationStage: 0,
    generationProgress: "",
    extractedFrames: [],
    error: null,

    fetchUserRooms: async () => {
      const authState = useAuthStore.getState();
      const user = authState.user;
      const sessionUserId = authState.session?.user?.id;
      if (!user || (sessionUserId && sessionUserId !== user.id)) {
        if (!user && !sessionUserId && roomsOwnerId !== null) {
          resetRoomStateForOwner(null);
        }
        return;
      }

      if (roomsOwnerId !== user.id) {
        resetRoomStateForOwner(user.id);
      }

      const fetchVersion = ++roomFetchVersion;
      const isCurrentFetch = () =>
        roomFetchVersion === fetchVersion &&
        roomsOwnerId === user.id &&
        useAuthStore.getState().user?.id === user.id &&
        (!useAuthStore.getState().session?.user?.id ||
          useAuthStore.getState().session?.user?.id === user.id);

      const storageKey = getUserRoomsStorageKey(user.id);

      // Step 1: Immediately restore from AsyncStorage so rooms show instantly without waiting for network or on offline/restart
      let cachedRooms: StoryRoom[] = [];
      try {
        const stored = await AsyncStorage.getItem(storageKey);
        if (!isCurrentFetch()) return;
        if (stored) {
          cachedRooms = JSON.parse(stored);
          if (
            roomsCacheHydratedForUserId !== user.id &&
            Array.isArray(cachedRooms) &&
            cachedRooms.length > 0
          ) {
            const active = cachedRooms.filter((r) => r.status !== "completed");
            const completed = cachedRooms.filter(
              (r) => r.status === "completed",
            );
            set({ userRooms: active, completedFilms: completed });
          }
        }
        if (isCurrentFetch()) roomsCacheHydratedForUserId = user.id;
      } catch (cacheErr) {
        console.warn("Failed to read cached user rooms:", cacheErr);
      }

      try {
        if (!isCurrentFetch()) return;
        set({ isLoading: true });

        // Query rooms created by the user or where the user is a member
        let remoteRooms: StoryRoom[] = [];
        let remoteLoadSucceeded = false;
        const isUuidUser =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            user.id,
        );
        if (isUuidUser) {
          const { data: memberRoomData, error: memberRoomError } = await supabase
            .from("room_members")
            .select("room_id")
            .eq("user_id", user.id);

          if (memberRoomError) {
            console.warn(
              "fetchUserRooms membership query notice:",
              memberRoomError.message,
            );
          } else if (isCurrentFetch()) {
            const memberRoomIds = (memberRoomData || []).map(
              (m: any) => m.room_id,
            );

            // Fetch rooms owned by this user or joined through room_members.
            let query = supabase
              .from("story_rooms")
              .select("*")
              .order("created_at", { ascending: false });

            if (memberRoomIds.length > 0) {
              query = query.or(
                `created_by.eq.${user.id},id.in.(${memberRoomIds.join(",")})`,
              );
            } else {
              query = query.eq("created_by", user.id);
            }

            const { data, error } = await query;
            if (data && !error && isCurrentFetch()) {
              remoteRooms = data;
              remoteLoadSucceeded = true;
            } else if (error) {
              console.warn("fetchUserRooms remote query notice:", error.message);
            }
          }
        }

        if (!isCurrentFetch()) return;

        // Auto-sync any legacy locally created rooms that have IDs starting with 'room_'
        for (const localR of cachedRooms) {
          if (localR.id && localR.id.startsWith("room_")) {
            try {
              const { data: syncData } = await supabase.rpc("create_room_v2", {
                p_title: localR.title || "Untitled Crew Room",
                p_genre: localR.genre || "Cinematic",
                p_bpm: localR.bpm || 120,
                p_musical_key: localR.musical_key || "D Minor",
                p_user_id: user.id,
                p_project_type: localR.project_type || "micro_scene",
                p_duration_mode: localR.duration_mode || "30s",
                p_reference_images: localR.reference_images || [],
                p_character_a_desc: localR.character_a_desc || null,
                p_character_b_desc: localR.character_b_desc || null,
                p_username: user.username,
                p_avatar_url: user.avatar_url,
                p_legacy_code: localR.id,
              });
              if (syncData?.success && syncData?.room) {
                const syncedRoom = syncData.room as StoryRoom;
                const idx = cachedRooms.findIndex((r) => r.id === localR.id);
                if (idx >= 0) {
                  cachedRooms[idx] = syncedRoom;
                }
                remoteRooms.push(syncedRoom);
              }
            } catch (syncErr) {
              console.warn("Auto-sync legacy room notice:", syncErr);
            }
          }
        }

        if (remoteLoadSucceeded) {
          const remoteIds = new Set(remoteRooms.map((room) => room.id));
          const active = get().activeRoom;
          if (active && !active.id.startsWith("room_") && !remoteIds.has(active.id)) {
            set({ activeRoom: null, turns: [], members: [], extractedFrames: [] });
          }
          await Promise.all(cachedRooms
            .filter((room) => !room.id.startsWith("room_") && !remoteIds.has(room.id))
            .map(async (room) => {
              try {
                await AsyncStorage.removeItem(`@cinerelay_short_movies_${room.id}`);
              } catch (cacheErr) {
                console.warn("Failed to clear deleted room's short movies cache:", cacheErr);
              }
            }));
        }

        // Once the server has answered, UUID rooms absent there were deleted or
        // the user left them. Keep only local drafts that still need syncing.
        const combinedMap = new Map<string, StoryRoom>();
        // Add remote rooms first
        remoteRooms.forEach((r) => combinedMap.set(r.id, r));
        // Add local cached rooms if not already updated
        cachedRooms.forEach((r) => {
          if (!combinedMap.has(r.id) &&
            (!remoteLoadSucceeded || r.id.startsWith("room_"))) {
            combinedMap.set(r.id, r);
          }
        });

        const mergedRooms = Array.from(combinedMap.values()).sort((a, b) => {
          const dateA = new Date(a.created_at || 0).getTime();
          const dateB = new Date(b.created_at || 0).getTime();
          return dateB - dateA;
        });

        if (!isCurrentFetch()) return;
        if (mergedRooms.length > 0) {
          const completed = mergedRooms.filter((r) => r.status === "completed");
          const active = mergedRooms.filter((r) => r.status !== "completed");
          set((state) => {
            const activeRoomMissing = remoteLoadSucceeded &&
              state.activeRoom && !combinedMap.has(state.activeRoom.id);
            return {
              userRooms: active,
              completedFilms: completed,
              activeRoom: activeRoomMissing ? null : state.activeRoom,
              turns: activeRoomMissing ? [] : state.turns,
              members: activeRoomMissing ? [] : state.members,
            };
          });

          // Persist merged rooms back to AsyncStorage
          await AsyncStorage.setItem(storageKey, JSON.stringify(mergedRooms));
        } else if (remoteLoadSucceeded) {
          set({ userRooms: [], completedFilms: [], activeRoom: null, turns: [], members: [] });
          if (remoteLoadSucceeded) {
            await AsyncStorage.setItem(storageKey, "[]");
          }
        }
      } catch (err) {
        console.warn("fetchUserRooms error:", err);
      } finally {
        if (isCurrentFetch()) set({ isLoading: false });
      }
    },

    createRoom: async (
      title,
      genre,
      bpm,
      musicalKey,
      referenceImages = [],
      characterADesc,
      characterBDesc,
      plotSummary,
    ) => {
      const user = useAuthStore.getState().user;
      if (!user) return null;

      try {
        set({ isLoading: true, error: null });

        const tempRoomId = generateUUID();
        const uploadedImageUrls: string[] = [];

        // Upload reference images to Supabase Storage if any provided
        for (let i = 0; i < referenceImages.length; i++) {
          const publicUrl = await uploadReferenceImage(
            tempRoomId,
            referenceImages[i],
            i,
          );
          uploadedImageUrls.push(publicUrl);
        }

        const durationMode: DurationMode = "30s";

        let createdRoom: StoryRoom | null = null;

        // Step 1: Call create_room_v2 RPC (creates profile if needed, bypasses RLS, adds to room_members)
        try {
          const { data: rpcData, error: rpcError } = await supabase.rpc(
            "create_room_v2",
            {
              p_title: title,
              p_genre: genre,
              p_bpm: bpm,
              p_musical_key: musicalKey,
              p_user_id: user.id,
              p_project_type: "friend_scene",
              p_duration_mode: durationMode,
              p_reference_images: uploadedImageUrls,
              p_character_a_desc: characterADesc?.trim() || null,
              p_character_b_desc: characterBDesc?.trim() || null,
              p_username: user.username,
              p_avatar_url: user.avatar_url,
            },
          );

          if (!rpcError && rpcData?.success && rpcData?.room) {
            createdRoom = rpcData.room as StoryRoom;
          } else if (rpcError) {
            if (/restricted by moderation|suspended by moderation/i.test(rpcError.message)) {
              set({ error: rpcError.message });
              Alert.alert("Crew unavailable", rpcError.message);
              return null;
            }
            console.warn("create_room_v2 RPC notice:", rpcError);
          }
        } catch (rpcEx) {
          console.warn("create_room_v2 exception:", rpcEx);
        }

        // Step 2: Fallback direct table insert if RPC not available
        if (!createdRoom) {
          const newRoomData = {
            id: tempRoomId,
            title,
            story_seed: [title, plotSummary?.trim()].filter(Boolean).join("\n"),
            genre,
            bpm,
            musical_key: musicalKey,
            created_by: user.id,
            current_turn_user_id: user.id,
            turn_order: [user.id],
            status: "lobby" as const,
            reference_images: uploadedImageUrls,
            character_a_url: uploadedImageUrls[0] || null,
            character_b_url: uploadedImageUrls[1] || null,
            character_a_desc: characterADesc?.trim() || null,
            character_b_desc: characterBDesc?.trim() || null,
            project_type: "friend_scene" as const,
            duration_mode: durationMode,
          };

          const { data: directData, error: directErr } = await supabase
            .from("story_rooms")
            .insert(newRoomData)
            .select()
            .single();

          if (directData && !directErr) {
            createdRoom = directData as StoryRoom;
            await supabase.from("room_members").insert({
              room_id: createdRoom.id,
              user_id: user.id,
            });
          } else {
            if (directErr && /restricted by moderation|suspended by moderation|row-level security|permission denied/i.test(directErr.message)) {
              set({ error: "Your account cannot create a crew right now." });
              Alert.alert("Crew unavailable", "Your account cannot create a crew right now.");
              return null;
            }
            console.warn(
              "Direct room insert notice (using local offline room):",
              directErr,
            );
            createdRoom = {
              ...newRoomData,
              final_song_url: null,
              final_video_url: null,
              created_at: new Date().toISOString(),
            };
          }
        }

        const storySeed = [title, plotSummary?.trim()].filter(Boolean).join("\n");
        if (!createdRoom.id.startsWith("room_") && createdRoom.story_seed !== storySeed) {
          const { error: seedError } = await supabase.from("story_rooms")
            .update({ story_seed: storySeed }).eq("id", createdRoom.id);
          if (seedError) console.warn("Could not sync story seed:", seedError);
        }
        createdRoom = { ...createdRoom, story_seed: storySeed };

        set((state) => ({
          activeRoom: createdRoom,
          userRooms: [
            createdRoom,
            ...state.userRooms.filter((r) => r.id !== createdRoom.id),
          ],
          turns: [],
          extractedFrames: [],
          members: [
            {
              room_id: createdRoom.id,
              user_id: user.id,
              joined_at: new Date().toISOString(),
              profile: user,
            },
          ],
        }));

        // Persist immediately to AsyncStorage so rooms survive app restarts/Expo Go reloads
        try {
          const currentRooms = get().userRooms;
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(storageKey, JSON.stringify(currentRooms));
        } catch (saveErr) {
          console.warn(
            "Failed to persist created room to local storage:",
            saveErr,
          );
        }

        get().subscribeToRoom(createdRoom.id);
        return createdRoom;
      } catch (err: any) {
        set({ error: err.message || "Failed to create room" });
        return null;
      } finally {
        set({ isLoading: false });
      }
    },

    joinRoomById: async (roomIdOrCode: string) => {
      const user = useAuthStore.getState().user;
      if (!user) return false;

      const cleanCode = roomIdOrCode.trim();
      if (!cleanCode) return false;

      try {
        set({ isLoading: true, error: null });

        let targetRoom: StoryRoom | null = null;
        let joinedViaRpc = false;

        // Step 1: Attempt to call join_room_v2 RPC (handles prefix code, full UUID, profiles, and room_members)
        try {
          const { data, error } = await supabase.rpc("join_room_v2", {
            p_code: cleanCode,
            p_user_id: user.id,
            p_username: user.username,
            p_avatar_url: user.avatar_url,
          });

          if (/restricted by moderation|suspended by moderation/i.test(error?.message || "")) {
            set({ error: error!.message });
            return false;
          }

          if (data?.error === "user_blocked" || /user_blocked|blocked relationship/i.test(error?.message || "")) {
            const message = "You can't join this room because of a block between members.";
            set({ isLoading: false, error: message });
            return false;
          }

          if (data?.error === "crew_limit_reached" || /crew_limit_reached|maximum limit of \d+/i.test(error?.message || "")) {
            set({
              isLoading: false,
              error: data?.message || `Room is full (Max ${MAX_CREW_MEMBERS} members)`,
            });
            return false;
          }

          if (!error && data?.success && data?.room) {
            targetRoom = data.room as StoryRoom;
            // join_room_v2 already writes room_members and updates turn_order.
            // Repeating that write below uses a client upsert (INSERT ... UPDATE)
            // and can fail when the RPC-created membership conflicts with the row.
            joinedViaRpc = true;
          }
        } catch (rpcErr) {
          console.warn("join_room_v2 RPC call notice:", rpcErr);
        }

        // Step 2: Fallback direct lookup if RPC is unavailable
        if (!targetRoom) {
          const isFullUuid =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
              cleanCode,
            );
          let roomQuery = supabase.from("story_rooms").select("*");
          if (isFullUuid) {
            roomQuery = roomQuery.eq("id", cleanCode);
          } else {
            roomQuery = roomQuery
              .or(
                `id.ilike.${cleanCode.toLowerCase()}%,legacy_code.ilike.${cleanCode.toLowerCase()}%`,
              )
              .order("created_at", { ascending: false })
              .limit(1);
          }

          const { data: rooms, error: roomErr } = await roomQuery;
          if (!roomErr && rooms && rooms.length > 0) {
            targetRoom = rooms[0] as StoryRoom;
          }
        }

        // Step 2b: Try stripping 'room_' prefix if code was entered as room_84d
        if (!targetRoom && cleanCode.toLowerCase().startsWith("room_")) {
          const stripped = cleanCode.substring(5).trim();
          if (stripped) {
            const { data: strippedRooms } = await supabase
              .from("story_rooms")
              .select("*")
              .ilike("id", `${stripped.toLowerCase()}%`)
              .order("created_at", { ascending: false })
              .limit(1);
            if (strippedRooms && strippedRooms.length > 0) {
              targetRoom = strippedRooms[0] as StoryRoom;
            }
          }
        }

        // Step 3: Fallback to local userRooms
        if (!targetRoom) {
          const localFound = get().userRooms.find(
            (r) =>
              r.id.toLowerCase() === cleanCode.toLowerCase() ||
              r.id.toLowerCase().startsWith(cleanCode.toLowerCase()),
          );
          if (localFound) {
            targetRoom = localFound;
          }
        }

        if (!targetRoom) {
          console.warn("joinRoomById: Room not found for code:", cleanCode);
          set({ error: "ROOM_NOT_FOUND" });
          return false;
        }

        // Step 4: Ensure user profile and membership record exist in DB
        if (!joinedViaRpc) try {
          // Auth creates the profile; clients cannot insert balances.

          const { data: existingMember } = await supabase
            .from("room_members")
            .select("user_id")
            .eq("room_id", targetRoom.id)
            .eq("user_id", user.id)
            .maybeSingle();

          if (!existingMember) {
            // Enforce the crew limit before attempting the membership write.
            const { count: memberCount } = await supabase
              .from("room_members")
              .select("user_id", { count: "exact", head: true })
              .eq("room_id", targetRoom.id);

            if ((memberCount || 0) >= MAX_CREW_MEMBERS) {
              set({
                isLoading: false,
                error:
                  `This room has reached the maximum limit of ${MAX_CREW_MEMBERS} crew members.`,
              });
              return false;
            }
          }

          const { error: membershipError } = await supabase.from("room_members").upsert({
            room_id: targetRoom.id,
            user_id: user.id,
          });
          if (membershipError) throw membershipError;

          if (
            targetRoom.status === "lobby" &&
            !targetRoom.turn_order?.includes(user.id)
          ) {
            const nextTurnOrder = [...(targetRoom.turn_order || []), user.id];
            await supabase
              .from("story_rooms")
              .update({ turn_order: nextTurnOrder })
              .eq("id", targetRoom.id);
            targetRoom.turn_order = nextTurnOrder;
          }
        } catch (dbErr) {
          const dbMessage = dbErr && typeof dbErr === "object" && "message" in dbErr
            ? String(dbErr.message) : String(dbErr);
          if (/restricted by moderation|suspended by moderation|row-level security|permission denied/i.test(dbMessage)) {
            set({ error: "This crew is unavailable to your account." });
            return false;
          }
          if (/user_blocked|blocked relationship/i.test(dbMessage)) {
            const message = "You can't join this room because of a block between members.";
            set({ isLoading: false, error: message });
            return false;
          }
          if (/crew_limit_reached|maximum limit of \d+/i.test(dbMessage)) {
            const message = `This room has reached the maximum limit of ${MAX_CREW_MEMBERS} crew members.`;
            set({ isLoading: false, error: message });
            return false;
          }
          console.warn(
            "Direct membership insert warning (using local fallback):",
            dbErr,
          );
        }

        // Step 5: Add the joined room to activeRoom AND userRooms immediately
        const roomToSave = targetRoom;
        set((state) => {
          const exists = state.userRooms.some((r) => r.id === roomToSave.id);
          const updatedRooms = exists
            ? state.userRooms.map((r) =>
                r.id === roomToSave.id ? { ...r, ...roomToSave } : r,
              )
            : [roomToSave, ...state.userRooms];
          return {
            activeRoom: roomToSave,
            userRooms: updatedRooms,
          };
        });

        // Persist immediately to AsyncStorage so the joined crew room shows in CREW ROOMS
        try {
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(
            storageKey,
            JSON.stringify(get().userRooms),
          );
        } catch (saveErr) {
          console.warn(
            "Failed to persist joined room to local storage:",
            saveErr,
          );
        }

        // Step 6: Load full room details and subscribe to realtime updates
        await get().loadRoomDetails(roomToSave.id);
        get().subscribeToRoom(roomToSave.id);

        // Step 7: Broadcast member_joined so the host admin and other crew members see the update live!
        try {
          const channel = supabase.channel(`room_${roomToSave.id}`);
          channel.subscribe(async (status) => {
            if (status === "SUBSCRIBED") {
              await channel.send({
                type: "broadcast",
                event: "member_joined",
                payload: {
                  member: {
                    room_id: roomToSave.id,
                    user_id: user.id,
                    joined_at: new Date().toISOString(),
                    profile: user,
                  },
                },
              });
            }
          });
        } catch (bcErr) {
          console.warn("Broadcast member_joined notice:", bcErr);
        }

        // Step 8: Sync user rooms from remote in background
        get().fetchUserRooms();

        return true;
      } catch (err: any) {
        console.warn("joinRoomById error:", err);
        set({ error: err?.message || "Unable to join this crew right now." });
        return false;
      } finally {
        set({ isLoading: false });
      }
    },

    loadRoomDetails: async (roomId: string) => {
      const authStateAtStart = useAuthStore.getState();
      const currentUser = authStateAtStart.user;
      const ownerIdAtStart = authOwnerId(authStateAtStart);
      const isCurrentUserContext = () => {
        const authState = useAuthStore.getState();
        return (
          authOwnerId(authState) === ownerIdAtStart &&
          (authState.user?.id ?? null) === (currentUser?.id ?? null)
        );
      };
      try {
        if (!get().activeRoom) {
          set({ isLoading: true });
        }

        const { data: room, error: roomError } = await supabase
          .from("story_rooms")
          .select("*")
          .eq("id", roomId)
          .maybeSingle();
        if (!isCurrentUserContext()) return;

        // A successful empty response is authoritative: deleted, restricted,
        // or no longer a member. Do not revive the room from local cache.
        if (!room && !roomError) {
          set((state) => ({
            userRooms: state.userRooms.filter((item) => item.id !== roomId),
            completedFilms: state.completedFilms.filter(
              (item) => item.id !== roomId,
            ),
            ...(state.activeRoom?.id === roomId ? { activeRoom: null, turns: [], members: [], extractedFrames: [] } : {}),
          }));
          await AsyncStorage.removeItem(`@cinerelay_short_movies_${roomId}`);
          if (currentUser) {
            const { userRooms, completedFilms } = get();
            await AsyncStorage.setItem(
              getUserRoomsStorageKey(currentUser.id),
              JSON.stringify([...userRooms, ...completedFilms]),
            );
          }
          return;
        }

        const { data: turns } = await supabase
          .from("story_turns")
          .select("*, author_profile:profiles(*)")
          .eq("room_id", roomId)
          .order("turn_index", { ascending: true });

        const { data: members } = await supabase
          .from("room_members")
          .select("*, profile:profiles(*)")
          .eq("room_id", roomId);
        if (!isCurrentUserContext()) return;

        if (room) {
          const currentActiveRoom = get().activeRoom;
          const isViewingIndependentMovie = Boolean(
            currentActiveRoom?.id === roomId &&
            currentActiveRoom?.movie_id &&
            currentActiveRoom.movie_id !== roomId,
          );

          // Build members list, ensuring current user is present if they belong to this room
          let memberList = members || [];
          if (
            currentUser &&
            !memberList.some((m) => m.user_id === currentUser.id)
          ) {
            if (
              room.created_by === currentUser.id ||
              (room.turn_order && room.turn_order.includes(currentUser.id))
            ) {
              memberList = [
                ...memberList,
                {
                  room_id: room.id,
                  user_id: currentUser.id,
                  joined_at: new Date().toISOString(),
                  profile: currentUser,
                },
              ];
            }
          }

          if (isViewingIndependentMovie) {
            set({
              activeRoom: { ...room, movie_id: currentActiveRoom?.movie_id },
              members: memberList,
            });
            return;
          }

          const roomBlocks = Array.isArray(room.block_video_urls)
            ? room.block_video_urls
            : [];
          const currentStoreTurns = get().turns;
          const mergedTurns = (turns || []).map((dbTurn) => {
            const memTurn = currentStoreTurns.find(
              (mt) =>
                mt.id === dbTurn.id ||
                (dbTurn.turn_index && mt.turn_index === dbTurn.turn_index),
            );
            const blockClip = roomBlocks[dbTurn.turn_index - 1] || null;
            return {
              ...dbTurn,
              clip_video_url:
                memTurn?.clip_video_url ||
                dbTurn.clip_video_url ||
                blockClip ||
                null,
              last_frame_url:
                memTurn?.last_frame_url || dbTurn.last_frame_url || null,
            };
          });

          for (const memTurn of currentStoreTurns) {
            if (
              memTurn?.turn_index &&
              !mergedTurns.find((mt) => mt.turn_index === memTurn.turn_index)
            ) {
              mergedTurns.push(memTurn);
            }
          }
          mergedTurns.sort((a, b) => (a.turn_index || 0) - (b.turn_index || 0));

          const frames = mergedTurns
            .map((t) => t.last_frame_url)
            .filter(Boolean) as string[];

          set((state) => {
            // Guard: If the room was deleted or left while loadRoomDetails was in flight, do not resurrect it
            const wasRemovedLocally =
              !state.userRooms.some((r) => r.id === room.id) &&
              !state.completedFilms.some((r) => r.id === room.id) &&
              state.activeRoom?.id !== room.id;
            if (wasRemovedLocally) {
              return state;
            }

            const existsInUserRooms = state.userRooms.some(
              (r) => r.id === room.id,
            );
            const existsInCompletedFilms = state.completedFilms.some(
              (r) => r.id === room.id,
            );
            const userBelongsToRoom =
              currentUser &&
              (room.created_by === currentUser.id ||
                memberList.some((m) => m.user_id === currentUser.id) ||
                (room.turn_order && room.turn_order.includes(currentUser.id)));
            const nextUserRooms = existsInUserRooms
              ? state.userRooms.map((r) =>
                  r.id === room.id ? { ...r, ...room } : r,
                )
              : userBelongsToRoom && room.status !== "completed"
                ? [room, ...state.userRooms]
                : state.userRooms;
            const nextCompletedFilms = existsInCompletedFilms
              ? state.completedFilms.map((r) =>
                  r.id === room.id ? { ...r, ...room } : r,
                )
              : userBelongsToRoom && room.status === "completed"
                ? [room, ...state.completedFilms]
                : state.completedFilms;

            return {
              activeRoom: {
                ...room,
                movie_id: isViewingIndependentMovie
                  ? currentActiveRoom?.movie_id
                  : room.movie_id,
              },
              userRooms: nextUserRooms,
              completedFilms: nextCompletedFilms,
              turns: mergedTurns,
              members: memberList,
              extractedFrames: frames,
            };
          });

          if (currentUser) {
            try {
              const storageKey = getUserRoomsStorageKey(currentUser.id);
              const { userRooms, completedFilms } = get();
              await AsyncStorage.setItem(
                storageKey,
                JSON.stringify([...userRooms, ...completedFilms]),
              );
            } catch (saveErr) {
              console.warn(
                "Failed to cache userRooms in loadRoomDetails:",
                saveErr,
              );
            }
          }
        } else {
          // Check if the room exists in local userRooms (e.g. for guest rooms or before sync)
          const localRoom =
            get().userRooms.find((r) => r.id === roomId) ||
            get().completedFilms.find((r) => r.id === roomId);
          if (localRoom) {
            set({
              activeRoom: localRoom,
              turns: [],
              members: currentUser
                ? [
                    {
                      room_id: localRoom.id,
                      user_id: currentUser.id,
                      joined_at:
                        localRoom.created_at || new Date().toISOString(),
                      profile: currentUser,
                    },
                  ]
                : [],
              extractedFrames: [],
            });
          } else if (get().activeRoom?.id === roomId) {
            // If room doesn't exist remotely and not in userRooms, clear activeRoom
            set({
              activeRoom: null,
              turns: [],
              members: [],
              extractedFrames: [],
            });
          }
        }
      } catch (err) {
        if (!isCurrentUserContext()) return;
        console.warn("loadRoomDetails error:", err);
        const localRoom = get().userRooms.find((r) => r.id === roomId);
        if (localRoom) {
          set({ activeRoom: localRoom });
        }
      } finally {
        if (isCurrentUserContext() && get().isLoading) {
          set({ isLoading: false });
        }
      }
    },

    subscribeToRoom: (roomId: string) => {
      const subscribedUserId = authOwnerId(useAuthStore.getState());
      const isCurrentSubscription = () =>
        roomsOwnerId === subscribedUserId &&
        authOwnerId(useAuthStore.getState()) === subscribedUserId;
      if (activeChannel) {
        supabase.removeChannel(activeChannel);
      }

      activeChannel = supabase
        .channel(`room_${roomId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "story_rooms",
            filter: `id=eq.${roomId}`,
          },
          (payload) => {
            if (!isCurrentSubscription()) return;
            const updated = payload.new as StoryRoom;
            set((state) => ({
              activeRoom:
                state.activeRoom?.id === roomId
                  ? {
                      ...state.activeRoom,
                      ...updated,
                      target_scene_index: state.activeRoom.target_scene_index,
                      movie_id: state.activeRoom.movie_id,
                    }
                  : state.activeRoom,
              userRooms: state.userRooms.map((r) =>
                r.id === roomId
                  ? {
                      ...r,
                      ...updated,
                      target_scene_index: r.target_scene_index,
                      movie_id: r.movie_id,
                    }
                  : r,
              ),
            }));

          },
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "room_members",
            filter: `room_id=eq.${roomId}`,
          },
          async () => {
            try {
              const { data: updatedMembers } = await supabase
                .from("room_members")
                .select("*, profile:profiles(*)")
                .eq("room_id", roomId);
              if (
                isCurrentSubscription() &&
                updatedMembers &&
                updatedMembers.length > 0
              ) {
                set({ members: updatedMembers });
              }
            } catch (e) {
              console.warn("Realtime room_members reload error:", e);
            }
          },
        )
        .on("broadcast", { event: "member_joined" }, (payload) => {
          if (!isCurrentSubscription()) return;
          const newMember = payload?.payload?.member;
          if (newMember) {
            set((state) => {
              const exists = state.members.some(
                (m) => m.user_id === newMember.user_id,
              );
              if (exists) return state;

              return { members: [...state.members, newMember] };
            });
          }
        })
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "story_turns",
            filter: `room_id=eq.${roomId}`,
          },
          (payload) => {
            if (!isCurrentSubscription()) return;
            if (payload.eventType === "DELETE") {
              const oldId = (payload.old as any)?.id;
              set((state) => ({
                turns: state.turns.filter((t) => t.id !== oldId),
              }));
            } else {
              const updatedTurn = payload.new as StoryTurn;
              set((state) => {
                // If currently viewing an independent movie, do not overwrite with room-level turn events
                if (
                  state.activeRoom?.movie_id &&
                  state.activeRoom.movie_id !== roomId
                ) {
                  return state;
                }

                const existingIdx = state.turns.findIndex(
                  (t) =>
                    t.id === updatedTurn.id ||
                    (updatedTurn.turn_index &&
                      t.turn_index === updatedTurn.turn_index),
                );
                let newTurns: StoryTurn[];
                if (existingIdx >= 0) {
                  const existing = state.turns[existingIdx];
                  newTurns = [...state.turns];
                  newTurns[existingIdx] = {
                    ...existing,
                    ...updatedTurn,
                    clip_video_url:
                      updatedTurn.clip_video_url ||
                      existing.clip_video_url ||
                      null,
                    shot_1_video_url:
                      updatedTurn.shot_1_video_url ||
                      existing.shot_1_video_url ||
                      null,
                    shot_2_video_url:
                      updatedTurn.shot_2_video_url ||
                      existing.shot_2_video_url ||
                      null,
                    last_frame_url:
                      updatedTurn.last_frame_url ||
                      existing.last_frame_url ||
                      null,
                    author_profile:
                      updatedTurn.author_profile || existing.author_profile,
                  };
                } else {
                  newTurns = [...state.turns, updatedTurn];
                }
                newTurns.sort(
                  (a, b) => (a.turn_index || 0) - (b.turn_index || 0),
                );
                return { turns: newTurns };
              });
            }
          },
        )
        .subscribe();
    },

    unsubscribeFromRoom: () => {
      if (activeChannel) {
        supabase.removeChannel(activeChannel);
        activeChannel = null;
      }
    },

    submitTurn: async (
      sceneText: string,
      shotData?: Partial<StoryTurn>,
      targetRoom?: StoryRoom,
    ) => {
      const activeRoom = targetRoom || get().activeRoom;
      const { turns } = get();
      const user = useAuthStore.getState().user;
      if (!activeRoom || !user) return false;

      try {
        set({ isLoading: true, error: null });

        const maxTurns = movieSceneCount(activeRoom.project_type, activeRoom.scene_count);
        let updatedMovieStory = targetRoom?.story || activeRoom.story || null;

        const isPrimaryRoomMovie =
          !activeRoom.movie_id || activeRoom.movie_id === activeRoom.id;

        const explicitSceneIndex = targetRoom?.target_scene_index;
        const turnIndex =
          explicitSceneIndex && explicitSceneIndex >= 1
            ? explicitSceneIndex
            : turns.length + 1;
        if (activeRoom.project_type !== "friends_highlights" && !activeRoom.id.startsWith("room_")) {
          const movieId = targetRoom?.movie_id || activeRoom.movie_id || activeRoom.id;
          if (!updatedMovieStory) {
            updatedMovieStory = await createMicroSceneStory(activeRoom.id, movieId, targetRoom?.current_scene_title || activeRoom.title, activeRoom.project_type === "friend_scene" ? "friend_scene" : "micro_scene");
          }
          const storyResult = await recordMicroSceneInput(activeRoom.id, movieId, turnIndex, sceneText);
          updatedMovieStory = storyResult.story;
        }
        // Try advancing turn in Supabase if room exists and this is the primary room movie
        if (isPrimaryRoomMovie && activeRoom.project_type !== "friend_scene") {
          try {
            await supabase.rpc("advance_room_turn", {
              p_room_id: activeRoom.id,
              p_scene_text: sceneText,
              p_shot_1_subject: shotData?.shot_1_subject || null,
              p_shot_1_camera: shotData?.shot_1_camera || null,
              p_shot_1_action: shotData?.shot_1_action || null,
              p_shot_1_dialogue: shotData?.shot_1_dialogue || null,
              p_shot_1_sound: shotData?.shot_1_sound || null,
              p_shot_1_audio_url: shotData?.shot_1_audio_url || null,
              p_shot_2_subject: shotData?.shot_2_subject || null,
              p_shot_2_camera: shotData?.shot_2_camera || null,
              p_shot_2_action: shotData?.shot_2_action || null,
              p_shot_2_dialogue: shotData?.shot_2_dialogue || null,
              p_shot_2_sound: shotData?.shot_2_sound || null,
              p_shot_2_audio_url: shotData?.shot_2_audio_url || null,
            });
          } catch (rpcErr) {
            console.warn(
              "advance_room_turn RPC warning (continuing with local orchestration):",
              rpcErr,
            );
          }
        }

        const refImagesForTurn =
          targetRoom?.reference_images && targetRoom.reference_images.length > 0
            ? targetRoom.reference_images
            : targetRoom?.character_a_url
              ? [targetRoom.character_a_url]
              : [];
        const newTurn: StoryTurn = {
          id: "turn_" + Math.random().toString(36).substring(2, 9),
          room_id: activeRoom.id,
          user_id: user.id,
          turn_index: turnIndex,
          scene_text: sceneText,
          created_at: new Date().toISOString(),
          author_profile: user,
          reference_image_urls: refImagesForTurn,
          ...shotData,
          clip_video_url: null,
          shot_1_video_url: null,
          shot_2_video_url: null,
        };

        // Recover prior turns from storage or targetRoom if turns array is missing Scene 1
        const priorTurns = [...turns];
        if (turnIndex > 1 && !priorTurns.some((t) => t.turn_index === 1)) {
          try {
            const shortMovieKey = `@cinerelay_short_movies_${activeRoom.id}`;
            const stored = await AsyncStorage.getItem(shortMovieKey);
            if (stored) {
              const movies: any[] = JSON.parse(stored);
              const targetMovieId = activeRoom.movie_id || activeRoom.id;
              const movie = movies.find((m) => m.id === targetMovieId);
              if (movie && Array.isArray(movie.turns)) {
                for (const mt of movie.turns) {
                  if (
                    mt?.turn_index &&
                    !priorTurns.some((pt) => pt.turn_index === mt.turn_index)
                  ) {
                    priorTurns.push(mt);
                  }
                }
              }
            }
          } catch (_e) {}
        }

        // If turn with this turn_index already exists, replace it, otherwise append
        const existingTurnIdx = priorTurns.findIndex(
          (t) => t.turn_index === turnIndex,
        );
        let updatedTurns: StoryTurn[];
        if (existingTurnIdx >= 0) {
          updatedTurns = [...priorTurns];
          updatedTurns[existingTurnIdx] = newTurn;
        } else {
          updatedTurns = [...priorTurns, newTurn].sort(
            (a, b) => a.turn_index - b.turn_index,
          );
        }

        const isFinalCompletion = updatedTurns.length >= maxTurns;
        const currentTurnNumber = turnIndex;

        const nextStatus = isFinalCompletion && isPrimaryRoomMovie
          ? "generating_media"
          : "in_progress";

        const isFriendsHighlights =
          (targetRoom?.project_type || activeRoom?.project_type) ===
          "friends_highlights";
        const isFriendsScene2Plus =
          isFriendsHighlights && currentTurnNumber > 1;

        const rawBlocks = Array.isArray(activeRoom.block_video_urls)
          ? [...activeRoom.block_video_urls]
          : [];
        if (currentTurnNumber >= 1 && rawBlocks.length >= currentTurnNumber) {
          rawBlocks[currentTurnNumber - 1] = "";
        }

        const updatedRoom: StoryRoom = {
          ...activeRoom,
          story: updatedMovieStory,
          status: nextStatus,
          current_block_index: currentTurnNumber,
          target_scene_index: currentTurnNumber,
          movie_id:
            targetRoom?.movie_id || activeRoom.movie_id || activeRoom.id,
          block_video_urls: rawBlocks,
          current_turn_user_id: isFinalCompletion ? null : user.id,
          character_a_url:
            targetRoom?.character_a_url !== undefined
              ? targetRoom.character_a_url
              : isFriendsScene2Plus
                ? null
                : activeRoom.character_a_url || null,
          character_b_url:
            targetRoom?.character_b_url !== undefined
              ? targetRoom.character_b_url
              : isFriendsScene2Plus
                ? null
                : activeRoom.character_b_url || null,
          character_a_desc:
            targetRoom?.character_a_desc !== undefined
              ? targetRoom.character_a_desc
              : isFriendsScene2Plus
                ? ""
                : activeRoom.character_a_desc || "",
          character_b_desc:
            targetRoom?.character_b_desc !== undefined
              ? targetRoom.character_b_desc
              : isFriendsScene2Plus
                ? ""
                : activeRoom.character_b_desc || "",
          reference_images:
            targetRoom?.reference_images !== undefined
              ? targetRoom.reference_images
              : isFriendsScene2Plus
                ? []
                : activeRoom.reference_images || [],
        };

        set((state) => ({
          activeRoom: updatedRoom,
          userRooms: state.userRooms.map((r) =>
            r.id === activeRoom.id ? updatedRoom : r,
          ),
          turns: updatedTurns,
        }));

        // Sync character info and status to story_rooms in Supabase for cross-member/device consistency
        if (activeRoom.id && !activeRoom.id.startsWith("room_")) {
          try {
            const charUpdate: Record<string, any> = {
              status: nextStatus,
              current_block_index: currentTurnNumber,
            };
            if (updatedRoom.character_a_url !== undefined)
              charUpdate.character_a_url = updatedRoom.character_a_url;
            if (updatedRoom.character_b_url !== undefined)
              charUpdate.character_b_url = updatedRoom.character_b_url;
            if (updatedRoom.character_a_desc !== undefined)
              charUpdate.character_a_desc = updatedRoom.character_a_desc;
            if (updatedRoom.character_b_desc !== undefined)
              charUpdate.character_b_desc = updatedRoom.character_b_desc;
            if (updatedRoom.reference_images !== undefined)
              charUpdate.reference_images = updatedRoom.reference_images;
            await supabase
              .from("story_rooms")
              .update(charUpdate)
              .eq("id", activeRoom.id);
          } catch (charSyncErr) {
            console.warn(
              "Failed to sync character info to story_rooms:",
              charSyncErr,
            );
          }
        }

        // Immediately sync updated turns and character details to short movie item in AsyncStorage
        try {
          const shortMovieKey = `@cinerelay_short_movies_${activeRoom.id}`;
          const stored = await AsyncStorage.getItem(shortMovieKey);
          if (stored) {
            const movies: any[] = JSON.parse(stored);
            const targetMovieId = activeRoom.movie_id || activeRoom.id;
            const idx = movies.findIndex((m) => m.id === targetMovieId);
            if (idx >= 0) {
              const movieBlocks = Array.isArray(movies[idx].block_video_urls)
                ? [...movies[idx].block_video_urls]
                : [];
              if (
                currentTurnNumber >= 1 &&
                movieBlocks.length >= currentTurnNumber
              ) {
                movieBlocks[currentTurnNumber - 1] = "";
              }
              movies[idx] = {
                ...movies[idx],
                story: updatedMovieStory || movies[idx].story || null,
                turns: updatedTurns,
                block_video_urls: movieBlocks,
                character_a_url:
                  updatedRoom.character_a_url !== undefined
                    ? updatedRoom.character_a_url
                    : movies[idx].character_a_url,
                character_b_url:
                  updatedRoom.character_b_url !== undefined
                    ? updatedRoom.character_b_url
                    : movies[idx].character_b_url,
                character_a_desc:
                  updatedRoom.character_a_desc !== undefined
                    ? updatedRoom.character_a_desc
                    : movies[idx].character_a_desc,
                character_b_desc:
                  updatedRoom.character_b_desc !== undefined
                    ? updatedRoom.character_b_desc
                    : movies[idx].character_b_desc,
                reference_images:
                  updatedRoom.reference_images !== undefined
                    ? updatedRoom.reference_images
                    : movies[idx].reference_images,
              };
              await AsyncStorage.setItem(shortMovieKey, JSON.stringify(movies));
            }
          }
        } catch (storageErr) {
          console.warn("Failed to sync short movies turns:", storageErr);
        }

        // Only user manually pressing "Stitch Final Cut" in CrewScreen triggers the final master stitch
        // Scene generation continues in the background after the director returns to Film Crew.
        get().startMediaGeneration(
          activeRoom.id,
          Math.ceil(currentTurnNumber / 3),
          false,
          currentTurnNumber,
          updatedRoom,
          updatedTurns,
        );

        return true;
      } catch (err: any) {
        set({ error: err.message || "Failed to submit turn" });
        return false;
      } finally {
        set({ isLoading: false });
      }
    },

    startMediaGeneration: async (
      roomId?: string,
      blockIndex = 1,
      isFinal = false,
      turnIndex?: number,
      roomData?: StoryRoom,
      turnsData?: StoryTurn[],
    ) => {
      const activeRoom =
        roomData ||
        (roomId ? get().userRooms.find((r) => r.id === roomId) : null) ||
        get().activeRoom;
      const targetRoomId = roomId || activeRoom?.id;
      if (!targetRoomId) return;

      const targetMovieId =
        roomData?.movie_id || activeRoom?.movie_id || targetRoomId;
      const isPrimaryRoomMovie = targetMovieId === targetRoomId;

      const currentTurns = turnsData || get().turns;
      const hasImages =
        activeRoom?.reference_images && activeRoom.reference_images.length > 0;
      const sceneNum = turnIndex || currentTurns.length || 1;
      const totalScenes = movieSceneCount(activeRoom?.project_type, activeRoom?.scene_count);

      set({
        isGenerating: true,
        generatingSceneIndex: sceneNum,
        generatingMovieId: targetMovieId,
        generationStage: 1,
        extractedFrames: [],
        generationProgress: `[Scene ${sceneNum}/${totalScenes}] Directing 5s scene with voice lip-sync...`,
        activeRoom: {
          ...(activeRoom || ({} as StoryRoom)),
          target_scene_index: sceneNum,
          current_block_index: sceneNum,
          movie_id: targetMovieId,
        },
      });

      // Deduct 1 credit for every 5-second scene render or retake
      // The generation endpoint atomically reserves and settles this credit.

      // Edge Function call in parallel
      try {
        const edgeData = await invokeOrchestrateMedia(
          targetRoomId,
          blockIndex,
          false,
          turnIndex,
          activeRoom,
          currentTurns,
        );

        const defaultAudio =
          "https://cdn.pixabay.com/download/audio/2022/05/27/audio_1808fbf07a.mp3?filename=synthwave-80s-110045.mp3";

        if (!edgeData?.blockVideoUrl) {
          throw new Error(
            edgeData?.error ||
              "fal-ai/minimax-h3-turbo/max-turbo did not return a video clip. Generation canceled.",
          );
        }

        const currentClipVideo = edgeData.blockVideoUrl;
        const shot1Video = edgeData?.shot1VideoUrl || currentClipVideo;
        const generatedAt =
          edgeData?.generatedAt || new Date().toISOString();
        const shot2Video = edgeData?.shot2VideoUrl || null;
        const targetRoom =
          (get().activeRoom?.id === targetRoomId ? get().activeRoom : null) ||
          get().userRooms.find((r) => r.id === targetRoomId) ||
          activeRoom;

        // Extract a near-final screenshot (~4.8s) of this generated scene video
        // This will be chained as the starting reference photo for the subsequent scene!
        let extractedLastFrame: string | null = null;
        if (
          (targetRoom?.project_type || activeRoom?.project_type) === "micro_scene"
        ) {
          try {
            console.log(
              `📸 [roomStore] Extracting last-second screenshot of Scene ${sceneNum} video:`,
              currentClipVideo,
            );
            extractedLastFrame = await extractLastFrameFromVideo(
              currentClipVideo,
              targetRoomId,
              sceneNum,
            );
            console.log(
              `📸 [roomStore] Scene ${sceneNum} last frame captured:`,
              extractedLastFrame,
            );
          } catch (frameErr) {
            console.warn(
              `[roomStore] Failed to extract last frame for Scene ${sceneNum}:`,
              frameErr,
            );
          }
        }

        // Assemble updatedBlocks with 1-to-1 index matching, sanitizing any corrupted slot 0 duplicates
        const rawTargetBlocks = Array.isArray(targetRoom?.block_video_urls)
          ? targetRoom.block_video_urls
          : [];
        const rawActiveBlocks = Array.isArray(activeRoom?.block_video_urls)
          ? activeRoom.block_video_urls
          : [];
        const rawEdgeBlocks = Array.isArray(edgeData?.allBlockUrls)
          ? edgeData.allBlockUrls
          : [];

        const slotIdx = sceneNum - 1;
        const maxLen = Math.max(
          rawTargetBlocks.length,
          rawActiveBlocks.length,
          rawEdgeBlocks.length,
          totalScenes,
        );
        const existingBlocks: string[] = [];

        for (let i = 0; i < maxLen; i++) {
          const tBlock = rawTargetBlocks[i];
          const aBlock = rawActiveBlocks[i];
          const eBlock = rawEdgeBlocks[i];

          // Discard corrupted duplicate entries where slot > 0 copies slot 0
          const isTargetDup = i > 0 && tBlock && tBlock === rawTargetBlocks[0];
          const isActiveDup = i > 0 && aBlock && aBlock === rawActiveBlocks[0];
          const isEdgeDup = i > 0 && eBlock && eBlock === rawEdgeBlocks[0];

          existingBlocks[i] =
            (!isTargetDup && tBlock) ||
            (!isActiveDup && aBlock) ||
            (i !== slotIdx && !isEdgeDup && eBlock) ||
            "";
        }

        // Preserve previous turns' individual clip URLs
        currentTurns.forEach((t) => {
          if (t?.turn_index && t.clip_video_url && t.turn_index !== sceneNum) {
            existingBlocks[t.turn_index - 1] = t.clip_video_url;
          }
        });

        existingBlocks[slotIdx] = currentClipVideo;
        const updatedBlocks: string[] = [...existingBlocks].map((b) => b || "");

        // Update turns locally with the clip video url, individual shot video urls, and extracted last-frame screenshot
        const allTurns =
          turnsData && turnsData.length > 0 ? turnsData : currentTurns;
        const updatedTurns = allTurns.map((t) => {
          if (t.turn_index === sceneNum) {
            return {
              ...t,
              clip_video_url: currentClipVideo,
              shot_1_video_url: shot1Video,
              shot_2_video_url: shot2Video,
              generated_at: generatedAt,
              last_frame_url: extractedLastFrame || t.last_frame_url || null,
            };
          }
          return t;
        });

        // Persist to story_rooms and story_turns in Supabase if valid UUID room
        if (targetRoomId && !targetRoomId.startsWith("room_")) {
          try {
            if (isPrimaryRoomMovie) {
              await supabase
                .from("story_rooms")
                .update({
                  final_video_url: isFinal
                    ? edgeData?.masterVideoUrl || currentClipVideo
                    : targetRoom?.final_video_url || null,
                  master_video_url: isFinal
                    ? edgeData?.masterVideoUrl || currentClipVideo
                    : targetRoom?.master_video_url || null,
                  ...(extractedLastFrame
                    ? { last_frame_url: extractedLastFrame }
                    : {}),
                })
                .eq("id", targetRoomId);
            }

            // story_turns belongs to the original room movie. Later short
            // movies keep their turns in their own cached movie entry.
            if (isPrimaryRoomMovie) {
              const updatePayload: Record<string, any> = {
                clip_video_url: currentClipVideo,
                shot_1_video_url: shot1Video,
                shot_2_video_url: shot2Video,
                generated_at: generatedAt,
                ...(extractedLastFrame
                  ? { last_frame_url: extractedLastFrame }
                  : {}),
              };
              await supabase
                .from("story_turns")
                .update(updatePayload)
                .eq("room_id", targetRoomId)
                .eq("turn_index", sceneNum);
            }
          } catch (syncErr) {
            console.warn("Supabase turn clip sync warning:", syncErr);
          }
        }

        const isMovieComplete = isFinal && Boolean(edgeData?.masterVideoUrl);

        const finalizedRoom: StoryRoom = {
          ...(targetRoom || ({} as StoryRoom)),
          story: targetRoom?.story || activeRoom?.story || null,
          status: isMovieComplete ? "completed" : "in_progress",
          final_song_url:
            edgeData?.finalSongUrl ||
            targetRoom?.final_song_url ||
            defaultAudio,
          final_video_url: isMovieComplete
            ? edgeData?.masterVideoUrl || currentClipVideo
            : targetRoom?.final_video_url || null,
          master_video_url: isMovieComplete
            ? edgeData?.masterVideoUrl || currentClipVideo
            : targetRoom?.master_video_url || null,
          master_watermarked_url: isMovieComplete
            ? edgeData?.masterWatermarkedUrl ||
              (edgeData?.is_watermarked ? edgeData?.masterVideoUrl : null) ||
              targetRoom?.master_watermarked_url ||
              null
            : targetRoom?.master_watermarked_url || null,
          is_watermarked: isMovieComplete
            ? edgeData?.is_watermarked !== undefined
              ? edgeData.is_watermarked
              : true
            : targetRoom?.is_watermarked,
          block_video_urls: updatedBlocks,
          current_block_index: sceneNum,
          last_scene_rendered_at: generatedAt,
          video_expires_at: edgeData?.videoExpiresAt ?? null,
          video_expired: false,
          last_frame_url:
            extractedLastFrame || targetRoom?.last_frame_url || null,
        };

        set((state) => ({
          activeRoom: {
            ...((state.activeRoom?.id === targetRoomId
              ? state.activeRoom
              : finalizedRoom) || finalizedRoom),
            ...finalizedRoom,
            movie_id: targetMovieId,
          },
          userRooms: state.userRooms.map((r) =>
            r.id === targetRoomId ? finalizedRoom : r,
          ),
          turns: updatedTurns,
          isGenerating: false,
          generatingSceneIndex: null,
          generatingMovieId: null,
          generationStage: 0,
          generationProgress: "",
          completedFilms: isMovieComplete
            ? [
                finalizedRoom,
                ...state.completedFilms.filter(
                  (f) => f.id !== finalizedRoom.id,
                ),
              ]
            : state.completedFilms,
        }));

        // Sync into short movies storage strictly for this targetMovieId
        try {
          const shortMovieKey = `@cinerelay_short_movies_${targetRoomId}`;
          const stored = await AsyncStorage.getItem(shortMovieKey);
          let movies: any[] = [];
          if (stored) {
            try {
              movies = JSON.parse(stored);
            } catch (_pe) {
              movies = [];
            }
          }
          let idx = movies.findIndex((m) => m.id === targetMovieId);
          if (
            idx < 0 &&
            movies.length === 1 &&
            targetMovieId === targetRoomId
          ) {
            idx = 0;
          }
          if (idx >= 0) {
            const newBlocks = [...updatedBlocks];
            newBlocks[slotIdx] = currentClipVideo;

            // Merge turns without dropping any prior turn clips
            const prevTurns = Array.isArray(movies[idx].turns)
              ? movies[idx].turns
              : [];
            const turnMap = new Map<number, StoryTurn>();
            for (const pt of prevTurns) {
              if (pt?.turn_index) turnMap.set(pt.turn_index, pt);
            }
            for (const ut of updatedTurns) {
              if (ut?.turn_index) {
                const existing = turnMap.get(ut.turn_index);
                turnMap.set(ut.turn_index, {
                  ...(existing || {}),
                  ...ut,
                  clip_video_url:
                    ut.clip_video_url ||
                    existing?.clip_video_url ||
                    newBlocks[ut.turn_index - 1] ||
                    null,
                  last_frame_url:
                    ut.last_frame_url ||
                    existing?.last_frame_url ||
                    (ut.turn_index === sceneNum ? extractedLastFrame : null) ||
                    null,
                });
              }
            }
            const fullyMergedTurns = Array.from(turnMap.values()).sort(
              (a, b) => a.turn_index - b.turn_index,
            );

            movies[idx] = {
              ...movies[idx],
              story: targetRoom?.story || activeRoom?.story || movies[idx].story || null,
              block_video_urls: newBlocks,
              final_video_url: isMovieComplete
                ? edgeData?.masterVideoUrl || currentClipVideo
                : movies[idx].final_video_url || null,
              master_video_url: isMovieComplete
                ? edgeData?.masterVideoUrl || currentClipVideo
                : movies[idx].master_video_url || null,
              master_watermarked_url: isMovieComplete
                ? edgeData?.masterWatermarkedUrl ||
                  (edgeData?.is_watermarked
                    ? edgeData?.masterVideoUrl
                    : null) ||
                  movies[idx].master_watermarked_url ||
                  null
                : movies[idx].master_watermarked_url || null,
              is_watermarked: isMovieComplete
                ? edgeData?.is_watermarked !== undefined
                  ? edgeData.is_watermarked
                  : true
                : movies[idx].is_watermarked,
              last_scene_rendered_at: generatedAt,
              video_expires_at: edgeData?.videoExpiresAt ?? null,
              turns: fullyMergedTurns,
              last_frame_url:
                extractedLastFrame || movies[idx].last_frame_url || null,
            };
            await AsyncStorage.setItem(shortMovieKey, JSON.stringify(movies));
          }
        } catch (storageErr) {
          console.warn("Failed to sync short movies video url:", storageErr);
        }
      } catch (err: any) {
        console.warn("Generation orchestration error:", err);
        set({
          isGenerating: false,
          generatingSceneIndex: null,
          generatingMovieId: null,
          generationStage: 0,
          generationProgress: "",
        });

        // Reload the server reservation/refund result.
        try {
          await useAuthStore.getState().refreshProfile();
        } catch (profileError) {
          console.warn("Could not refresh credits after render failure:", profileError);
        }

        if (err?.isContentViolation || err?.contentViolation) {
          const info = err.contentViolation || {};

          // Remove unrendered flagged turn from Supabase so it does not persist
          if (isPrimaryRoomMovie && targetRoomId && !targetRoomId.startsWith("room_")) {
            supabase
              .from("story_turns")
              .delete()
              .eq("room_id", targetRoomId)
              .eq("turn_index", sceneNum)
              .then(
                () => {},
                () => {},
              );
          }

          // Remove unrendered flagged turn from local state
          set((state) => ({
            turns: state.turns.filter(
              (t) => !(t.turn_index === sceneNum && !t.clip_video_url),
            ),
          }));

          Alert.alert(
            `Content Flagged (${info.layerName || "Safety Filter"})`,
            `${info.reason || err.message}\n\nPlease revise your scene prompt to remove any profanity, sexual content, or suggestive physical contact.`,
          );
        } else if (err?.keepPending) {
          Alert.alert(
            "Render Status Pending",
            "We could not confirm this render yet. Reopen this room shortly to check the same job without another charge.",
          );
        } else if (err?.isGenerationTimeout) {
          Alert.alert(
            "Video Render Timed Out",
            err?.message || "The render timed out and your credit was refunded. You can try this scene again.",
          );
        } else {
          Alert.alert(
            "Video Generation Failed",
            err?.message ||
              "The video could not be generated. Please try this scene again.",
          );
        }
      }
    },

    updateRoom: async (roomId: string, updates: Partial<StoryRoom>) => {
      const user = useAuthStore.getState().user;
      set((state) => {
        const existingRoom =
          state.userRooms.find((r) => r.id === roomId) ||
          state.completedFilms.find((r) => r.id === roomId) ||
          (state.activeRoom?.id === roomId ? state.activeRoom : null);
        const updatedRoom = existingRoom
          ? { ...existingRoom, ...updates }
          : ({ id: roomId, ...updates } as StoryRoom);
        const isCompleted = updatedRoom.status === "completed";
        const updatedUserRooms = isCompleted
          ? state.userRooms.filter((r) => r.id !== roomId)
          : state.userRooms.map((r) =>
              r.id === roomId ? updatedRoom : r,
            );
        const updatedCompletedFilms = isCompleted
          ? [
              updatedRoom,
              ...state.completedFilms.filter((r) => r.id !== roomId),
            ]
          : state.completedFilms.filter((r) => r.id !== roomId);
        const updatedActiveRoom =
          state.activeRoom && state.activeRoom.id === roomId
            ? updatedRoom
            : state.activeRoom;

        return {
          userRooms: updatedUserRooms,
          completedFilms: updatedCompletedFilms,
          activeRoom: updatedActiveRoom,
        };
      });

      // Persist to local storage
      if (user) {
        try {
          const { userRooms, completedFilms } = get();
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(
            storageKey,
            JSON.stringify([...userRooms, ...completedFilms]),
          );
        } catch (saveErr) {
          console.warn(
            "Failed to persist updated room to local storage:",
            saveErr,
          );
        }
      }

      // Sync to Supabase if not purely local guest room
      if (
        user &&
        !user.id.startsWith("guest_") &&
        !roomId.startsWith("room_")
      ) {
        try {
          await supabase.from("story_rooms").update(updates).eq("id", roomId);
        } catch (dbErr) {
          console.warn("Failed to update room in Supabase:", dbErr);
        }
      }
    },

    deleteRoom: async (roomId: string) => {
      const user = useAuthStore.getState().user;

      // Keep the room visible if server-side media or database deletion fails.
      if (!roomId.startsWith("room_")) {
        await deleteCrewRoomWithMedia(roomId);
      }

      // Unsubscribe realtime channel if listening to this room
      if (activeChannel) {
        get().unsubscribeFromRoom();
      }

      set((state) => {
        const remainingUserRooms = state.userRooms.filter(
          (r) => r.id !== roomId,
        );
        const remainingCompleted = state.completedFilms.filter(
          (r) => r.id !== roomId,
        );
        const isCurrentActive = state.activeRoom?.id === roomId;

        return {
          userRooms: remainingUserRooms,
          completedFilms: remainingCompleted,
          activeRoom: isCurrentActive ? null : state.activeRoom,
          turns: isCurrentActive ? [] : state.turns,
          members: isCurrentActive ? [] : state.members,
        };
      });

      // Persist remaining rooms to local storage
      if (user) {
        try {
          const currentRooms = get().userRooms;
          const storageKey = getUserRoomsStorageKey(user.id);
          await AsyncStorage.setItem(storageKey, JSON.stringify(currentRooms));
        } catch (saveErr) {
          console.warn(
            "Failed to persist remaining rooms to local storage:",
            saveErr,
          );
        }
      }

      // Purge cached short movies for deleted room
      try {
        await AsyncStorage.removeItem(`@cinerelay_short_movies_${roomId}`);
      } catch (cacheErr) {
        console.warn("Failed to clear short movies cache:", cacheErr);
      }

      return true;
    },

    leaveRoom: async (roomId: string) => {
      const user = useAuthStore.getState().user;
      if (!user) return false;

      // Unsubscribe realtime channel if listening to this room
      if (activeChannel) {
        get().unsubscribeFromRoom();
      }

      // 1. Remove room from local Zustand state
      set((state) => {
        const remainingUserRooms = state.userRooms.filter(
          (r) => r.id !== roomId,
        );
        const remainingCompleted = state.completedFilms.filter(
          (r) => r.id !== roomId,
        );
        const isCurrentActive = state.activeRoom?.id === roomId;

        return {
          userRooms: remainingUserRooms,
          completedFilms: remainingCompleted,
          activeRoom: isCurrentActive ? null : state.activeRoom,
          turns: isCurrentActive ? [] : state.turns,
          members: isCurrentActive ? [] : state.members,
        };
      });

      // 2. Persist updated rooms to AsyncStorage & purge short movie cache
      try {
        const currentRooms = get().userRooms;
        const storageKey = getUserRoomsStorageKey(user.id);
        await AsyncStorage.setItem(storageKey, JSON.stringify(currentRooms));
        await AsyncStorage.removeItem(`@cinerelay_short_movies_${roomId}`);
      } catch (saveErr) {
        console.warn("Failed to persist rooms after leaving:", saveErr);
      }

      // 3. Remove user from room_members in Supabase
      try {
        await supabase
          .from("room_members")
          .delete()
          .eq("room_id", roomId)
          .eq("user_id", user.id);

        // Update turn_order if present
        const { data: currentRoom } = await supabase
          .from("story_rooms")
          .select("turn_order")
          .eq("id", roomId)
          .single();

        if (currentRoom?.turn_order && Array.isArray(currentRoom.turn_order)) {
          const updatedTurnOrder = currentRoom.turn_order.filter(
            (uid: string) => uid !== user.id,
          );
          await supabase
            .from("story_rooms")
            .update({ turn_order: updatedTurnOrder })
            .eq("id", roomId);
        }
      } catch (dbErr) {
        console.warn("Failed to remove membership from Supabase:", dbErr);
      }

      return true;
    },

    resetActiveRoom: () => {
      get().unsubscribeFromRoom();
      set({
        activeRoom: null,
        turns: [],
        members: [],
        extractedFrames: [],
        error: null,
      });
    },

    claimScene: async (
      roomId: string,
      sceneIndex: number,
      username?: string,
      movieId?: string,
    ): Promise<{
      success: boolean;
      error?: string;
      claimed_by?: string;
      assigned_to?: string;
      expires_at?: string | null;
      scene_claims?: StoryRoom["scene_claims"];
    }> => {
      const user = useAuthStore.getState().user;
      if (!user) return { success: false, error: "Not authenticated" };

      // Local mock rooms have no database row to claim. Production rooms must
      // always receive an affirmative response from the atomic claim RPC.
      if (roomId.startsWith("room_")) {
        const expiresAt = null;
        set((state) => ({
          activeRoom:
            state.activeRoom?.id === roomId
              ? {
                  ...state.activeRoom,
                  active_claim_scene_index: sceneIndex,
                  active_claim_user_id: user.id,
                  active_claim_username:
                    username || user.username || "Director",
                  active_claim_expires_at: expiresAt,
                }
              : state.activeRoom,
          userRooms: state.userRooms.map((room) =>
            room.id === roomId
              ? {
                  ...room,
                  active_claim_scene_index: sceneIndex,
                  active_claim_user_id: user.id,
                  active_claim_username:
                    username || user.username || "Director",
                  active_claim_expires_at: expiresAt,
                }
              : room,
          ),
        }));
        return { success: true, expires_at: expiresAt };
      }

      try {
        const { data, error } = movieId
          ? await supabase.rpc("claim_scene_for_movie", {
              p_room_id: roomId,
              p_movie_id: movieId,
              p_scene_index: sceneIndex,
              p_user_id: user.id,
              p_username: username || user.username || "Director",
            })
          : await supabase.rpc("claim_scene", {
              p_room_id: roomId,
              p_scene_index: sceneIndex,
              p_user_id: user.id,
              p_username: username || user.username || "Director",
            });

        if (error) {
          console.warn("claim_scene RPC error:", error);
          return {
            success: false,
            error: error.message || "Failed to confirm scene claim",
          };
        }

        if (data?.success) {
          const expiresAt = data.expires_at ?? null;
          set((state) => ({
            activeRoom:
              state.activeRoom?.id === roomId
                ? {
                    ...state.activeRoom,
                    active_claim_scene_index: sceneIndex,
                    active_claim_user_id: user.id,
                    active_claim_username:
                      username || user.username || "Director",
                    active_claim_expires_at: expiresAt,
                    ...(movieId && data.scene_claims
                      ? { scene_claims: data.scene_claims }
                      : {}),
                  }
                : state.activeRoom,
            userRooms: state.userRooms.map((room) =>
              room.id === roomId
                ? {
                    ...room,
                    active_claim_scene_index: sceneIndex,
                    active_claim_user_id: user.id,
                    active_claim_username:
                      username || user.username || "Director",
                    active_claim_expires_at: expiresAt,
                    ...(movieId && data.scene_claims
                      ? { scene_claims: data.scene_claims }
                      : {}),
                  }
                : room,
            ),
          }));
          return {
            success: true,
            expires_at: expiresAt,
            scene_claims: movieId ? data.scene_claims : undefined,
          };
        } else {
          return {
            success: false,
            error:
              data?.error === "scene_assigned_to_another_user"
                ? "This scene is assigned to another crew member."
                : data?.error || "Could not claim scene",
            claimed_by: data?.claimed_by,
            assigned_to: data?.assigned_to,
          };
        }
      } catch (err: any) {
        return {
          success: false,
          error: err?.message || "Failed to claim scene",
        };
      }
    },

    releaseSceneClaim: async (
      roomId: string,
      movieId?: string,
      sceneIndex?: number,
    ): Promise<boolean> => {
      const user = useAuthStore.getState().user;
      if (!user) return false;
      let releaseResult: any = null;

      try {
        if (roomId.startsWith("room_")) {
          const localRoom =
            get().activeRoom?.id === roomId
              ? get().activeRoom
              : get().userRooms.find((room) => room.id === roomId);
          if (localRoom?.active_claim_user_id !== user.id) return false;
        } else {
          const { data, error } = movieId && sceneIndex
            ? await supabase.rpc("release_scene_reservation", {
                p_room_id: roomId,
                p_movie_id: movieId,
                p_scene_index: sceneIndex,
                p_user_id: user.id,
              })
            : await supabase.rpc("release_scene_claim", {
                p_room_id: roomId,
                p_user_id: user.id,
              });
          if (error) throw error;
          if (data?.success === false) return false;
          releaseResult = data;
        }

        set((state) => {
          const currentActive = state.activeRoom;
          const clearedClaim = {
            ...(releaseResult?.active_claim_scene_index !== undefined
              ? {
                  active_claim_scene_index: releaseResult.active_claim_scene_index,
                  active_claim_user_id: releaseResult.active_claim_user_id,
                  active_claim_username: releaseResult.active_claim_username,
                  active_claim_expires_at: releaseResult.active_claim_expires_at,
                }
              : !movieId
                ? {
                    active_claim_scene_index: null,
                    active_claim_user_id: null,
                    active_claim_username: null,
                    active_claim_expires_at: null,
                  }
                : {}),
            ...(releaseResult?.scene_claims
              ? { scene_claims: releaseResult.scene_claims }
              : {}),
          };
          return {
            activeRoom:
              currentActive?.id === roomId
                ? { ...currentActive, ...clearedClaim }
                : currentActive,
            userRooms: state.userRooms.map((room) =>
              room.id === roomId ? { ...room, ...clearedClaim } : room,
            ),
          };
        });
        return true;
      } catch (err) {
        console.warn("release_scene_claim notice:", err);
        return false;
      }
    },
  };
});
