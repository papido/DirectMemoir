import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAuthStore } from "../stores/authStore";
import { useRoomStore } from "../stores/roomStore";

/** Removes the Director avatar and every saved character reference using it. */
export const removeDirectorPhoto = async (): Promise<boolean> => {
  const { user, updateProfile } = useAuthStore.getState();
  const photoUrl = user?.avatar_url;
  if (!photoUrl || !(await updateProfile({ avatar_url: "" }))) return false;

  const { activeRoom, userRooms, updateRoom } = useRoomStore.getState();
  const rooms = [
    ...new Map(
      [...userRooms, ...(activeRoom ? [activeRoom] : [])].map((room) => [
        room.id,
        room,
      ]),
    ).values(),
  ];

  for (const room of rooms) {
    const updates: Record<string, any> = {};
    if (room.character_a_url === photoUrl) updates.character_a_url = null;
    if (room.original_character_a_url === photoUrl) {
      updates.original_character_a_url = null;
    }
    if (room.reference_images?.includes(photoUrl)) {
      updates.reference_images = room.reference_images.map((url) =>
        url === photoUrl ? "" : url,
      );
    }
    if (Object.keys(updates).length) await updateRoom(room.id, updates);
  }

  const roomIds = new Set(rooms.map((room) => room.id));
  const cacheKeys = (await AsyncStorage.getAllKeys()).filter(
    (key) =>
      (key.startsWith("@cinerelay_movie_chars_") ||
        key.startsWith("@cinerelay_scene_char_") ||
        key.startsWith("@cinerelay_short_movies_")) &&
      [...roomIds].some(
        (roomId) => key.includes(`_${roomId}_`) || key.endsWith(`_${roomId}`),
      ),
  );

  await Promise.all(
    cacheKeys.map(async (key) => {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const cleanRecord = (record: any) => {
        if (!record || typeof record !== "object") return record;
        const cleaned = { ...record };
        if (cleaned.character_a_url === photoUrl) cleaned.character_a_url = null;
        if (cleaned.original_character_a_url === photoUrl) {
          cleaned.original_character_a_url = null;
        }
        if (Array.isArray(cleaned.reference_images)) {
          cleaned.reference_images = cleaned.reference_images.map((url: string) =>
            url === photoUrl ? "" : url,
          );
        }
        return cleaned;
      };
      const cleaned = Array.isArray(parsed)
        ? parsed.map(cleanRecord)
        : cleanRecord(parsed);
      if (JSON.stringify(cleaned) !== JSON.stringify(parsed)) {
        await AsyncStorage.setItem(key, JSON.stringify(cleaned));
      }
    }),
  );

  return true;
};
