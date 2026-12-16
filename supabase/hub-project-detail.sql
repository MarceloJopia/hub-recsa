-- Hub Recsa: datos ampliados para tarjetas, archivos, alertas e historial de proyectos.
-- Ejecutar una vez en Supabase > SQL Editor > New query > Run.

alter table public.hub_projects
  add column if not exists client_name text not null default '',
  add column if not exists address text not null default '',
  add column if not exists alert_text text;

create table if not exists public.hub_project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.hub_projects(id) on delete cascade,
  original_name text not null,
  storage_path text not null unique,
  category text not null default 'otro'
    check (category in ('rectificacion', 'foto_video', 'plano', 'otro')),
  category_label text not null default '',
  content_type text,
  size_bytes bigint not null default 0,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.hub_project_files
  add column if not exists category_label text not null default '';

create index if not exists hub_project_files_project_created_idx
  on public.hub_project_files (project_id, created_at desc);

create table if not exists public.hub_project_activity (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.hub_projects(id) on delete cascade,
  event_text text not null,
  actor_id uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists hub_project_activity_project_created_idx
  on public.hub_project_activity (project_id, created_at desc);

alter table public.hub_project_files enable row level security;
alter table public.hub_project_activity enable row level security;

revoke all on table public.hub_project_files from anon, authenticated;
grant select, insert, delete on table public.hub_project_files to authenticated;
grant update (original_name) on public.hub_project_files to authenticated;
drop policy if exists "Authenticated users manage project files" on public.hub_project_files;
create policy "Authenticated users manage project files"
  on public.hub_project_files for all to authenticated
  using (true) with check (true);

revoke all on table public.hub_project_activity from anon, authenticated;
grant select on table public.hub_project_activity to authenticated;
drop policy if exists "Authenticated users read project activity" on public.hub_project_activity;
create policy "Authenticated users read project activity"
  on public.hub_project_activity for select to authenticated
  using (true);

-- Private bucket: project files are delivered through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit)
values ('hub-project-files', 'hub-project-files', false, 52428800)
on conflict (id) do update
set public = false, file_size_limit = 52428800;

drop policy if exists "Authenticated users manage Hub project storage" on storage.objects;
create policy "Authenticated users manage Hub project storage"
  on storage.objects for all to authenticated
  using (bucket_id = 'hub-project-files')
  with check (bucket_id = 'hub-project-files');

create or replace function public.hub_project_activity_from_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changes text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (new.id, 'Creó el proyecto', auth.uid());
    return new;
  end if;

  if new.name is distinct from old.name then changes := array_append(changes, 'nombre'); end if;
  if new.client_name is distinct from old.client_name then changes := array_append(changes, 'cliente'); end if;
  if new.address is distinct from old.address then changes := array_append(changes, 'dirección'); end if;
  if new.start_date is distinct from old.start_date then changes := array_append(changes, 'fecha de inicio'); end if;
  if new.sale_date is distinct from old.sale_date then changes := array_append(changes, 'fecha de venta'); end if;
  if new.delivery_date is distinct from old.delivery_date then changes := array_append(changes, 'fecha de entrega'); end if;
  if new.description is distinct from old.description then changes := array_append(changes, 'descripción'); end if;
  if new.status is distinct from old.status then changes := array_append(changes, 'proceso'); end if;
  if new.color is distinct from old.color then changes := array_append(changes, 'color'); end if;
  if new.alert_text is distinct from old.alert_text then changes := array_append(changes, 'alerta'); end if;
  if new.archived_at is distinct from old.archived_at then
    changes := array_append(changes, case when new.archived_at is null then 'recuperó el proyecto' else 'archivó el proyecto' end);
  end if;

  if cardinality(changes) > 0 then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (new.id, 'Actualizó ' || array_to_string(changes, ', '), auth.uid());
  end if;
  return new;
end
$$;

drop trigger if exists hub_project_activity_from_project on public.hub_projects;
create trigger hub_project_activity_from_project
  after insert or update on public.hub_projects
  for each row execute function public.hub_project_activity_from_project();

create or replace function public.hub_project_activity_from_file()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.hub_projects where id = old.project_id) then
      insert into public.hub_project_activity (project_id, event_text, actor_id)
      values (old.project_id, 'Quitó el archivo “' || old.original_name || '”', auth.uid());
    end if;
    return old;
  end if;

  insert into public.hub_project_activity (project_id, event_text, actor_id)
  values (new.project_id, 'Subió el archivo “' || new.original_name || '”', auth.uid());
  return new;
end
$$;

drop trigger if exists hub_project_activity_from_file on public.hub_project_files;
create trigger hub_project_activity_from_file
  after insert or delete on public.hub_project_files
  for each row execute function public.hub_project_activity_from_file();

create or replace function public.hub_project_activity_from_material()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_key uuid;
  description text;
begin
  if tg_op = 'DELETE' then
    project_key := old.project_id;
    description := 'Quitó el material “' || old.name || '”';
  elsif tg_op = 'INSERT' then
    project_key := new.project_id;
    description := 'Agregó el material “' || new.name || '”';
  else
    project_key := new.project_id;
    if new.purchased is distinct from old.purchased then
      description := case when new.purchased then 'Marcó como comprado “' else 'Desmarcó “' end || new.name || '”';
    elsif new.name is distinct from old.name then
      description := 'Renombró material a “' || new.name || '”';
    elsif new.link is distinct from old.link then
      description := 'Actualizó el enlace de “' || new.name || '”';
    end if;
  end if;

  if description is not null and exists (select 1 from public.hub_projects where id = project_key) then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (project_key, description, auth.uid());
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

drop trigger if exists hub_project_activity_from_material on public.hub_project_material_items;
create trigger hub_project_activity_from_material
  after insert or update or delete on public.hub_project_material_items
  for each row execute function public.hub_project_activity_from_material();

create or replace function public.hub_project_activity_from_material_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (
      new.project_id,
      'Estado de materiales: ' || case new.status
        when 'pendiente' then 'Pendiente'
        when 'por_comprar' then 'Por comprar'
        when 'listo' then 'Listo'
        else new.status
      end,
      auth.uid()
    );
  end if;
  return new;
end
$$;

drop trigger if exists hub_project_activity_from_material_status on public.hub_project_materials;
create trigger hub_project_activity_from_material_status
  after update on public.hub_project_materials
  for each row execute function public.hub_project_activity_from_material_status();

do $$
begin
  alter publication supabase_realtime add table public.hub_project_files;
exception when duplicate_object then null;
  when undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.hub_project_activity;
exception when duplicate_object then null;
  when undefined_object then null;
end;
$$;
