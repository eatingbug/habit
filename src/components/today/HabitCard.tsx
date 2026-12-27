import { ArrowDown, ArrowUp, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import type { TodayHabitRow } from '@/hooks/useToday';
import { RADIUS, SPACE, TAP_TARGET, TYPE } from '@/theme/redesignTokens';
import { useTheme } from '@/theme/ThemeProvider';

export interface HabitCardProps {
  row: TodayHabitRow;
  /** The first line of the list has no rule above it. */
  first: boolean;
  /** The habit's own floor, struck through beside the smaller one offered (#201). */
  ownFloor?: string | null;
  /** The card itself: Habit Detail. */
  onOpen: () => void;
  /** `+` or ✓ — opens the record sheet. */
  onPress: () => void;
  /** The button's accessible name, e.g. "독서 기록". */
  accessibilityLabel: string;
  order?: {
    canMoveUp: boolean;
    canMoveDown: boolean;
    onMove(direction: -1 | 1): void;
  };
}

/**
 * A Today habit card (SPEC §6.2 Habit card, `ReToday`'s `.hline`): one line of the list.
 * The icon inside its progress ring, the name with the 언제 value, the status with the
 * distance to the next milestone, and the round button. Every word and the ring's ratio
 * are the hook's.
 */
export function HabitCard({ row, first, ownFloor, onOpen, onPress, accessibilityLabel, order }: HabitCardProps) {
  const { redesign } = useTheme();

  return (
    <View style={[styles.line, !first && { borderTopWidth: 1, borderTopColor: redesign.border }]}>
      {/* Behind the content, so no control is nested inside it. Off while reordering. */}
      {order == null && (
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={`${row.habit.name} 상세`}
          style={StyleSheet.absoluteFill}
        />
      )}
      <Ring ratio={row.progressRatio} done={row.floorMet} icon={row.icon} />
      <View pointerEvents="none" style={styles.grow}>
        <View style={styles.words}>
          <Text numberOfLines={1} style={[TYPE.title, styles.name, { color: redesign.text }]}>{row.habit.name}</Text>
          {row.cue != null && (
            <Text numberOfLines={1} style={[TYPE.label, styles.cue, { color: redesign.muted }]}>{row.cue}</Text>
          )}
        </View>
        <View style={[styles.words, styles.wrap]}>
          <Text style={[TYPE.bodyStrong, styles.number, { color: redesign.text }]}>{row.statusLine}</Text>
          {ownFloor != null && (
            <Text style={[TYPE.label, styles.number, styles.struck, { color: redesign.muted }]}>{ownFloor}</Text>
          )}
          <Text style={[TYPE.label, styles.number, { color: redesign.statInk }]}>{row.milestoneLine}</Text>
        </View>
      </View>
      {order != null ? (
        <View style={styles.moves}>
          <Pressable
            onPress={() => order.onMove(-1)}
            disabled={!order.canMoveUp}
            accessibilityRole="button"
            accessibilityLabel={`${row.habit.name} 위로`}
            accessibilityState={{ disabled: !order.canMoveUp }}
            style={[styles.move, { backgroundColor: redesign.inset, opacity: order.canMoveUp ? 1 : 0.35 }]}
          >
            <ArrowUp size={20} color={redesign.muted} />
          </Pressable>
          <Pressable
            onPress={() => order.onMove(1)}
            disabled={!order.canMoveDown}
            accessibilityRole="button"
            accessibilityLabel={`${row.habit.name} 아래로`}
            accessibilityState={{ disabled: !order.canMoveDown }}
            style={[styles.move, { backgroundColor: redesign.inset, opacity: order.canMoveDown ? 1 : 0.35 }]}
          >
            <ArrowDown size={20} color={redesign.muted} />
          </Pressable>
        </View>
      ) : <Pressable
        onPress={onPress}
        disabled={!row.canLog}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: !row.canLog }}
        style={({ pressed }) => [
          styles.action,
          { backgroundColor: row.floorMet ? redesign.done : redesign.accent },
          pressed && { opacity: 0.85 },
        ]}
      >
        {row.floorMet ? (
          <Text style={styles.check}>✓</Text>
        ) : (
          <Plus size={24} strokeWidth={2.5} color="#fff" />
        )}
      </Pressable>}
    </View>
  );
}

const STROKE = 4;
const RADIUS_RING = (TAP_TARGET - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS_RING;

/** `.hring` — the icon in a ring on `inset`: an `accent` arc, `done` once the floor is met. */
function Ring({ ratio, done, icon }: { ratio: number; done: boolean; icon: string }) {
  const { redesign } = useTheme();
  const center = TAP_TARGET / 2;
  const circle = { cx: center, cy: center, r: RADIUS_RING, strokeWidth: STROKE, fill: 'none' };

  return (
    <View pointerEvents="none" style={styles.ring}>
      <Svg width={TAP_TARGET} height={TAP_TARGET} style={StyleSheet.absoluteFill}>
        <Circle {...circle} stroke={redesign.inset} />
        {ratio > 0 && (
          <Circle
            {...circle}
            stroke={done ? redesign.done : redesign.accent}
            strokeLinecap="round"
            strokeDasharray={`${CIRCUMFERENCE * ratio} ${CIRCUMFERENCE}`}
            transform={`rotate(-90 ${center} ${center})`}
          />
        )}
      </Svg>
      <Text style={styles.iconText}>{icon}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  moves: { flexDirection: 'row', gap: SPACE.xs },
  move: { width: 44, height: 44, borderRadius: RADIUS.sm, alignItems: 'center', justifyContent: 'center' },
  // `.hline` — `min-height:64px; gap:var(--space-md); padding:8px 0`.
  line: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: 64, paddingVertical: 8 },
  ring: { width: TAP_TARGET, height: TAP_TARGET, alignItems: 'center', justifyContent: 'center' },
  iconText: { fontSize: 20, lineHeight: 26 },
  grow: { flex: 1, minWidth: 0 },
  words: { flexDirection: 'row', alignItems: 'baseline', columnGap: SPACE.sm },
  wrap: { flexWrap: 'wrap' },
  // The name takes the width it needs; the 언제 value gets what is left.
  name: { flexShrink: 1 },
  cue: { flex: 1, minWidth: 0 },
  struck: { textDecorationLine: 'line-through' },
  number: { fontVariant: ['tabular-nums'] },
  // `.act` — a 44px circle; ✓ at 22/800.
  action: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  check: { color: '#fff', fontSize: 22, fontWeight: '800', lineHeight: 26 },
});
