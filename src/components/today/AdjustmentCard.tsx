import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/re';
import { ADJUSTMENT_COPY } from '@/config/copy';
import type { AdjustmentCard as Card } from '@/hooks/useToday';
import { RADIUS, TAP_TARGET, TYPE } from '@/theme/redesignTokens';
import { useTheme } from '@/theme/ThemeProvider';

/** `.rec` — the adjustment Today offers: `ReTodayAdjust` after misses, `ReTodayRaise` after a good week (§6.2). */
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
      <View>
        <Text style={[TYPE.bodyStrong, { color: redesign.accentInk }]}>{card.title}</Text>
        <Text style={[TYPE.body, { color: redesign.text }]}>{card.body}</Text>
      </View>
      <View style={styles.answers}>
        <Button label={card.acceptLabel} variant="pri" disabled={card.busy} onPress={onAccept} style={styles.cell} />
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
  // `.rec.slim` — `padding:12px 14px; gap:8px`, the answers on one row.
  card: { borderWidth: 2, borderRadius: RADIUS.lg, paddingVertical: 12, paddingHorizontal: 14, gap: 8 },
  answers: { flexDirection: 'row', gap: 8 },
  cell: { flexGrow: 1, minHeight: TAP_TARGET, paddingHorizontal: 8 },
});
