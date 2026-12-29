-- Run once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists meals (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  ts bigint not null,
  data jsonb not null
);
create index if not exists meals_user_ts on meals (user_id, ts desc);

create table if not exists settings (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  goal int,
  pgoal int,
  profile jsonb
);

alter table meals enable row level security;
alter table settings enable row level security;

drop policy if exists "own meals" on meals;
create policy "own meals" on meals for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "own settings" on settings;
create policy "own settings" on settings for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Let signed-in users reach these tables through the API (row-level security still limits them to their own rows)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.meals, public.settings to authenticated;

-- Calculator answers (sex, age, height, weight, activity, goal). Safe to run on an existing project:
alter table public.settings add column if not exists profile jsonb;
