-- Hub Recsa: proyectos compartidos para planificación y calendario Gantt (fecha de venta y entrega)
-- Ejecutar una sola vez en Supabase > SQL Editor.
create table if not exists public.hub_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  description text not null default '',
  status text not null default 'backlog' check (status in ('backlog', 'planned', 'in_progress', 'done')),
  start_date date,
  sale_date date,
  delivery_date date,
  archived_at timestamptz,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hub_projects_dates_order check (sale_date is null or delivery_date is null or delivery_date >= sale_date),
  constraint hub_projects_start_delivery_order check (start_date is null or delivery_date is null or delivery_date >= start_date)
);
alter table public.hub_projects add column if not exists start_date date;
alter table public.hub_projects add column if not exists sale_date date;
alter table public.hub_projects add column if not exists delivery_date date;
alter table public.hub_projects add column if not exists archived_at timestamptz;
update public.hub_projects set start_date = sale_date where start_date is null and sale_date is not null;
create index if not exists hub_projects_archived_at_created_at_idx on public.hub_projects (archived_at, created_at);
alter table public.hub_projects drop constraint if exists hub_projects_dates_order;
alter table public.hub_projects add constraint hub_projects_dates_order check (sale_date is null or delivery_date is null or delivery_date >= sale_date);
alter table public.hub_projects drop constraint if exists hub_projects_start_delivery_order;
alter table public.hub_projects add constraint hub_projects_start_delivery_order check (start_date is null or delivery_date is null or delivery_date >= start_date);
alter table public.hub_projects enable row level security;
revoke all on table public.hub_projects from anon;
grant select, insert, update, delete on table public.hub_projects to authenticated;
drop policy if exists "Authenticated users manage Hub projects" on public.hub_projects;
create policy "Authenticated users manage Hub projects" on public.hub_projects for all to authenticated using (true) with check (true);
create or replace function public.hub_projects_set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists hub_projects_updated_at on public.hub_projects;
create trigger hub_projects_updated_at before update on public.hub_projects for each row execute function public.hub_projects_set_updated_at();
