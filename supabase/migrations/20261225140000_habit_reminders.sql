-- #187: 습관 알림 — 설정, 푸시 구독, 보낸 기록. ADR-0011, ADR-0012.

-- ---------------------------------------------------------------------------
-- habits — 알림 설정. 둘 다 null이면 알림이 꺼진 상태다.
-- ---------------------------------------------------------------------------
alter table public.habits
  add column reminder_time text check (reminder_time ~ '^([01][0-9]|2[0-3]):[0-5]0$'),
  add column reminder_time_zone text,
  add constraint habits_reminder_both_or_neither
    check ((reminder_time is null) = (reminder_time_zone is null));

comment on column public.habits.reminder_time is
  '알림 시각. 24시간제 HH:MM이고 분은 10의 배수다.';
comment on column public.habits.reminder_time_zone is
  '알림 시각을 읽는 시간대. IANA 이름이다(예: Asia/Seoul).';

-- ---------------------------------------------------------------------------
-- push_subscriptions — 기기(브라우저)마다 한 행.
--
-- 쓰기는 save_push_subscription만 한다. 한 브라우저에서 계정을 바꾸면 endpoint는 같고
-- 주인만 달라진다. RLS는 남의 행을 고치지 못하게 하므로 직접 insert하면 유일 제약에
-- 걸린다. 그대로 두면 이전 계정의 알림이 이 브라우저로 계속 간다.
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  endpoint   text        primary key check (endpoint like 'https://%'),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  p256dh     text        not null,
  auth       text        not null,
  created_at timestamptz not null default now()
);

create index push_subscriptions_owner_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

create policy push_subscriptions_owner_select on public.push_subscriptions
  for select to authenticated using (auth.uid() = user_id);
create policy push_subscriptions_owner_delete on public.push_subscriptions
  for delete to authenticated using (auth.uid() = user_id);

-- 이 브라우저의 구독을 호출한 사용자의 것으로 저장한다. endpoint는 푸시 서비스가 만든
-- 추측할 수 없는 주소라서, 그 값을 아는 쪽을 그 브라우저로 본다.
create function public.save_push_subscription(endpoint text, p256dh text, auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  insert into public.push_subscriptions as s (endpoint, user_id, p256dh, auth)
  values ($1, auth.uid(), $2, $3)
  on conflict on constraint push_subscriptions_pkey do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

revoke all on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- reminder_deliveries — 보낸 알림. 습관 하나에 하루 한 번만 보내기 위한 기록이다.
-- 클라이언트 롤에는 정책도 권한도 없다. 발송하는 Edge Function만 쓴다.
-- ---------------------------------------------------------------------------
create table public.reminder_deliveries (
  habit_id   uuid        not null references public.habits (id) on delete cascade,
  local_date date        not null,
  sent_at    timestamptz not null default now(),
  primary key (habit_id, local_date)
);

alter table public.reminder_deliveries enable row level security;

-- 회수한 뒤 부여한다. default ACL이 무엇이든 끝 상태가 같다 (20260914130000).
revoke all on public.push_subscriptions, public.reminder_deliveries from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;

grant select on public.habits, public.habit_entries to service_role;
grant select, delete on public.push_subscriptions to service_role;
grant select, insert on public.reminder_deliveries to service_role;
