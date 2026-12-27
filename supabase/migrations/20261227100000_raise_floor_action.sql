-- #205: 회고 기록에 최소량 올리기(raise_floor)를 허용한다.
alter table public.reflection_sessions
  drop constraint reflection_sessions_suggested_action_check,
  drop constraint reflection_sessions_chosen_action_check,
  add constraint reflection_sessions_suggested_action_check check (suggested_action in ('adjust_cue', 'lower_floor', 'raise_floor', 'raise_target', 'fill_cue', 'fill_identity', 'pause', 'archive', 'keep')),
  add constraint reflection_sessions_chosen_action_check check (chosen_action in ('adjust_cue', 'lower_floor', 'raise_floor', 'raise_target', 'fill_cue', 'fill_identity', 'pause', 'archive', 'keep'));
