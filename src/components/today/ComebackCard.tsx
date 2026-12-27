import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card } from '@/components/re';
import { COMEBACK_COPY, SHEET_COPY, TODAY_COPY } from '@/config/copy';
import type { ComebackCard as Comeback, TodayHabitRow } from '@/hooks/useToday';
import { RADIUS, SPACE, TYPE } from '@/theme/redesignTokens';
import { useTheme } from '@/theme/ThemeProvider';

import { HabitCard } from './HabitCard';

/**
 * The comeback card (§6.2, `ReTodayComeback`): one habit in place of the list, and the
 * others under a fold. Whether the fold is open is a view toggle with no rule behind it.
 */
export function ComebackCard({
  card,
  onOpen,
  onRecord,
  onRecordOffered,
  onSwap,
}: {
  card: Comeback;
  /** A habit card itself: Habit Detail. */
  onOpen: (habitId: string) => void;
  /** `+` on a folded habit. */
  onRecord: (habitId: string) => void;
  /** `+` on the offered habit. */
  onRecordOffered: () => void;
  onSwap: () => void;
}) {
  const { redesign } = useTheme();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;

  const line = (row: TodayHabitRow, first: boolean, onPress: () => void, ownFloor?: string | null) => (
    <HabitCard
      key={row.habit.id}
      row={row}
      first={first}
      ownFloor={ownFloor}
      accessibilityLabel={`${row.habit.name} ${SHEET_COPY.record}`}
      onOpen={() => onOpen(row.habit.id)}
      onPress={onPress}
    />
  );

  return (
    <>
      <View style={[styles.card, { backgroundColor: redesign.accentTint, borderColor: redesign.accent }]}>
        <Text style={[TYPE.title, { color: redesign.accentInk }]}>{COMEBACK_COPY.title}</Text>
        <Text style={[TYPE.body, { color: redesign.text }]}>{card.keptLine}</Text>
        <Text style={[TYPE.bodyStrong, { color: redesign.text }]}>{COMEBACK_COPY.ask}</Text>
        <Card style={styles.list}>{line(card.row, true, onRecordOffered, card.ownFloor)}</Card>
        {card.rest.length > 0 && <Button label={COMEBACK_COPY.swap} variant="text" onPress={onSwap} />}
      </View>

      {card.rest.length > 0 && (
        <Card style={styles.list}>
          <Pressable
            onPress={() => setOpen((current) => !current)}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityHint={open ? TODAY_COPY.foldClose : TODAY_COPY.foldOpen}
            style={styles.fold}
          >
            <Text style={[TYPE.body, styles.bold, { color: redesign.muted }]}>{card.restLabel}</Text>
            <Text numberOfLines={1} style={[TYPE.body, styles.icons]}>
              {card.rest.map((row) => row.icon).join(' ')}
            </Text>
            <Chevron size={24} strokeWidth={2} color={redesign.muted} />
          </Pressable>
          {open && card.rest.map((row) => line(row, false, () => onRecord(row.habit.id)))}
        </Card>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // `.rec.slim` — `padding:12px 14px; gap:8px`.
  card: { borderWidth: 2, borderRadius: RADIUS.lg, paddingVertical: 12, paddingHorizontal: 14, gap: 8 },
  // `.hlist` — `padding:0 12px`.
  list: { paddingVertical: 0, paddingHorizontal: SPACE.md },
  fold: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm },
  bold: { fontWeight: '700' },
  icons: { flex: 1, textAlign: 'right' },
});
