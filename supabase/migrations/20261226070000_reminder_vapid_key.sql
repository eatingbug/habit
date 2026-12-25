-- #187: 알림 발송에 서명하는 비공개 키를 Vault에 둔다. ADR-0012.
--
-- 키는 send-reminders가 만든다. Postgres에는 P-256 키를 만드는 함수가 없다. 이미 있는
-- 키는 바꾸지 않는다: 키가 바뀌면 저장된 푸시 구독이 모두 쓸모없어진다.
create function public.reminder_vapid_private_key(candidate text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 두 호출이 겹쳐도 키는 하나만 저장된다.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('reminder_vapid_private_key'));
  if not exists (select 1 from vault.secrets where name = 'reminder_vapid_private_key') then
    perform vault.create_secret(candidate, 'reminder_vapid_private_key');
  end if;
  return (
    select decrypted_secret from vault.decrypted_secrets
    where name = 'reminder_vapid_private_key'
  );
end;
$$;

revoke all on function public.reminder_vapid_private_key(text) from public, anon, authenticated;
grant execute on function public.reminder_vapid_private_key(text) to service_role;
