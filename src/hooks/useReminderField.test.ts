import { act, renderHook } from '@testing-library/react-native';
import { createElement, type ComponentProps, type ReactNode } from 'react';

import { REMINDER_COPY } from '@/config/copy';
import { RepositoryProvider } from '@/context/RepositoryContext';
import { LocalRepository, MemoryKV } from '@/data';
import { deviceTimeZone } from '@/lib/device';
import type { ReminderPush, ReminderPushStatus } from '@/lib/reminderPush';
import type { Reminder } from '@/models';

import { useNewHabit } from './useNewHabit';
import { useReminderField } from './useReminderField';

/** The hook seam, with a fake browser: what it subscribes and saves is read from the store. */

const PHONE = { endpoint: 'https://push.example/phone', p256dh: 'key', auth: 'secret' };

/** A browser in `status`; `answer` is what the user picks when asked for permission. */
function browser(status: ReminderPushStatus = 'ready', answer: 'allow' | 'deny' | 'dismiss' = 'allow') {
  const push = {
    asked: 0,
    status: () => status,
    subscribe: async () => {
      push.asked += 1;
      if (answer === 'deny') status = 'denied';
      return answer === 'allow' ? PHONE : null;
    },
  } satisfies ReminderPush & { asked: number };
  return push;
}

function store() {
  const kv = new MemoryKV();
  const repository = new LocalRepository(kv);
  return {
    repository,
    subscriptions: async () => JSON.parse((await kv.get('habiquest:reminder-subscriptions')) ?? '[]'),
    wrapper({ children }: { children: ReactNode }) {
      const props = { repository } as unknown as ComponentProps<typeof RepositoryProvider>;
      return createElement(RepositoryProvider, props, children);
    },
  };
}

function field(push: ReminderPush, initial?: Reminder, at = store()) {
  const { result } = renderHook(() => useReminderField(initial, push), { wrapper: at.wrapper });
  return { result, at };
}

describe('useReminderField', () => {
  it('starts off, and turning it on subscribes this browser', async () => {
    const { result, at } = field(browser());
    expect(result.current).toMatchObject({ visible: true, on: false, value: undefined, note: null });

    await act(() => result.current.toggle());

    expect(result.current.on).toBe(true);
    expect(result.current.value).toEqual({ time: '21:00', timeZone: deviceTimeZone() });
    expect(await at.subscriptions()).toEqual([PHONE]);
  });

  it('takes a ten-minute time and ignores any other', async () => {
    const { result } = field(browser());
    await act(() => result.current.toggle());

    act(() => result.current.setTime('07:20'));
    for (const bad of ['07:25', '24:00', '7:20', '']) act(() => result.current.setTime(bad));

    expect(result.current.value?.time).toBe('07:20');
  });

  it('turning it off clears the value but keeps the time for the next turn on', async () => {
    const { result } = field(browser(), { time: '07:20', timeZone: 'Europe/Paris' });

    await act(() => result.current.toggle());
    expect(result.current.value).toBeUndefined();
    expect(result.current.time).toBe('07:20');
  });

  it('keeps the stored time zone until the time changes', () => {
    const { result } = field(browser(), { time: '07:20', timeZone: 'Pacific/Apia' });
    expect(result.current.value?.timeZone).toBe('Pacific/Apia');

    act(() => result.current.setTime('07:30'));
    expect(result.current.value).toEqual({ time: '07:30', timeZone: deviceTimeZone() });
  });

  it('stays off and says so when permission is refused', async () => {
    const { result, at } = field(browser('ready', 'deny'));
    await act(() => result.current.toggle());

    expect(result.current).toMatchObject({ on: false, note: REMINDER_COPY.denied });
    expect(await at.subscriptions()).toEqual([]);
  });

  it('stays off without a note when the request is only dismissed', async () => {
    const { result } = field(browser('ready', 'dismiss'));
    await act(() => result.current.toggle());
    expect(result.current).toMatchObject({ on: false, note: null, busy: false });
  });

  it.each([
    ['needsHomeScreen', REMINDER_COPY.needsHomeScreen],
    ['denied', REMINDER_COPY.denied],
  ] as const)('%s: explains and never asks for permission', async (status, note) => {
    const push = browser(status);
    const { result } = field(push);
    expect(result.current).toMatchObject({ visible: true, note });

    await act(() => result.current.toggle());
    expect(result.current.on).toBe(false);
    expect(push.asked).toBe(0);
  });

  it('is hidden without web push, unless a reminder from another device can be turned off', async () => {
    expect(field(browser('off')).result.current.visible).toBe(false);
    expect(field(browser('off'), { time: '21:00', timeZone: 'UTC' }).result.current.visible).toBe(true);
  });

  it('stays off and offers a retry when the subscription cannot be saved', async () => {
    const at = store();
    const save = jest.spyOn(at.repository, 'saveReminderSubscription').mockRejectedValueOnce(new Error('network'));
    const { result } = field(browser(), undefined, at);

    await act(() => result.current.toggle());
    expect(result.current).toMatchObject({ on: false, note: REMINDER_COPY.failed, busy: false });

    await act(() => result.current.toggle());
    expect(result.current).toMatchObject({ on: true, note: null });
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe('useNewHabit — 알림', () => {
  it('saves the reminder with the habit, and no key at all when it is off', async () => {
    const at = store();
    const { result } = renderHook(() => useNewHabit({ push: browser() }), { wrapper: at.wrapper });
    act(() => {
      result.current.setName('명상');
      result.current.setKind('binary');
    });
    await act(async () => void (await result.current.submit()));
    await act(() => result.current.reminder.toggle());
    act(() => result.current.reminder.setTime('06:30'));
    await act(async () => void (await result.current.submit()));

    const [without, withReminder] = await at.repository.getHabits();
    expect('reminder' in without).toBe(false);
    expect(withReminder.reminder).toEqual({ time: '06:30', timeZone: deviceTimeZone() });
  });
});
