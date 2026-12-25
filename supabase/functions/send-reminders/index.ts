/**
 * 습관 알림 발송 (#187, ADR-0012). pg_cron이 10분마다 부른다.
 *
 * 무엇을 보낼지는 `dueReminders` 한 곳에서만 정한다. 이 파일은 읽고, 보내고, 기록한다.
 * `deno.json`의 상대 경로 항목은 `src/`의 확장자 없는 import를 Deno가 찾게 한다.
 */
import { Buffer } from 'node:buffer';
import { createECDH } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';

import { reminderBody } from '../../../src/config/reminderCopy.ts';
import { fromHabitRow, readAllPages, type HabitRow } from '../../../src/data/SupabaseRepository.ts';
import { dueReminders, type ReminderDay } from '../../../src/domain/reminders.ts';

type OwnedHabitRow = HabitRow & { user_id: string };
type SubscriptionRow = { endpoint: string; p256dh: string; auth: string };

/** 푸시 서비스가 문제를 알릴 때 연락할 곳. VAPID 규격이 요구한다. */
const VAPID_SUBJECT = 'https://habit-ochre-zeta.vercel.app';
/** 꺼진 휴대폰에 푸시 서비스가 알림을 들고 있는 시간. 발송 판정의 1시간과 같다. */
const TTL_SECONDS = 60 * 60;

const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')!).default,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

/**
 * 발송에 서명하는 키. 비공개 키는 Vault에만 있고, 처음 부를 때 한 번 정해진다. 새로 만든
 * 키는 Vault에 키가 없을 때만 저장되고, 이미 있으면 버려진다.
 */
async function vapidDetails() {
  const { data: privateKey, error } = await db.rpc('reminder_vapid_private_key', {
    candidate: generateVAPIDKeys().privateKey,
  });
  if (error) throw error;
  const pair = createECDH('prime256v1');
  // Supabase의 Deno는 여기서 문자열을 받지 않는다.
  pair.setPrivateKey(Buffer.from(privateKey, 'base64url'));
  return { subject: VAPID_SUBJECT, publicKey: pair.getPublicKey('base64url'), privateKey };
}

/** 이 습관에 지금 보낼 알림. 시간대 이름이 잘못된 습관 하나가 다른 습관을 막지 않는다. */
function dueOf(row: OwnedHabitRow, closed: ReminderDay[], now: Date): ReminderDay | undefined {
  try {
    return dueReminders([fromHabitRow(row)], closed, [], now)[0];
  } catch (error) {
    console.error(`habit ${row.id}: ${error}`);
    return undefined;
  }
}

/** 한 기기에 보낸다. 끊긴 구독이면 지운다. 보냈으면 `true`. */
async function push(
  subscription: SubscriptionRow,
  payload: string,
  vapid: Awaited<ReturnType<typeof vapidDetails>>,
): Promise<boolean> {
  const { endpoint, p256dh, auth } = subscription;
  const request = generateRequestDetails({ endpoint, keys: { p256dh, auth } }, payload, {
    vapidDetails: vapid,
    TTL: TTL_SECONDS,
    urgency: 'high',
  });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    signal: AbortSignal.timeout(10_000),
  });
  await response.body?.cancel();
  if (response.status === 404 || response.status === 410) {
    const { error } = await db.from('push_subscriptions').delete().eq('endpoint', endpoint);
    if (error) throw error;
  } else if (!response.ok) {
    console.error(`push service ${new URL(endpoint).host}: ${response.status}`);
  }
  return response.ok;
}

async function remind(
  row: OwnedHabitRow,
  now: Date,
  vapid: Awaited<ReturnType<typeof vapidDetails>>,
): Promise<boolean> {
  const candidate = dueOf(row, [], now);
  if (candidate == null) return false;

  const onThatDay = (table: string) =>
    db.from(table).select('habit_id').eq('habit_id', row.id).eq('local_date', candidate.date).limit(1);
  const [entries, deliveries, subscriptions] = await Promise.all([
    onThatDay('habit_entries'),
    onThatDay('reminder_deliveries'),
    db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', row.user_id),
  ]);
  const failed = entries.error ?? deliveries.error ?? subscriptions.error;
  if (failed) throw failed;

  const closed = [...entries.data!, ...deliveries.data!].map(() => candidate);
  if (dueOf(row, closed, now) == null) return false;

  const payload = JSON.stringify({ title: row.name, body: reminderBody(fromHabitRow(row)), tag: row.id });
  const results = await Promise.allSettled(
    (subscriptions.data as SubscriptionRow[]).map((subscription) => push(subscription, payload, vapid)),
  );
  for (const result of results) if (result.status === 'rejected') console.error(result.reason);
  if (!results.some((result) => result.status === 'fulfilled' && result.value)) return false;

  const { error } = await db
    .from('reminder_deliveries')
    .insert({ habit_id: row.id, local_date: candidate.date });
  if (error) throw error;
  return true;
}

Deno.serve(async (request) => {
  const { data: trusted, error } = await db.rpc('is_reminder_cron_secret', {
    candidate: request.headers.get('x-cron-secret') ?? '',
  });
  if (error) throw error;
  if (trusted !== true) return new Response('Unauthorized', { status: 401 });

  const now = new Date();
  const vapid = await vapidDetails();
  const habits = await readAllPages<OwnedHabitRow>('sendReminders', (from, to) =>
    db.from('habits').select('*').not('reminder_time', 'is', null).order('id').range(from, to),
  );
  const results = await Promise.allSettled(habits.map((row) => remind(row, now, vapid)));
  for (const result of results) if (result.status === 'rejected') console.error(result.reason);

  return Response.json({
    publicKey: vapid.publicKey,
    sent: results.filter((result) => result.status === 'fulfilled' && result.value).length,
    failed: results.filter((result) => result.status === 'rejected').length,
  });
});
