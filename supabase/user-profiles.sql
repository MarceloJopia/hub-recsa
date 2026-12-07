-- Perfil personal para Hub Recsa.
-- Ejecutar en Supabase: SQL Editor > New query > pegar este archivo > Run.
-- Los usuarios pueden editar su nombre y teléfono propios.
-- El cargo solo puede cambiarse si app_metadata.hub_role es admin, jefe o diseñador.

create table if not exists public.hub_user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  phone text not null default '',
  cargo text,
  updated_at timestamptz not null default now()
);

alter table public.hub_user_profiles enable row level security;
revoke all on table public.hub_user_profiles from anon;
grant select, insert, update on table public.hub_user_profiles to authenticated;

create or replace function public.hub_can_edit_cargo()
returns boolean
language sql
stable
set search_path = ''
as $$
  select lower(coalesce(auth.jwt()->'app_metadata'->>'hub_role', ''))
    in ('admin', 'administrador', 'jefe', 'diseñador', 'disenador', 'designer');
$$;

revoke all on function public.hub_can_edit_cargo() from public, anon;
grant execute on function public.hub_can_edit_cargo() to authenticated;

create or replace function public.guard_hub_profile_cargo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     and new.cargo is not null
     and not public.hub_can_edit_cargo() then
    raise exception 'Solo administración, jefaturas y diseñadores pueden modificar el cargo';
  end if;

  if tg_op = 'UPDATE'
     and new.cargo is distinct from old.cargo
     and not public.hub_can_edit_cargo() then
    raise exception 'Solo administración, jefaturas y diseñadores pueden modificar el cargo';
  end if;

  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists guard_hub_profile_cargo on public.hub_user_profiles;
create trigger guard_hub_profile_cargo
  before insert or update on public.hub_user_profiles
  for each row execute function public.guard_hub_profile_cargo();

drop policy if exists "Users read own Hub profile" on public.hub_user_profiles;
create policy "Users read own Hub profile"
  on public.hub_user_profiles for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users create own Hub profile" on public.hub_user_profiles;
create policy "Users create own Hub profile"
  on public.hub_user_profiles for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users update own Hub profile" on public.hub_user_profiles;
create policy "Users update own Hub profile"
  on public.hub_user_profiles for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
