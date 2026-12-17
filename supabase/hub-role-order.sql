-- Ejecutar una vez después de job-roles.sql.
begin;
alter table public.hub_job_roles add column if not exists sort_order integer;
with ordered as (
  select id, row_number() over (order by case role_key
    when 'admin' then 1 when 'jefe' then 2 when 'diseñador' then 3
    when 'maestro' then 5 when 'ayudante' then 6 else 4 end, name, id) as pos
  from public.hub_job_roles
)
update public.hub_job_roles r set sort_order = o.pos
from ordered o where r.id = o.id and r.sort_order is null;

-- Solo el servicio que valida los permisos puede modificar el catálogo.
revoke insert, update, delete on public.hub_job_roles from public, anon, authenticated;
grant select, insert, update, delete on public.hub_job_roles to service_role;
grant select, update on public.hub_user_profiles to service_role;

-- El cambio de nombre y los perfiles se actualizan en la misma transacción.
create or replace function public.hub_sync_role_name()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  update public.hub_user_profiles set cargo = new.name
  where lower(btrim(cargo)) = lower(btrim(old.name));
  return new;
end;
$$;
drop trigger if exists hub_sync_role_name on public.hub_job_roles;
create trigger hub_sync_role_name after update of name on public.hub_job_roles
for each row when (old.name is distinct from new.name)
execute function public.hub_sync_role_name();

-- Orden visual compartido. No modifica claves, cargos asignados ni permisos.
create or replace function public.hub_order_roles(role_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from auth.users u join public.hub_job_roles r
      on lower(r.role_key) = lower(u.raw_app_meta_data ->> 'hub_role')
    where u.id = auth.uid() and r.admin_permissions
  ) then
    raise exception 'Solo administración puede ordenar los cargos.' using errcode = '42501';
  end if;
  lock table public.hub_job_roles in share row exclusive mode;
  if cardinality(role_ids) is distinct from (select count(*) from public.hub_job_roles)
     or cardinality(role_ids) <> (select count(*) from public.hub_job_roles where id = any(role_ids)) then
    raise exception 'El catálogo cambió. Recarga el equipo antes de ordenar.';
  end if;
  update public.hub_job_roles r set sort_order = x.pos
  from unnest(role_ids) with ordinality x(id,pos)
  where r.id = x.id and r.sort_order is distinct from x.pos;
end;
$$;
revoke all on function public.hub_order_roles(uuid[]) from public, anon;
grant execute on function public.hub_order_roles(uuid[]) to authenticated;
notify pgrst, 'reload schema';
commit;
