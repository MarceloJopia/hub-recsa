-- Hub Recsa: directorio del equipo e invitaciones.
-- Ejecutar una sola vez en Supabase > SQL Editor.
alter table public.hub_user_profiles add column if not exists email text not null default '';

-- Permite que las cuentas autenticadas consulten el directorio interno del equipo.
drop policy if exists "Users read own Hub profile" on public.hub_user_profiles;
drop policy if exists "Authenticated users read Hub team" on public.hub_user_profiles;
create policy "Authenticated users read Hub team"
  on public.hub_user_profiles for select to authenticated
  using (true);

-- Los servicios de Supabase pueden cargar cargos al crear cuentas invitadas.
create or replace function public.hub_can_edit_cargo()
returns boolean
language sql
stable
set search_path = ''
as $$
  select (select auth.role()) = 'service_role'
    or lower(coalesce((select auth.jwt()->'app_metadata'->>'hub_role'), ''))
      in ('admin', 'administrador', 'jefe', 'diseñador', 'disenador', 'designer');
$$;

revoke all on function public.hub_can_edit_cargo() from public, anon;
grant execute on function public.hub_can_edit_cargo() to authenticated, service_role;

-- Completa el directorio con las cuentas que ya existían.
insert into public.hub_user_profiles(user_id, display_name, email, phone, cargo)
select u.id,
       coalesce(nullif(u.raw_user_meta_data->>'display_name',''), nullif(u.raw_user_meta_data->>'full_name',''), split_part(coalesce(u.email,''),'@',1)),
       coalesce(u.email,''),
       '',
       nullif(u.raw_user_meta_data->>'cargo','')
from auth.users u
on conflict (user_id) do update
set email = excluded.email,
    display_name = case when public.hub_user_profiles.display_name = '' then excluded.display_name else public.hub_user_profiles.display_name end;

-- Mantiene el correo del directorio al cambiar el correo de acceso.
create or replace function public.hub_sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email then
    update public.hub_user_profiles set email = coalesce(new.email,'') where user_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists hub_sync_profile_email on auth.users;
create trigger hub_sync_profile_email
  after update of email on auth.users
  for each row execute function public.hub_sync_profile_email();
