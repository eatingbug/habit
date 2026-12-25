-- #187: 10분마다 send-reminders Edge Function을 부른다. ADR-0012.
--
-- 적용하기 전에 Vault에 project_url이 있어야 한다. 값은 프로젝트마다 다르므로 파일에
-- 두지 않는다. 없으면 이 마이그레이션은 실패한다:
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'project_url') then
    raise exception 'Vault secret project_url is missing';
  end if;
end;
$$;

-- 함수를 부를 때 쓰는 비밀 값. DB가 만들고 DB 밖에 적지 않는다. 프로젝트의 secret key를
-- 쓰지 않는 이유: pg_net은 보낼 때까지 헤더를 테이블에 평문으로 둔다. 이 값으로는 알림
-- 발송을 한 번 더 확인하게 하는 것 말고는 할 수 있는 일이 없다.
select vault.create_secret(
  encode(extensions.gen_random_bytes(32), 'hex'),
  'reminder_cron_secret'
);

create function public.is_reminder_cron_secret(candidate text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'reminder_cron_secret' and decrypted_secret = candidate
  );
$$;

revoke all on function public.is_reminder_cron_secret(text) from public, anon, authenticated;
grant execute on function public.is_reminder_cron_secret(text) to service_role;

select cron.schedule(
  'send-reminders',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
      || '/functions/v1/send-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);
