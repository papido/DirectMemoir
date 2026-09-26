import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { CameraView } from "expo-camera";
import {
  ImageManipulator,
  SaveFormat,
} from "expo-image-manipulator";
import { X } from "lucide-react-native";

interface AspectRatioCameraModalProps {
  visible: boolean;
  facing?: "front" | "back";
  aspectRatio?: "16:9" | "9:16";
  onClose: () => void;
  onCapture: (uri: string) => void;
}

export const AspectRatioCameraModal: React.FC<AspectRatioCameraModalProps> = ({
  visible,
  facing = "front",
  aspectRatio = "16:9",
  onClose,
  onCapture,
}) => {
  const cameraRef = useRef<CameraView>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const targetAspectRatio = aspectRatio === "9:16" ? 9 / 16 : 16 / 9;
  const availableFrameHeight =
    windowHeight -
    (Platform.OS === "ios" ? 58 + 38 : 30 + 24) -
    52 - // header
    96 - // shutter controls
    16; // breathing room
  const frameWidth = Math.min(
    windowWidth - 32,
    900,
    Math.max(160, availableFrameHeight * targetAspectRatio),
  );

  useEffect(() => {
    if (visible) setCameraReady(false);
  }, [visible]);

  const takePicture = async () => {
    if (!cameraRef.current || !cameraReady || isCapturing) return;
    setIsCapturing(true);
    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 1,
        shutterSound: true,
      });
      if (!photo?.uri || !photo.width || !photo.height) {
        throw new Error("The camera did not return a usable photo.");
      }

      // Crop the saved file to exactly the same centered window shown in the
      // live viewfinder so the captured file matches the selected aspect ratio.
      const sourceAspectRatio = photo.width / photo.height;
      const crop =
        sourceAspectRatio > targetAspectRatio
          ? {
              originX: Math.floor(
                (photo.width - photo.height * targetAspectRatio) / 2,
              ),
              originY: 0,
              width: Math.floor(photo.height * targetAspectRatio),
              height: photo.height,
            }
          : {
              originX: 0,
              originY: Math.floor(
                (photo.height - photo.width / targetAspectRatio) / 2,
              ),
              width: photo.width,
              height: Math.floor(photo.width / targetAspectRatio),
            };

      const rendered = await ImageManipulator.manipulate(photo.uri)
        .crop(crop)
        .renderAsync();
      const croppedPhoto = await rendered.saveAsync({
        compress: 0.9,
        format: SaveFormat.JPEG,
      });
      onCapture(croppedPhoto.uri);
      onClose();
    } catch (error: any) {
      console.warn(`${aspectRatio} camera capture failed:`, error);
      Alert.alert(
        "Camera Error",
        error?.message || `Failed to capture a ${aspectRatio} photo.`,
      );
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={styles.screen}>
        <View style={styles.topBar}>
          <Text style={styles.topBarTitle}>{aspectRatio} CAMERA</Text>
          <Text style={styles.topBarHint}>Keep your subject inside the frame</Text>
        </View>

        <View style={styles.viewfinderArea}>
          <View
            style={[
              styles.viewfinderFrame,
              { width: frameWidth, aspectRatio: targetAspectRatio },
            ]}
          >
            <CameraView
              ref={cameraRef}
              style={StyleSheet.absoluteFill}
              facing={facing}
              active={visible}
              ratio={Platform.OS === "android" ? "16:9" : undefined}
              onCameraReady={() => setCameraReady(true)}
              onMountError={(event) => {
                Alert.alert("Camera Error", event.message);
                onClose();
              }}
            />
            <View pointerEvents="none" style={styles.frameBorder} />
          </View>
        </View>

        <View style={styles.controls}>
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={onClose}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Close camera"
          >
            <X size={22} color="#FFF" />
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.shutterOuter}
            onPress={takePicture}
            disabled={!cameraReady || isCapturing}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`Capture ${aspectRatio} photo`}
          >
            {isCapturing ? (
              <ActivityIndicator color="#111827" />
            ) : (
              <View style={styles.shutterInner} />
            )}
          </TouchableOpacity>

          <View style={styles.cancelButton} />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#05070B",
    justifyContent: "space-between",
    paddingTop: Platform.OS === "ios" ? 58 : 30,
    paddingBottom: Platform.OS === "ios" ? 38 : 24,
  },
  topBar: {
    alignItems: "center",
    paddingHorizontal: 24,
    gap: 6,
  },
  topBarTitle: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 1.8,
  },
  topBarHint: {
    color: "rgba(255,255,255,0.68)",
    fontSize: 13,
  },
  viewfinderArea: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  viewfinderFrame: {
    overflow: "hidden",
    backgroundColor: "#12151C",
    borderRadius: 10,
  },
  frameBorder: {
    ...StyleSheet.absoluteFill,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.92)",
    borderRadius: 10,
  },
  controls: {
    minHeight: 96,
    paddingHorizontal: 30,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cancelButton: {
    width: 76,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  cancelText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
  },
  shutterOuter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 4,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  shutterInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#FFFFFF",
  },
});
