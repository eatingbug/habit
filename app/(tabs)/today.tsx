import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronDown, ChevronRight, ChevronUp, Pencil } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Banner, Button, Card, Chip, HelpTip, RecordSheet, Sheet, SkipSheet } from '@/components/re';
import { AdjustmentCard } from '@/components/today/AdjustmentCard';
import { ComebackCard } from '@/components/today/ComebackCard';
import { EditEntrySheet } from '@/components/today/EditEntrySheet';
import { FreeLogSheet } from '@/components/today/FreeLogSheet';
import { HabitCard } from '@/components/today/HabitCard';
import { LogOverlay, TOAST_CLEARANCE } from '@/components/today/LogOverlay';
import {
  LOADING_NOTE,
  ORDER_COPY,
  RETRY_LABEL,
  SHEET_COPY,
  TODAY_COPY,
  TOOLTIPS,
} from '@/config/copy';
import { feedItemId, useToday, type TodayFeedItem } from '@/hooks/useToday';
import { RADIUS, SPACE, TAP_TARGET, TYPE } from '@/theme/redesignTokens';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Today — SPEC §6.2, the `ReToday*` artboards (#127). Redesign tokens and the shared
 * components in `src/components/re` only.
 *
 * The screen renders and decides nothing: every word, every count, which banner and
 * which sheet are `useToday`'s, and the toast and the celebration come through it from
 * `useQuickLog`. There are no component render tests (jest.config.js), so a judgment
 * written here would be one no test can reach.
 *
 * The one piece of state kept here is whether the "오늘 기록 N개" fold is open — a
 * view toggle with no rule behind it.
 */

export default function Today() {
  const { redesign } = useTheme();
  const router = useRouter();
  // Opened from 글 모음 (§6.4), the date a free log was written on. Absent: today.
  const { date } = useLocalSearchParams<{ date?: string }>();
  const view = useToday({ date });
  const { reload } = view;
  const [foldOpen, setFoldOpen] = useState(false);

  /**
   * Re-read on every return to this tab (#126). A tab stays mounted, so a log made on
   * the Dashboard or Habit Detail would otherwise not show here. The first focus is the
   * mount, whose load `useToday` already runs.
   */
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedBefore.current) reload();
      focusedBefore.current = true;
    }, [reload]),
  );

  const { sheet, yesterdayBanner, celebration, toast, backToToday } = view;

  return (
    <View style={[styles.fill, { backgroundColor: redesign.bg }]}>
      <ScrollView style={styles.fill} contentContainerStyle={[styles.page, view.orderEditor != null && styles.editingPage]}>
        <View style={styles.heading}>
          <View>
            <Text style={[TYPE.label, { color: redesign.muted }]}>{view.dateLabel}</Text>
            <Text style={[TYPE.display, { color: redesign.text }]} accessibilityRole="header">
              {TODAY_COPY.title}
            </Text>
          </View>
          {view.countChip != null && <Chip label={view.countChip} tone="count" style={styles.count} />}
        </View>
        {backToToday != null && (
          <Button label={backToToday.label} variant="soft" onPress={() => router.navigate(backToToday.href)} />
        )}
        {view.orderEditor != null && <Text style={[TYPE.body, { color: redesign.muted }]}>{ORDER_COPY.hint}</Text>}

        {/* A failed read is said here, once. Retry is the hook's (#51). */}
        {view.failure != null && (
          <Banner title={view.failure.message}>
            <Button label={RETRY_LABEL} variant="warn" onPress={view.failure.retry} />
          </Banner>
        )}

        {view.loading ? (
          <Text style={[TYPE.body, { color: redesign.muted }]}>{LOADING_NOTE}</Text>
        ) : (
          <>
            {view.comeback != null && (
              <ComebackCard
                card={view.comeback}
                onOpen={(id) => router.push(`/habit/${id}`)}
                onRecord={view.openRecord}
                onRecordOffered={view.openComeback}
                onSwap={view.swapComeback}
              />
            )}

            {view.adjustment != null && (
              <AdjustmentCard
                card={view.adjustment}
                onAccept={() =>
                  void view.acceptAdjustment().then((next) => {
                    if (next != null) router.push(next);
                  })
                }
                onKeep={() => void view.keepDesign()}
                onFillYesterday={view.fillAdjustedYesterday}
              />
            )}

            {yesterdayBanner != null && (
              <Pressable
                onPress={view.openYesterdayList}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.yesterday,
                  { backgroundColor: redesign.warnTint },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[TYPE.bodyStrong, styles.grow, { color: redesign.warnInk }]}>{yesterdayBanner.title}</Text>
                <Text style={[TYPE.body, styles.bold, { color: redesign.warnInk }]}>{TODAY_COPY.fill}</Text>
                <ChevronRight size={20} strokeWidth={2.5} color={redesign.warnInk} />
              </Pressable>
            )}

            {/* Not when the read failed: that would claim there are no habits (#51). */}
            {view.rows.length === 0 && view.failure == null && (
              <View style={styles.empty}>
                <Text style={styles.emptyEmoji}>{TODAY_COPY.emptyEmoji}</Text>
                <Text style={[TYPE.body, { color: redesign.text }]}>{TODAY_COPY.empty}</Text>
                <Button label={TODAY_COPY.emptyAction} variant="pri" onPress={() => router.push('/habit/new')} />
              </View>
            )}

            {view.rows.length > 0 && view.comeback == null && (
              <Card style={styles.list}>
                {view.rows.map((row, index) => (
                  <HabitCard
                    key={row.habit.id}
                    row={row}
                    first={index === 0}
                    accessibilityLabel={`${row.habit.name} ${SHEET_COPY.record}`}
                    onOpen={() => router.push(`/habit/${row.habit.id}`)}
                    onPress={() => view.openRecord(row.habit.id)}
                    order={view.orderEditor == null ? undefined : {
                      canMoveUp: view.orderEditor.canMoveUp(row.habit.id),
                      canMoveDown: view.orderEditor.canMoveDown(row.habit.id),
                      onMove: (direction) => view.moveHabit(row.habit.id, direction),
                    }}
                  />
                ))}
              </Card>
            )}

            {view.feed.length > 0 && (
              <View>
                <Pressable
                  onPress={() => setFoldOpen((open) => !open)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: foldOpen }}
                  accessibilityHint={foldOpen ? TODAY_COPY.foldClose : TODAY_COPY.foldOpen}
                  style={[styles.fold, { backgroundColor: redesign.surface, borderColor: redesign.edge }]}
                >
                  <Text style={[TYPE.body, styles.bold, { color: redesign.muted }]}>{view.foldLabel}</Text>
                  {foldOpen ? (
                    <ChevronUp size={24} strokeWidth={2} color={redesign.muted} />
                  ) : (
                    <ChevronDown size={24} strokeWidth={2} color={redesign.muted} />
                  )}
                </Pressable>
                {foldOpen &&
                  view.feed.map((item) => (
                    <FeedRow
                      key={feedItemId(item)}
                      item={item}
                      onPress={() => view.openFeedItem(feedItemId(item))}
                    />
                  ))}
              </View>
            )}

            {view.freeLogAvailable && (
              <Button
                label={TODAY_COPY.freeLogButton}
                icon={Pencil}
                variant="dash"
                block
                onPress={view.openFreeLog}
              />
            )}
            {view.orderEditor == null && view.failure == null && view.comeback == null && view.rows.length > 1 && (
              <Button label={ORDER_COPY.edit} variant="text" onPress={view.startOrderEdit} style={styles.order} />
            )}
          </>
        )}
      </ScrollView>

      {view.orderEditor != null && (
        <View style={[styles.orderBar, { backgroundColor: redesign.surface, borderColor: redesign.border }]}>
          {view.orderEditor.error != null && (
            <Text style={[TYPE.body, { color: redesign.critInk }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
              {view.orderEditor.error}
            </Text>
          )}
          <View style={styles.pair}>
            <Button label={ORDER_COPY.cancel} variant="soft" disabled={view.orderEditor.saving} onPress={view.cancelOrderEdit} style={styles.cell} />
            <Button
              label={view.orderEditor.saving ? ORDER_COPY.saving : view.orderEditor.error != null ? ORDER_COPY.retry : ORDER_COPY.save}
              variant="pri"
              disabled={!view.orderEditor.canSave}
              onPress={() => void view.saveOrder()}
              style={styles.cell}
            />
          </View>
        </View>
      )}

      <LogOverlay
        toast={toast}
        onUndo={() => void view.undoLast()}
        celebration={celebration}
        onDismissCelebration={view.dismissCelebration}
      />

      {sheet?.kind === 'record' && (
        <RecordSheet
          key={`${sheet.habit.id}:${sheet.day}`}
          onClose={view.closeSheet}
          title={sheet.title}
          sumLabel={sheet.sumLabel}
          isCount={sheet.isCount}
          unit={sheet.unit}
          defaultAmount={sheet.defaultAmount}
          timeLabel={sheet.timeLabel}
          skipLabel={sheet.skipLabel}
          resultLine={sheet.resultLine}
          onRecord={(amount, note) => view.recordFromSheet(amount, note)}
          onSkip={() => view.openSkip(sheet.habit.id, sheet.day)}
        />
      )}
      {sheet?.kind === 'skip' && (
        <SkipSheet
          key={`${sheet.habit.id}:${sheet.day}`}
          onClose={view.closeSheet}
          eyebrow={sheet.eyebrow}
          title={sheet.title}
          onPick={(reason, note) => view.skipFromSheet(reason, note)}
        />
      )}
      {sheet?.kind === 'yesterdayList' && (
        <Sheet visible onClose={view.closeSheet} eyebrow={sheet.eyebrow} title={sheet.title} titleAside={<HelpTip text={TOOLTIPS.yesterdayBanner} />}>
          {sheet.blanks.map((blank) => (
            <View key={blank.habit.id} style={styles.listRow}>
              <Text style={[TYPE.title, { color: redesign.text }]}>{blank.label}</Text>
              <View style={styles.pair}>
                <Button
                  label={TODAY_COPY.did}
                  onPress={() => view.openRecord(blank.habit.id, 'yesterday')}
                  style={styles.cell}
                />
                <Button
                  label={TODAY_COPY.didNot}
                  onPress={() => view.openSkip(blank.habit.id, 'yesterday')}
                  style={styles.cell}
                />
              </View>
            </View>
          ))}
        </Sheet>
      )}
      {(sheet?.kind === 'freeLog' || sheet?.kind === 'editFree') && (
        <FreeLogSheet
          key={sheet.kind === 'editFree' ? sheet.item.log.id : 'new'}
          onClose={view.closeSheet}
          log={sheet.kind === 'editFree' ? sheet.item.log : undefined}
          clock={sheet.clock}
          timeLabel={sheet.timeLabel}
          timeUsable={view.freeTimeUsable}
          onSubmit={view.submitFreeFromSheet}
          onDelete={view.removeFreeFromSheet}
        />
      )}
      {sheet?.kind === 'editEntry' && (
        <EditEntrySheet
          key={sheet.item.entry.id}
          sheet={sheet}
          onClose={view.closeSheet}
          edited={view.editedEntry}
          onSave={view.saveEntryFromSheet}
          onDelete={view.removeEntryFromSheet}
        />
      )}
    </View>
  );
}

/** One row under the open fold — a control that opens the row's edit sheet. */
function FeedRow({ item, onPress }: { item: TodayFeedItem; onPress: () => void }) {
  const { redesign } = useTheme();
  const note = item.kind === 'habit' ? item.entry.note : undefined;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${item.time} ${item.title} ${item.summary}`}
      style={({ pressed }) => [
        styles.feedRow,
        { borderBottomColor: redesign.border },
        pressed && { backgroundColor: redesign.surface2 },
      ]}
    >
      <Text style={[TYPE.label, styles.time, { color: redesign.muted }]}>{item.time}</Text>
      <View style={styles.grow}>
        <Text style={[TYPE.bodyStrong, { color: redesign.text }]}>{item.title}</Text>
        <Text style={[TYPE.body, { color: redesign.muted }]}>{item.summary}</Text>
        {note != null && <Text style={[TYPE.label, { color: redesign.muted }]}>{note}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.sm },
  count: { alignSelf: 'center' },
  // `.nudge` — `min-height:44px; padding:8px 14px`, a `warn` tint row that is one button.
  yesterday: {
    minHeight: TAP_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.xs,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
  },
  // `.hlist` — the habit lines in one card, `padding:0 12px`.
  list: { paddingVertical: 0, paddingHorizontal: SPACE.md },
  order: { alignSelf: 'center' },
  editingPage: { paddingBottom: TOAST_CLEARANCE + 180 },
  orderBar: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: SPACE.md, gap: SPACE.sm, borderTopWidth: 1 },
  // `.page` — `padding:24px var(--space-xl) 28px; gap:var(--space-md)`.
  page: { paddingTop: 24, paddingHorizontal: SPACE.xl, paddingBottom: TOAST_CLEARANCE, gap: SPACE.md },
  pair: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1 },
  empty: { alignItems: 'center', gap: 12, paddingVertical: 32 },
  emptyEmoji: { fontSize: 56, lineHeight: 64 },
  // `.fold` — `min-height:56px; padding:0 16px; border:2px solid var(--edge)`.
  fold: {
    minHeight: 56,
    paddingHorizontal: 16,
    borderWidth: 2,
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bold: { fontWeight: '700' },
  listRow: { gap: 8 },
  feedRow: {
    minHeight: TAP_TARGET,
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
  },
  time: { width: 48, paddingTop: 3, fontVariant: ['tabular-nums'] },
  grow: { flex: 1 },
});
