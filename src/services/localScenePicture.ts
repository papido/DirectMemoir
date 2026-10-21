import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";

export interface LocalScenePicture { imageUrl: string; referenceId: string }

function location(ownerId: string, roomId: string, movieId: string) {
  if (![ownerId, roomId, movieId].every((id) => /^[a-zA-Z0-9_-]+$/.test(id))) {
    throw new Error("Sign in and select a movie before choosing a picture.");
  }
  if (!FileSystem.documentDirectory) throw new Error("Local picture storage is unavailable.");
  return {
    key: `@cinerelay_local_scene_picture_${ownerId}_${roomId}_${movieId}`,
    directory: `${FileSystem.documentDirectory}visual-references/${ownerId}/${roomId}/${movieId}/`,
  };
}

export async function loadLocalScenePicture(ownerId: string, roomId: string, movieId: string): Promise<LocalScenePicture | null> {
  const { key, directory } = location(ownerId, roomId, movieId);
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return null;
  try {
    const picture = JSON.parse(raw);
    if (typeof picture.imageUrl === "string" && picture.imageUrl.startsWith(directory) &&
        /^local_picture:[0-9a-f-]{36}$/i.test(picture.referenceId) &&
        (await FileSystem.getInfoAsync(picture.imageUrl)).exists) return picture;
  } catch { /* A removed file or malformed cache requires choosing another picture. */ }
  await AsyncStorage.removeItem(key);
  return null;
}

export async function saveLocalScenePicture(ownerId: string, roomId: string, movieId: string, uri: string): Promise<LocalScenePicture> {
  const { key, directory } = location(ownerId, roomId, movieId);
  const previous = await loadLocalScenePicture(ownerId, roomId, movieId);
  const id = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
  const picture = { imageUrl: `${directory}${id}.image`, referenceId: `local_picture:${id}` };
  await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  await FileSystem.copyAsync({ from: uri, to: picture.imageUrl });
  try {
    await AsyncStorage.setItem(key, JSON.stringify(picture));
  } catch (error) {
    await FileSystem.deleteAsync(picture.imageUrl, { idempotent: true }).catch(() => {});
    throw error;
  }
  if (previous) await FileSystem.deleteAsync(previous.imageUrl, { idempotent: true }).catch(() => {});
  return picture;
}

export async function removeLocalScenePicture(ownerId: string, roomId: string, movieId: string) {
  const { key } = location(ownerId, roomId, movieId);
  const picture = await loadLocalScenePicture(ownerId, roomId, movieId);
  await AsyncStorage.removeItem(key);
  if (picture) await FileSystem.deleteAsync(picture.imageUrl, { idempotent: true });
}
