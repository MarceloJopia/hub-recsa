-- Proyectos personales del optimizador.
-- Ejecutar una sola vez en Supabase: SQL Editor > New query > Run.
-- Cada usuario autenticado solo puede leer y modificar sus propias filas.

create table if not exists public.cut_projects (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  name text not null,
  state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.cut_projects enable row level security;

revoke all on table public.cut_projects from anon;
grant select, insert, update, delete on table public.cut_projects to authenticated;

drop policy if exists "Users manage their own cut projects" on public.cut_projects;
create policy "Users manage their own cut projects"
  on public.cut_projects
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
