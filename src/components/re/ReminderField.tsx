import { ChevronDown } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { REMINDER_COPY, reminderHourLabel, reminderMinuteLabel } from '@/config/copy';
import type { ReminderFieldView } from '@/hooks/useReminderField';
import { RADIUS, SPACE, TAP_TARGET, TYPE } from '@/theme/redesignTokens';
import { useTheme } from '@/theme/ThemeProvider';

const HOURS = Array.from({ length: 24 }, (_, hour) => `${hour}`.padStart(2, '0'));
const MINUTES = ['00', '10', '20', '30', '40', '50'];

/**
 * 알림 받기 (#187): a switch row, and the hour and minute under it while it is on. New
 * habit and the design edit sheet draw the same one.
 */
export function ReminderField({ field }: { field: ReminderFieldView }) {
  const { redesign } = useTheme();
  if (!field.visible) return null;
  const [hour, minute] = field.time.split(':');

  return (
    <View style={[styles.box, { backgroundColor: redesign.surface, borderColor: redesign.border }]}>
      <Pressable
        onPress={() => void field.toggle()}
        disabled={field.busy}
        accessibilityRole="switch"
        accessibilityLabel={REMINDER_COPY.label}
        aria-checked={field.on}
        aria-busy={field.busy}
        style={styles.row}
      >
        <View style={styles.grow}>
          <Text style={[TYPE.bodyStrong, { color: redesign.text }]}>{REMINDER_COPY.label}</Text>
          <Text style={[TYPE.label, { color: redesign.muted }]}>{REMINDER_COPY.hint}</Text>
        </View>
        <View style={[styles.track, { backgroundColor: field.on ? redesign.accent : redesign.borderStrong }]}>
          <View style={[styles.thumb, field.on && styles.thumbOn]} />
        </View>
      </Pressable>

      {field.on && (
        <View style={styles.row}>
          <Select
            label={REMINDER_COPY.hour}
            value={hour}
            options={HOURS.map((value) => ({ value, label: reminderHourLabel(Number(value)) }))}
            onChange={(next) => field.setTime(`${next}:${minute}`)}
          />
          <Select
            label={REMINDER_COPY.minute}
            value={minute}
            options={MINUTES.map((value) => ({ value, label: reminderMinuteLabel(value) }))}
            onChange={(next) => field.setTime(`${hour}:${next}`)}
          />
        </View>
      )}

      {field.note != null && (
        <Text
          accessibilityLiveRegion="polite"
          style={[TYPE.bodyStrong, styles.note, { backgroundColor: redesign.warnTint, color: redesign.warnInk }]}
        >
          {field.note}
        </Text>
      )}
    </View>
  );
}

/**
 * The browser's own `<select>`, so a phone opens its native picker. It is a DOM element:
 * the field is only drawn where web push exists.
 */
function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (next: string) => void;
}) {
  const { redesign } = useTheme();
  return (
    <View style={styles.grow}>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{
          appearance: 'none',
          width: '100%',
          minHeight: 48,
          padding: '0 40px 0 14px',
          border: `2px solid ${redesign.borderStrong}`,
          borderRadius: RADIUS.md,
          backgroundColor: redesign.surface,
          color: redesign.text,
          fontFamily: 'system-ui, sans-serif',
          // iOS Safari zooms the page into a focused control under 16px.
          fontSize: 16,
          fontWeight: 600,
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <View style={styles.chevron}>
        <ChevronDown size={24} color={redesign.text} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 2, borderRadius: RADIUS.lg, paddingVertical: SPACE.md, paddingHorizontal: 14, gap: SPACE.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TAP_TARGET },
  grow: { flex: 1 },
  track: { width: 52, height: 32, borderRadius: 16, padding: 4 },
  thumb: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFFFFF' },
  thumbOn: { marginLeft: 20 },
  chevron: { position: 'absolute', right: 12, top: 12, pointerEvents: 'none' },
  note: { borderRadius: RADIUS.sm, paddingVertical: 10, paddingHorizontal: SPACE.md, overflow: 'hidden' },
});
