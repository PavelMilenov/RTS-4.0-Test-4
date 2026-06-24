alter table units
  add column if not exists is_cargo_ship boolean not null default false,
  add column if not exists cargo_ship jsonb;

