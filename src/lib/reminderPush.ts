import type { ReminderSubscription } from '@/models';

/**
 * Whether this browser can receive reminders (ADR-0012).
 *
 * - `off`: no web push here, or no VAPID key in this build. Reminders are not offered.
 * - `needsHomeScreen`: an iPhone or iPad outside the installed PWA. iOS gives push only
 *   to an app added to the home screen.
 * - `denied`: the user refused notifications, so only the browser's settings can allow them.
 */
export type ReminderPushStatus = 'ready' | 'off' | 'needsHomeScreen' | 'denied';

/** The one place that touches the browser's push APIs. Hooks know only this shape. */
export interface ReminderPush {
  status(): ReminderPushStatus;
  /**
   * Asks for permission when it was never asked, then subscribes this browser. `null` when
   * the user did not allow it. Must run in a tap: browsers ignore the request otherwise.
   */
  subscribe(): Promise<ReminderSubscription | null>;
}

const VAPID_PUBLIC_KEY = process.env.EXPO_PUBLIC_VAPID_PUBLIC_KEY;

function isIos(): boolean {
  // iPadOS calls itself a Mac. No Mac has a touch screen.
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export const browserReminderPush: ReminderPush = {
  status() {
    if (!VAPID_PUBLIC_KEY || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return 'off';
    }
    if (isIos() && !window.matchMedia('(display-mode: standalone)').matches) {
      return 'needsHomeScreen';
    }
    if (!('PushManager' in window) || !('Notification' in window)) return 'off';
    return Notification.permission === 'denied' ? 'denied' : 'ready';
  },

  async subscribe() {
    if ((await Notification.requestPermission()) !== 'granted') return null;
    const registration = await navigator.serviceWorker.ready;
    // Returns the existing subscription when this browser already has one.
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: VAPID_PUBLIC_KEY,
    });
    const { p256dh, auth } = subscription.toJSON().keys!;
    return { endpoint: subscription.endpoint, p256dh, auth };
  },
};
