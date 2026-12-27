-- #203: 최소량을 올리기 전의 최소량. 지난 날은 그때의 최소량으로 계산한다. ADR-0014.
alter table public.habits
  add column past_floors jsonb not null default '[]'::jsonb
    check (jsonb_typeof(past_floors) = 'array');

comment on column public.habits.past_floors is
  'PastFloor[] — { until, floor }. until ASC, append-only.';
