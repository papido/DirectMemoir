import React, { useState } from "react";
import { Alert, Text, TouchableOpacity } from "react-native";
import { Flag } from "lucide-react-native";
import { ReportTarget } from "../services/reporting";
import { ReportContentModal } from "./ReportContentModal";

export function ReportButton({ target, label = "Report", iconOnly = false, additionalTargets = [] }: {
  target: ReportTarget; label?: string; iconOnly?: boolean; additionalTargets?: ReportTarget[];
}) {
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const openReport = () => {
    const eligibleTargets = [target, ...additionalTargets].filter((option) => Boolean(option.userId));
    if (!eligibleTargets.length) return;
    if (eligibleTargets.length === 1) { setReportTarget(eligibleTargets[0]); return; }
    Alert.alert("Report content", "Choose what you want to report.", [
      ...eligibleTargets.map((option) => ({
        text: option.type === "photo" ? "Report reference picture" : "Report scene",
        onPress: () => setReportTarget(option),
      })),
      { text: "Cancel", style: "cancel" },
    ]);
  };
  if (![target, ...additionalTargets].some((option) => Boolean(option.userId))) return null;
  return <>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${label}: ${target.label}`}
      onPress={openReport} style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, padding: 10, minWidth: 44, minHeight: 44 }}>
      <Flag size={15} color="#F87171" />
      {!iconOnly && <Text style={{ color: "#F87171", fontSize: 12, fontWeight: "700" }}>{label}</Text>}
    </TouchableOpacity>
    {reportTarget && <ReportContentModal target={reportTarget} onClose={() => setReportTarget(null)} />}
  </>;
}
