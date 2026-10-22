import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  PanResponder,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Check, X, ZoomIn, ZoomOut } from "lucide-react-native";
import { THEME } from "../constants/theme";

interface ScenePictureCropModalProps {
  imageUri: string;
  onCancel: () => void;
  onComplete: (uri: string) => void;
}

const CROP_ASPECT_RATIO = 16 / 9;

export const ScenePictureCropModal: React.FC<ScenePictureCropModalProps> = ({
  imageUri,
  onCancel,
  onComplete,
}) => {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const cropWidth = Math.min(windowWidth - 40, 720);
  const cropHeight = cropWidth / CROP_ASPECT_RATIO;
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isSaving, setIsSaving] = useState(false);

  const baseScale = imageSize
    ? Math.max(cropWidth / imageSize.width, cropHeight / imageSize.height)
    : 1;
  const displayedWidth = (imageSize?.width || cropWidth) * baseScale * zoom;
  const displayedHeight = (imageSize?.height || cropHeight) * baseScale * zoom;
  const bounds = {
    minX: cropWidth - displayedWidth,
    minY: cropHeight - displayedHeight,
  };
  const dragState = useRef({ x: 0, y: 0, minX: 0, minY: 0 });
  dragState.current = { ...offset, ...bounds };

  useEffect(() => {
    setImageSize(null);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    Image.getSize(
      imageUri,
      (width, height) => {
        if (width > 0 && height > 0) {
          setImageSize({ width, height });
          const scale = Math.max(cropWidth / width, cropHeight / height);
          setOffset({
            x: (cropWidth - width * scale) / 2,
            y: (cropHeight - height * scale) / 2,
          });
        }
      },
      () => {
        Alert.alert("Picture Could Not Be Opened", "Choose another picture and try again.");
        onCancel();
      },
    );
  }, [imageUri, cropWidth, cropHeight]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => Boolean(imageSize) && !isSaving,
        onMoveShouldSetPanResponder: (_, gesture) =>
          Boolean(imageSize) && !isSaving && (Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2),
        onPanResponderGrant: () => {
          dragState.current.x = offset.x;
          dragState.current.y = offset.y;
        },
        onPanResponderMove: (_, gesture) => {
          const current = dragState.current;
          setOffset({
            x: Math.max(current.minX, Math.min(0, current.x + gesture.dx)),
            y: Math.max(current.minY, Math.min(0, current.y + gesture.dy)),
          });
        },
      }),
    [imageSize, isSaving, offset.x, offset.y],
  );

  const changeZoom = (amount: number) => {
    const nextZoom = Math.max(1, Math.min(3, zoom + amount));
    if (nextZoom === zoom) return;
    const centerX = (cropWidth / 2 - offset.x) / zoom;
    const centerY = (cropHeight / 2 - offset.y) / zoom;
    const nextWidth = displayedWidth / zoom * nextZoom;
    const nextHeight = displayedHeight / zoom * nextZoom;
    const minX = cropWidth - nextWidth;
    const minY = cropHeight - nextHeight;
    setOffset({
      x: Math.max(minX, Math.min(0, cropWidth / 2 - centerX * nextZoom)),
      y: Math.max(minY, Math.min(0, cropHeight / 2 - centerY * nextZoom)),
    });
    setZoom(nextZoom);
  };

  const saveCrop = async () => {
    if (!imageSize || isSaving) return;
    setIsSaving(true);
    try {
      const scale = baseScale * zoom;
      const originX = Math.max(0, Math.floor(-offset.x / scale));
      const originY = Math.max(0, Math.floor(-offset.y / scale));
      const cropUnits = Math.floor(
        Math.min(
          (imageSize.width - originX) / 16,
          (imageSize.height - originY) / 9,
          cropWidth / scale / 16,
        ),
      );
      const width = cropUnits * 16;
      const height = cropUnits * 9;
      if (width <= 0 || height <= 0) throw new Error("The selected crop is too small. Please adjust it and try again.");

      const rendered = await ImageManipulator.manipulate(imageUri)
        .crop({ originX, originY, width, height })
        .renderAsync();
      const croppedImage = await rendered.saveAsync({
        compress: 0.9,
        format: SaveFormat.JPEG,
      });
      onComplete(croppedImage.uri);
    } catch (error: any) {
      Alert.alert("Crop Failed", error?.message || "Could not crop this picture. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.closeButton} onPress={onCancel} accessibilityRole="button" accessibilityLabel="Cancel crop">
            <X size={22} color="#FFF" />
          </TouchableOpacity>
          <Text style={styles.title}>Crop Your Picture</Text>
          <View style={styles.closeButton} />
        </View>

        <View style={styles.previewArea}>
          {imageSize ? (
            <View
              {...panResponder.panHandlers}
              style={[styles.cropFrame, { width: cropWidth, height: cropHeight }]}
            >
              <Image
                source={{ uri: imageUri }}
                resizeMode="stretch"
                style={{
                  position: "absolute",
                  left: offset.x,
                  top: offset.y,
                  width: displayedWidth,
                  height: displayedHeight,
                }}
              />
              <View pointerEvents="none" style={styles.cropBorder} />
            </View>
          ) : (
            <ActivityIndicator color={THEME.colors.primaryLight} />
          )}
        </View>

        <Text style={styles.hint}>Drag to position your picture inside the 16:9 frame.</Text>

        <View style={styles.controls}>
          <TouchableOpacity
            style={styles.zoomButton}
            onPress={() => changeZoom(-0.25)}
            disabled={!imageSize || zoom <= 1 || isSaving}
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
          >
            <ZoomOut size={19} color="#FFF" />
          </TouchableOpacity>
          <Text style={styles.zoomLabel}>{Math.round(zoom * 100)}%</Text>
          <TouchableOpacity
            style={styles.zoomButton}
            onPress={() => changeZoom(0.25)}
            disabled={!imageSize || zoom >= 3 || isSaving}
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
          >
            <ZoomIn size={19} color="#FFF" />
          </TouchableOpacity>
        </View>

        <View style={[styles.footer, { marginBottom: Math.max(16, (windowHeight - cropHeight) * 0.08) }]}>
          <TouchableOpacity style={styles.cancelAction} onPress={onCancel} disabled={isSaving}>
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.saveButton} onPress={() => void saveCrop()} disabled={!imageSize || isSaving}>
            {isSaving ? <ActivityIndicator size="small" color="#FFF" /> : <Check size={17} color="#FFF" />}
            <Text style={styles.saveText}>{isSaving ? "Cropping..." : "Use Picture"}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#080A12", justifyContent: "center", paddingHorizontal: 16 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 28 },
  closeButton: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  title: { color: "#FFF", fontSize: 17, fontWeight: "800" },
  previewArea: { alignItems: "center", justifyContent: "center" },
  cropFrame: { overflow: "hidden", backgroundColor: "#000", borderRadius: 8 },
  cropBorder: { ...StyleSheet.absoluteFill, borderWidth: 2, borderColor: "#FFF", borderRadius: 8 },
  hint: { color: THEME.colors.textMuted, textAlign: "center", fontSize: 12, marginTop: 18 },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24, marginTop: 22 },
  zoomButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
  zoomLabel: { color: "#FFF", minWidth: 48, textAlign: "center", fontSize: 13, fontWeight: "700" },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 14, marginTop: 30 },
  cancelAction: { minHeight: 46, minWidth: 112, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  cancelText: { color: THEME.colors.textMuted, fontSize: 14, fontWeight: "700" },
  saveButton: { minHeight: 46, minWidth: 156, paddingHorizontal: 18, borderRadius: THEME.radius.full, backgroundColor: THEME.colors.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  saveText: { color: "#FFF", fontSize: 14, fontWeight: "800" },
});
