-- Hub Recsa: color de proyectos y lista colaborativa de materiales de compra.
-- Ejecutar una vez en Supabase > SQL Editor > New query > Run.
-- Crea automáticamente una tarjeta Pendiente por cada proyecto, incluidos los existentes.

alter table public.hub_projects
  add column if not exists color text not null default '#FF7A59';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conname = 'hub_projects_color_hex'
      and conrelid = 'public.hub_projects'::regclass
  ) then
    alter table public.hub_projects
      add constraint hub_projects_color_hex
      check (color ~ '^#[0-9A-Fa-f]{6}$');
  end if;
end
$$;

create table if not exists public.hub_project_materials (
  project_id uuid primary key references public.hub_projects(id) on delete cascade,
  status text not null default 'pendiente'
    check (status in ('pendiente', 'por_comprar', 'listo')),
  updated_at timestamptz not null default now()
);

create table if not exists public.hub_project_material_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.hub_project_materials(project_id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  link text check (link is null or link ~* '^https?://'),
  purchased boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists hub_project_material_items_project_order_idx
  on public.hub_project_material_items (project_id, sort_order, created_at);

alter table public.hub_project_materials enable row level security;
alter table public.hub_project_material_items enable row level security;

revoke all on table public.hub_project_materials from anon, authenticated;
grant select, update(status) on table public.hub_project_materials to authenticated;

drop policy if exists "Authenticated users read project materials" on public.hub_project_materials;
create policy "Authenticated users read project materials"
  on public.hub_project_materials for select to authenticated
  using (true);

drop policy if exists "Authenticated users update project material status" on public.hub_project_materials;
create policy "Authenticated users update project material status"
  on public.hub_project_materials for update to authenticated
  using (true) with check (true);

revoke all on table public.hub_project_material_items from anon, authenticated;
grant select, insert, update, delete on table public.hub_project_material_items to authenticated;

drop policy if exists "Authenticated users manage project material items" on public.hub_project_material_items;
create policy "Authenticated users manage project material items"
  on public.hub_project_material_items for all to authenticated
  using (true) with check (true);

create or replace function public.hub_projects_create_materials_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.hub_project_materials (project_id, status)
  values (new.id, 'pendiente')
  on conflict (project_id) do nothing;
  return new;
end
$$;

drop trigger if exists hub_projects_create_materials_card on public.hub_projects;
create trigger hub_projects_create_materials_card
  after insert on public.hub_projects
  for each row execute function public.hub_projects_create_materials_card();

create or replace function public.hub_project_materials_recalculate_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_key uuid;
  total_items bigint;
  purchased_items bigint;
  next_status text;
begin
  if tg_op = 'DELETE' then
    project_key := old.project_id;
  else
    project_key := new.project_id;
  end if;

  select count(*), count(*) filter (where purchased)
    into total_items, purchased_items
  from public.hub_project_material_items
  where project_id = project_key;

  if total_items = 0 then
    next_status := 'pendiente';
  elsif purchased_items = total_items then
    next_status := 'listo';
  else
    next_status := 'por_comprar';
  end if;

  update public.hub_project_materials
  set status = next_status, updated_at = pg_catalog.now()
  where project_id = project_key;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

drop trigger if exists hub_project_material_items_recalculate_status on public.hub_project_material_items;
create trigger hub_project_material_items_recalculate_status
  after insert or update or delete on public.hub_project_material_items
  for each row execute function public.hub_project_materials_recalculate_status();

-- Habilita cambios en vivo para que diseño y compras vean actualizaciones compartidas.
do $$
begin
  alter publication supabase_realtime add table public.hub_project_materials;
exception when duplicate_object then null;
  when undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.hub_project_material_items;
exception when duplicate_object then null;
  when undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.hub_projects;
exception when duplicate_object then null;
  when undefined_object then null;
end;
$$;

-- Backfill: cada proyecto ya existente recibe su tarjeta de compra.
insert into public.hub_project_materials (project_id, status)
select id, 'pendiente'
from public.hub_projects
on conflict (project_id) do nothing;
