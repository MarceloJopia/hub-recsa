-- Catálogo de cargos y permisos de Hub Recsa.
-- Ejecutar una vez en Supabase > SQL Editor > New query.
-- La aplicación y la Edge Function usan este catálogo para cargos y permisos.

create table if not exists public.hub_job_roles (
  id uuid primary key default gen_random_uuid(),
  role_key text not null unique,
  name text not null,
  admin_permissions boolean not null default false,
  can_manage_team boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists hub_job_roles_name_lower_uidx
  on public.hub_job_roles (lower(name));

insert into public.hub_job_roles (role_key, name, admin_permissions, can_manage_team)
values
  ('admin', 'Administrador', true, true),
  ('jefe', 'Jefe', false, false),
  ('diseñador', 'Diseñador', false, false),
  ('maestro', 'Maestro', false, false),
  ('ayudante', 'Ayudante', false, false)
on conflict do nothing;

-- Ningún cargo sin permisos de administrador conservará permisos heredados.
update public.hub_job_roles
set can_manage_team = admin_permissions
where can_manage_team is distinct from admin_permissions;

-- Normaliza valores antiguos usados como texto libre.
update public.hub_user_profiles
set cargo = null
where lower(btrim(coalesce(cargo, ''))) in ('', 'por definir');

-- Conserva los cargos que ya estén asignados a perfiles.
insert into public.hub_job_roles (role_key, name)
select
  'cargo_' || substr(md5(lower(btrim(p.cargo))), 1, 12),
  min(btrim(p.cargo))
from public.hub_user_profiles p
where nullif(btrim(p.cargo), '') is not null
  and not exists (
    select 1 from public.hub_job_roles r
    where lower(r.name) = lower(btrim(p.cargo))
  )
group by lower(btrim(p.cargo))
on conflict do nothing;

alter table public.hub_job_roles enable row level security;
revoke all on table public.hub_job_roles from anon;
grant select on table public.hub_job_roles to authenticated, service_role;

drop policy if exists "Authenticated users read Hub job roles" on public.hub_job_roles;
create policy "Authenticated users read Hub job roles"
  on public.hub_job_roles for select to authenticated
  using (true);

-- Los permisos administrativos se determinan exclusivamente por el catálogo de cargos.
create or replace function public.hub_can_edit_cargo()
returns boolean
language sql
stable
set search_path = ''
as $$
  select (select auth.role()) = 'service_role'
    or exists (
      select 1
      from public.hub_job_roles r
      where lower(r.role_key) = lower(coalesce((select auth.jwt()->'app_metadata'->>'hub_role'), ''))
        and r.admin_permissions
    )
;
$$;

revoke all on function public.hub_can_edit_cargo() from public, anon;
grant execute on function public.hub_can_edit_cargo() to authenticated, service_role;

-- Los cambios de cargo pasan por la Edge Function para actualizar a la vez
-- el perfil y el hub_role de autenticación.
create or replace function public.guard_hub_profile_cargo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     and new.cargo is not null
     and coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'El cargo debe asignarse desde la plataforma';
  end if;

  if tg_op = 'UPDATE'
     and new.cargo is distinct from old.cargo
     and coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'El cargo debe actualizarse desde la plataforma';
  end if;

  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists guard_hub_profile_cargo on public.hub_user_profiles;
create trigger guard_hub_profile_cargo
  before insert or update on public.hub_user_profiles
  for each row execute function public.guard_hub_profile_cargo();
