-- Hub Recsa 0.3.1. Ejecutar completo después de los módulos de proyectos.
begin;
create or replace function public.hub_workshop_reader()
returns boolean language sql stable set search_path = '' as $$
  select lower(trim(coalesce(auth.jwt()->'app_metadata'->>'hub_role','')))
    in ('maestro','ayudante')
$$;

-- Las políticas restrictivas se suman a los permisos actuales, sin conceder otros.
do $$
declare t text;
begin
  foreach t in array array['hub_projects','hub_project_material_items','hub_project_materials',
      'hub_project_files','hub_project_signals','hub_project_activity'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists workshop_insert on public.%I',t);
    execute format('drop policy if exists workshop_update on public.%I',t);
    execute format('drop policy if exists workshop_delete on public.%I',t);
    execute format('create policy workshop_insert on public.%I as restrictive for insert to authenticated with check (not public.hub_workshop_reader())',t);
    execute format('create policy workshop_update on public.%I as restrictive for update to authenticated using (not public.hub_workshop_reader()) with check (not public.hub_workshop_reader())',t);
    execute format('create policy workshop_delete on public.%I as restrictive for delete to authenticated using (not public.hub_workshop_reader())',t);
  end loop;
  foreach t in array array['hub_contacts','board_profiles','cut_projects'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists workshop_private on public.%I',t);
    execute format('create policy workshop_private on public.%I as restrictive for all to anon, authenticated using (auth.uid() is not null and not public.hub_workshop_reader())',t);
  end loop;
end $$;

drop policy if exists workshop_final_files on public.hub_project_files;
create policy workshop_final_files on public.hub_project_files as restrictive for select to authenticated
  using (not public.hub_workshop_reader() or (
    category in ('plano','otro') and
    concat_ws(' ',original_name,category_label,storage_path) !~* 'cotiz'));
drop policy if exists workshop_file_history on public.hub_project_activity;
create policy workshop_file_history on public.hub_project_activity as restrictive for select to authenticated
  using (not public.hub_workshop_reader() or event_text !~* 'archivo');

drop policy if exists workshop_read on storage.objects;
create policy workshop_read on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'hub-project-files' or not public.hub_workshop_reader()
    or exists (select 1 from public.hub_project_files f where f.storage_path = objects.name));
drop policy if exists workshop_insert on storage.objects;
create policy workshop_insert on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'hub-project-files' or not public.hub_workshop_reader());
drop policy if exists workshop_update on storage.objects;
create policy workshop_update on storage.objects as restrictive for update to authenticated
  using (bucket_id <> 'hub-project-files' or not public.hub_workshop_reader())
  with check (bucket_id <> 'hub-project-files' or not public.hub_workshop_reader());
drop policy if exists workshop_delete on storage.objects;
create policy workshop_delete on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'hub-project-files' or not public.hub_workshop_reader());

-- El taller solo ve proyectos posteriores a Venta / Diseño y sus datos asociados.
drop policy if exists workshop_projects on public.hub_projects;
create policy workshop_projects on public.hub_projects as restrictive for select to authenticated
  using (not public.hub_workshop_reader() or status <> 'backlog');

do $
declare t text;
begin
  foreach t in array array['hub_project_files','hub_project_material_items',
      'hub_project_materials','hub_project_signals','hub_project_activity'] loop
    execute format('drop policy if exists workshop_project_visible on public.%I',t);
    execute format('create policy workshop_project_visible on public.%I as restrictive for select to authenticated
      using (not public.hub_workshop_reader() or exists
        (select 1 from public.hub_projects p where p.id = %I.project_id))',t,t);
  end loop;
end $;
commit;
