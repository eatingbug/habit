import { useState } from 'react';

import { REMINDER_COPY } from '@/config/copy';
import { useRepository } from '@/context/RepositoryContext';
import { deviceTimeZone } from '@/lib/device';
import { browserReminderPush, type ReminderPush } from '@/lib/reminderPush';
import type { Reminder } from '@/models';

/**
 * The 알림 field of the New habit form and the design edit sheet (#187, ADR-0011).
 *
 * The field only holds a value; the form it sits in saves it with the habit. The one
 * thing written here is this browser's push subscription, because the permission request
 * has to happen in the tap that turns the switch on.
 */
export interface ReminderFieldView {
  /** `false` where web push does not exist and no reminder is set: the field is not drawn. */
  visible: boolean;
  on: boolean;
  /** 'HH:MM' — the chosen time, or the one the switch will turn on with. */
  time: string;
  /** Why this browser cannot receive reminders, or that turning on failed. */
  note: string | null;
  /** The permission request is open or the subscription is being saved. */
  busy: boolean;
  /** What the form saves. `undefined` ⇒ reminders are off. */
  value: Reminder | undefined;
  toggle(): Promise<void>;
  /** Ignores anything that is not 'HH:MM' on a ten-minute step. */
  setTime(next: string): void;
}

const DEFAULT_TIME = '21:00';
const TIME = /^([01]\d|2[0-3]):[0-5]0$/;

export function useReminderField(
  initial?: Reminder,
  push: ReminderPush = browserReminderPush,
): ReminderFieldView {
  const repository = useRepository();
  const [value, setValue] = useState(initial);
  const [time, setTimeValue] = useState(initial?.time ?? DEFAULT_TIME);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // State, not a read during render: the answer changes when the user answers the request.
  const [status, setStatus] = useState(() => push.status());


  async function toggle() {
    if (busy) return;
    setFailed(false);
    if (value != null) {
      setValue(undefined);
      return;
    }
    if (status !== 'ready') return;

    setBusy(true);
    try {
      const subscription = await push.subscribe();
      if (subscription == null) {
        setStatus(push.status());
        return;
      }
      await repository.saveReminderSubscription(subscription);
      setValue({ time, timeZone: deviceTimeZone() });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return {
    visible: status !== 'off' || value != null,
    on: value != null,
    time,
    note:
      status === 'denied'
        ? REMINDER_COPY.denied
        : status === 'needsHomeScreen'
          ? REMINDER_COPY.needsHomeScreen
          : failed
            ? REMINDER_COPY.failed
            : null,
    busy,
    value,
    toggle,
    setTime(next) {
      if (!TIME.test(next)) return;
      setTimeValue(next);
      if (value != null) setValue({ time: next, timeZone: deviceTimeZone() });
    },
  };
}
