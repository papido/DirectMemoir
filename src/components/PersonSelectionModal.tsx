import React from "react";
import { Image, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { ExtractedPerson } from "../../modules/scene-reference-composer";
import { THEME } from "../constants/theme";

export function PersonSelectionModal({ people, onSelect, onCancel, onDismiss }: {
  people: ExtractedPerson[];
  onSelect: (id: number) => void;
  onCancel: () => void;
  onDismiss?: () => void;
}) {
  return (
    <Modal visible={people.length > 0} transparent animationType="none" onRequestClose={onCancel} onDismiss={onDismiss}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Choose Your Person</Text>
          <Text style={styles.description}>Tap the person to place in the generated intro image.</Text>
          <ScrollView contentContainerStyle={styles.people}>
            {people.map((person, index) => (
              <TouchableOpacity key={person.id} style={styles.person} onPress={() => onSelect(person.id)}
                accessibilityRole="button" accessibilityLabel={`Use person ${index + 1}`} activeOpacity={0.8}>
                <Image source={{ uri: person.uri }} style={styles.picture} resizeMode="contain" />
                <Text style={styles.label}>Person {index + 1}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
          <TouchableOpacity style={styles.cancel} onPress={onCancel} accessibilityRole="button">
            <Text style={styles.cancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.8)", justifyContent: "center", padding: 24 },
  card: { maxHeight: "80%", backgroundColor: THEME.colors.surface, borderRadius: 20, padding: 20 },
  title: { color: "#FFF", fontSize: 20, fontWeight: "700" },
  description: { color: THEME.colors.textDim, fontSize: 14, marginTop: 8, marginBottom: 18 },
  people: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 12 },
  person: { width: 124, padding: 8, borderWidth: 1, borderColor: THEME.colors.primaryLight, borderRadius: 12 },
  picture: { width: "100%", height: 148, backgroundColor: THEME.colors.surfaceSubtle, borderRadius: 8 },
  label: { color: "#FFF", textAlign: "center", marginTop: 8, fontWeight: "600" },
  cancel: { padding: 14, marginTop: 14, alignItems: "center" },
  cancelText: { color: THEME.colors.primaryLight, fontWeight: "700" },
});
