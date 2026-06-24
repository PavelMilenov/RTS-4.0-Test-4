create extension if not exists "pgcrypto";

create type app_role as enum ('admin', 'player');
create type battle_status as enum ('active', 'resolved');
create type message_channel as enum ('politics', 'global_events');

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role app_role not null default 'player',
  nation_id uuid,
  created_at timestamptz not null default now()
);

create table nations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text not null,
  description text,
  player_profile_id uuid references profiles(id) on delete set null,
  is_destroyed boolean not null default false,
  created_at timestamptz not null default now()
);

alter table profiles
  add constraint profiles_nation_id_fkey foreign key (nation_id) references nations(id) on delete set null;

create table nation_stats (
  nation_id uuid primary key references nations(id) on delete cascade,
  fuel integer not null default 0,
  manpower integer not null default 0,
  industry integer not null default 0,
  money integer not null default 0,
  bp integer not null default 0,
  rp integer not null default 0,
  gold integer not null default 0,
  currency integer not null default 0,
  morale integer not null default 50,
  tile_count integer not null default 0,
  cities integer not null default 0,
  capitals integer not null default 0,
  warehouses integer not null default 0,
  fortifications integer not null default 0,
  raw_private_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table nation_puppets (
  id uuid primary key default gen_random_uuid(),
  puppeteer_nation_id uuid not null references nations(id) on delete cascade,
  puppet_nation_id uuid not null references nations(id) on delete cascade,
  active boolean not null default true,
  notes text,
  shared_login_note text,
  created_at timestamptz not null default now(),
  unique (puppeteer_nation_id, puppet_nation_id)
);

create table tiles (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  x numeric not null check (x >= 0 and x <= 100),
  y numeric not null check (y >= 0 and y <= 100),
  polygon jsonb,
  owner_nation_id uuid references nations(id) on delete set null,
  terrain_type text not null default 'plains',
  resource_type text not null default 'none',
  icons text[] not null default '{}',
  notes text,
  created_at timestamptz not null default now()
);

create table tile_edges (
  id uuid primary key default gen_random_uuid(),
  tile_a_id uuid not null references tiles(id) on delete cascade,
  tile_b_id uuid not null references tiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (tile_a_id <> tile_b_id),
  unique (tile_a_id, tile_b_id)
);

create table units (
  id uuid primary key default gen_random_uuid(),
  nation_id uuid not null references nations(id) on delete cascade,
  tile_id uuid not null references tiles(id) on delete cascade,
  kind text not null default 'army',
  strength integer not null default 1,
  fuel integer not null default 3,
  immobile boolean not null default false,
  vehicle_composition jsonb not null default '{"light": 1}'::jsonb,
  is_cargo_ship boolean not null default false,
  cargo_ship jsonb,
  created_at timestamptz not null default now()
);

create table stat_import_audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_profile_id uuid references profiles(id) on delete set null,
  nation_id uuid references nations(id) on delete cascade,
  before_summary jsonb not null default '{}'::jsonb,
  after_summary jsonb not null default '{}'::jsonb,
  warnings text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table active_battles (
  id uuid primary key default gen_random_uuid(),
  tile_id uuid not null references tiles(id) on delete cascade,
  attacker_unit_id uuid not null references units(id) on delete cascade,
  defender_unit_id uuid not null references units(id) on delete cascade,
  status battle_status not null default 'active',
  winner_nation_id uuid references nations(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table tech_trees (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  ideology text not null,
  color text not null default '#22c55e'
);

create table tech_cards (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null references tech_trees(id) on delete cascade,
  era text not null,
  category text not null,
  name text not null,
  preset text not null,
  cost_bp integer not null default 0,
  cost_rp integer not null default 0,
  cost_gold integer not null default 0,
  cost_fuel integer not null default 0,
  origin_country text,
  fictional_inspiration text,
  special_features text,
  stats jsonb not null default '{}'::jsonb,
  prerequisites uuid[] not null default '{}',
  x numeric not null default 0,
  y numeric not null default 0,
  reviewed boolean not null default false,
  unclear boolean not null default false,
  reference_image text
);

create table nation_research (
  nation_id uuid not null references nations(id) on delete cascade,
  tech_card_id uuid not null references tech_cards(id) on delete cascade,
  researched_at timestamptz not null default now(),
  primary key (nation_id, tech_card_id)
);

create table vehicle_build_requests (
  id uuid primary key default gen_random_uuid(),
  nation_id uuid not null references nations(id) on delete cascade,
  tech_card_id uuid references tech_cards(id) on delete set null,
  name text not null,
  quantity integer not null default 1,
  status text not null default 'pending',
  request_type text not null default 'vehicle',
  tile_id uuid references tiles(id) on delete set null,
  structure_type text,
  vehicle_composition jsonb not null default '{}'::jsonb,
  admin_note text,
  created_at timestamptz not null default now()
);

create table artillery_fire_orders (
  id uuid primary key default gen_random_uuid(),
  attacker_unit_id uuid not null references units(id) on delete cascade,
  target_tile_id uuid not null references tiles(id) on delete cascade,
  range_tiles integer not null default 1,
  damage_percent numeric not null default 1,
  reload_until timestamptz,
  status text not null default 'fired',
  created_at timestamptz not null default now()
);

create table channel_messages (
  id uuid primary key default gen_random_uuid(),
  channel message_channel not null,
  body text not null,
  profile_id uuid references profiles(id) on delete set null,
  nation_id uuid references nations(id) on delete set null,
  created_at timestamptz not null default now()
);

create or replace function append_tile_icon(target_tile_id uuid, icon_name text)
returns void
language sql
security definer
as $$
  update tiles
  set icons = case when icon_name = any(icons) then icons else array_append(icons, icon_name) end
  where id = target_tile_id;
$$;

create or replace function current_profile_role()
returns app_role
language sql
stable
security definer
as $$
  select role from profiles where id = auth.uid();
$$;

alter table profiles enable row level security;
alter table nations enable row level security;
alter table nation_stats enable row level security;
alter table tiles enable row level security;
alter table tile_edges enable row level security;
alter table units enable row level security;
alter table active_battles enable row level security;
alter table channel_messages enable row level security;
alter table nation_puppets enable row level security;
alter table tech_trees enable row level security;
alter table tech_cards enable row level security;
alter table nation_research enable row level security;
alter table vehicle_build_requests enable row level security;
alter table artillery_fire_orders enable row level security;
alter table stat_import_audit_logs enable row level security;

create policy "profiles readable" on profiles for select using (auth.uid() is not null);
create policy "nations readable" on nations for select using (auth.uid() is not null);
create policy "map readable" on tiles for select using (auth.uid() is not null);
create policy "edges readable" on tile_edges for select using (auth.uid() is not null);
create policy "units readable" on units for select using (auth.uid() is not null);
create policy "battles readable" on active_battles for select using (auth.uid() is not null);
create policy "messages readable" on channel_messages for select using (auth.uid() is not null);
create policy "politics insert" on channel_messages
  for insert with check (auth.uid() = profile_id and channel = 'politics');

create policy "admin manages nations" on nations
  for all using (current_profile_role() = 'admin')
  with check (current_profile_role() = 'admin');
create policy "admin manages tiles" on tiles
  for all using (current_profile_role() = 'admin')
  with check (current_profile_role() = 'admin');
create policy "admin manages edges" on tile_edges
  for all using (current_profile_role() = 'admin')
  with check (current_profile_role() = 'admin');
create policy "admin manages units" on units
  for all using (current_profile_role() = 'admin')
  with check (current_profile_role() = 'admin');
create policy "admin reads stats" on nation_stats
  for select using (current_profile_role() = 'admin');
create policy "admin manages stats" on nation_stats
  for all using (current_profile_role() = 'admin')
  with check (current_profile_role() = 'admin');
create policy "player reads own stats" on nation_stats
  for select using (nation_id = (select nation_id from profiles where id = auth.uid()));
create policy "admin posts global events" on channel_messages
  for insert with check (channel = 'global_events' and current_profile_role() = 'admin');

create policy "tech trees readable" on tech_trees for select using (auth.uid() is not null);
create policy "tech cards readable" on tech_cards for select using (auth.uid() is not null);
create policy "admin manages tech trees" on tech_trees for all using (current_profile_role() = 'admin') with check (current_profile_role() = 'admin');
create policy "admin manages tech cards" on tech_cards for all using (current_profile_role() = 'admin') with check (current_profile_role() = 'admin');
create policy "own research readable" on nation_research for select using (nation_id = (select nation_id from profiles where id = auth.uid()) or current_profile_role() = 'admin');
create policy "own build requests readable" on vehicle_build_requests for select using (nation_id = (select nation_id from profiles where id = auth.uid()) or current_profile_role() = 'admin');
create policy "own build requests insert" on vehicle_build_requests for insert with check (nation_id = (select nation_id from profiles where id = auth.uid()));
create policy "admin manages build requests" on vehicle_build_requests for all using (current_profile_role() = 'admin') with check (current_profile_role() = 'admin');
create policy "admin manages puppets" on nation_puppets for all using (current_profile_role() = 'admin') with check (current_profile_role() = 'admin');
create policy "puppeteer reads links" on nation_puppets for select using (
  puppeteer_nation_id = (select nation_id from profiles where id = auth.uid())
  or puppet_nation_id = (select nation_id from profiles where id = auth.uid())
  or current_profile_role() = 'admin'
);
create policy "artillery readable" on artillery_fire_orders for select using (auth.uid() is not null);
create policy "admin manages artillery" on artillery_fire_orders for all using (current_profile_role() = 'admin') with check (current_profile_role() = 'admin');
create policy "admin reads stat import audit" on stat_import_audit_logs for select using (current_profile_role() = 'admin');
create policy "admin inserts stat import audit" on stat_import_audit_logs for insert with check (current_profile_role() = 'admin');

insert into nations (name, color) values
  ('USSR', '#A51616'),
  ('Serbia', '#A1CA5D'),
  ('Rome', '#7B5F9D'),
  ('Israel', '#116097'),
  ('Egypt', '#9FD31F'),
  ('Yugoslavia', '#800020'),
  ('Ukraine', '#04598B'),
  ('Poland', '#9D7D15'),
  ('Burgundy', '#212121'),
  ('Morocco', '#97B8D2'),
  ('China', '#CD4141'),
  ('North Korea', '#FC4E2A'),
  ('Japan', '#CF8256'),
  ('USA', '#083F7F'),
  ('USSN', '#638A7A'),
  ('The Empire of the United Netherlands', '#FF9B00'),
  ('Estonia', '#FF9B00'),
  ('Sweden', '#FF9B00'),
  ('Norway', '#B14141')
on conflict (name) do update set color = excluded.color;

insert into nation_stats (nation_id)
select id from nations
on conflict do nothing;
