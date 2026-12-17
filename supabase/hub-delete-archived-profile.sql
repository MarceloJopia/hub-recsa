-- Ejecutar una vez en SQL Editor. Instalar esta función no elimina perfiles.
begin;
revoke delete on public.hub_user_profiles from public, anon, authenticated;
create or replace function public.hub_delete_archived_profile(
  profile_id uuid, expected_archive timestamptz
) returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from auth.users u
    join public.hub_job_roles r
      on lower(r.role_key) = lower(u.raw_app_meta_data ->> 'hub_role')
    join public.hub_user_profiles admin_profile on admin_profile.user_id = u.id
    where u.id = auth.uid() and r.admin_permissions and admin_profile.active
  ) then
    raise exception 'Solo administración puede eliminar perfiles.' using errcode = '42501';
  end if;

  delete from public.hub_user_profiles p
  where p.id = profile_id and p.active is false
    and p.archived_at = expected_archive
    and p.user_id is distinct from auth.uid();
  if not found then
    raise exception 'El perfil cambió o ya no está archivado. Actualiza la lista.';
  end if;
end;
$$;
revoke all on function public.hub_delete_archived_profile(uuid,timestamptz) from public, anon;
grant execute on function public.hub_delete_archived_profile(uuid,timestamptz) to authenticated;
notify pgrst, 'reload schema';
commit;
