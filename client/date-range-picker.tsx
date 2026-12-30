import { type PluginHostProps, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CustomRange } from "../shared/stats";
import { messages } from "./translations";

export function DateRangePicker({
  theme,
  today,
  initial,
  onApply,
  onClose,
}: {
  theme: PluginHostProps["theme"];
  today: string;
  initial?: CustomRange;
  onApply: (range: CustomRange) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(messages);
  const { colors } = theme;
  const size = theme.fontSize?.base ?? 14;
  const [draft, setDraft] = useState(initial ?? { start: today, end: today });
  const [field, setField] = useState<"start" | "end">("start");
  const [month, setMonth] = useState(draft.start.slice(0, 7));
  const [year, m] = month.split("-").map(Number);
  const first = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const count = (Date.parse(draft.end) - Date.parse(draft.start)) / 86_400_000 + 1;
  const weekdays = [t("wdMon"), t("wdTue"), t("wdWed"), t("wdThu"), t("wdFri"), t("wdSat"), t("wdSun")];

  function select(day: string) {
    if (field === "start") {
      setDraft({ start: day, end: day });
      setField("end");
    } else {
      setDraft(day < draft.start ? { start: day, end: draft.start } : { ...draft, end: day });
      setField("start");
    }
  }

  function stepButton(delta: -1 | 1) {
    const disabled = delta === 1 && month === today.slice(0, 7);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={delta < 0 ? t("previousMonth") : t("nextMonth")}
        disabled={disabled}
        onPress={() => setMonth(new Date(Date.UTC(year, m - 1 + delta, 1)).toISOString().slice(0, 7))}
        style={{ padding: 10, opacity: disabled ? 0.3 : 1 }}
      >
        <Icon name={delta < 0 ? "ChevronLeft" : "ChevronRight"} size={18} color={colors.foreground} />
      </Pressable>
    );
  }

  return (
    <Modal title={t("customTitle")} open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Content>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {(["start", "end"] as const).map((key) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected: field === key }}
              onPress={() => { setField(key); setMonth(draft[key].slice(0, 7)); }}
              style={{
                flex: 1, padding: 10, gap: 4, borderRadius: 10, borderWidth: 1,
                borderColor: field === key ? colors.accent : colors.border,
                backgroundColor: field === key ? colors.surface2 : colors.surface1,
              }}
            >
              <Text style={{ fontSize: theme.fontSize?.sm ?? 12, color: colors.foregroundMuted }}>
                {key === "start" ? t("startDate") : t("endDate")}
              </Text>
              <Text style={{ fontSize: size, fontWeight: "600", color: colors.foreground }}>{draft[key]}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            {stepButton(-1)}
            <Text style={{ fontSize: size, fontWeight: "700", color: colors.foreground }}>{month}</Text>
            {stepButton(1)}
          </View>
          <View style={{ flexDirection: "row", paddingVertical: 4 }}>
            {weekdays.map((label) => (
              <Text key={label} style={{ flex: 1, textAlign: "center", fontSize: theme.fontSize?.sm ?? 12, color: colors.foregroundMuted }}>
                {label}
              </Text>
            ))}
          </View>
          {Array.from({ length: Math.ceil((first + days) / 7) }, (_, week) => (
            <View key={week} style={{ flexDirection: "row" }}>
              {weekdays.map((_, index) => {
                const n = week * 7 + index - first + 1;
                if (n < 1 || n > days) return <View key={index} style={{ flex: 1 }} />;
                const day = `${month}-${String(n).padStart(2, "0")}`;
                const edge = day === draft.start || day === draft.end;
                const inside = day > draft.start && day < draft.end;
                return (
                  <Pressable
                    key={index}
                    accessibilityRole="button"
                    accessibilityLabel={day}
                    accessibilityState={{ selected: edge || inside, disabled: day > today }}
                    disabled={day > today}
                    onPress={() => select(day)}
                    style={{
                      flex: 1, minHeight: 38, alignItems: "center", justifyContent: "center",
                      borderRadius: edge ? 9 : 0, opacity: day > today ? 0.3 : 1,
                      backgroundColor: edge ? colors.accent : inside ? colors.surface2 : "transparent",
                    }}
                  >
                    <Text style={{
                      color: edge ? colors.accentForeground : colors.foreground,
                      fontSize: size, fontWeight: edge || day === today ? "700" : "400",
                    }}>{n}</Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 12 }}>
          <Pressable accessibilityRole="button" onPress={onClose} style={{ padding: 10 }}>
            <Text style={{ color: colors.foreground, fontSize: size }}>{t("cancel")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => onApply(draft)}
            style={{ paddingHorizontal: 18, paddingVertical: 10, borderRadius: 9, backgroundColor: colors.accent }}
          >
            <Text style={{ color: colors.accentForeground, fontSize: size, fontWeight: "600" }}>
              {t("applyRange", { days: count })}
            </Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}
