import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/re';
import { ADJUSTMENT_COPY } from '@/config/copy';
import type { AdjustmentCard as Card } from '@/hooks/useToday';
import { RADIUS, TYPE } from '@/theme/redesignTokens';
import { useTheme } from '@/theme/ThemeProvider';

/** `.rec` — the adjustment Today offers after two misses in a row (§6.2, `ReTodayAdjust`). */
export function AdjustmentCard({
  card,
  onAccept,
  onKeep,
  onFillYesterday,
}: {
  card: Card;
  onAccept: () => void;
  onKeep: () => void;
  onFillYesterday: () => void;
}) {
  const { redesign } = useTheme();

  return (
    <View style={[styles.card, { backgroundColor: redesign.accentTint, borderColor: redesign.accent }]}>
      <Text style={[TYPE.bodyStrong, { color: redesign.accentInk }]}>{card.title}</Text>
      <Text style={[TYPE.body, { color: redesign.text }]}>{card.body}</Text>
      <Button label={card.acceptLabel} variant="pri" block disabled={card.busy} onPress={onAccept} />
      <View style={styles.pair}>
        <Button label={ADJUSTMENT_COPY.keep} disabled={card.busy} onPress={onKeep} style={styles.cell} />
        {card.canFillYesterday && (
          <Button
            label={ADJUSTMENT_COPY.didYesterday}
            disabled={card.busy}
            onPress={onFillYesterday}
            style={styles.cell}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // `.rec` — `border:2px; border-radius:var(--r-lg); padding:16px; gap:10px`.
  card: { borderWidth: 2, borderRadius: RADIUS.lg, padding: 16, gap: 10 },
  pair: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1 },
});
