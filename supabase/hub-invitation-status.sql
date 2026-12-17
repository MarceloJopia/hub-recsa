-- Ejecutar una vez en el SQL Editor de Hub Recsa.
-- Solo administración puede consultar el estado de los perfiles del equipo.
create or replace function public.hub_invitation_status()
returns table (member_id uuid, pending boolean)
language sql stable security definer
set search_path = ''
as $$
  select u.id, u.invited_at is not null and coalesce(u.encrypted_password, '') = ''
  from auth.users u
  join public.hub_user_profiles p on p.user_id = u.id
  where exists (
    select 1
    from auth.users caller
    join public.hub_job_roles r
      on lower(r.role_key) = lower(caller.raw_app_meta_data ->> 'hub_role')
    where caller.id = auth.uid() and r.admin_permissions
  );
$$;
revoke all on function public.hub_invitation_status() from public, anon;
grant execute on function public.hub_invitation_status() to authenticated;
notify pgrst, 'reload schema';
