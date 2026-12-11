-- Hub Recsa: definición de materiales por sector dentro de cada proyecto.
-- Ejecutar una vez en Supabase > SQL Editor > New query > Run.
-- Agrega una columna JSONB; los proyectos actuales comienzan con una lista vacía.

alter table public.hub_projects
  add column if not exists material_definitions jsonb not null default '[]'::jsonb;

create or replace function public.hub_project_material_definitions_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.material_definitions is distinct from old.material_definitions then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (new.id, 'Actualizó la definición de materiales', auth.uid());
  end if;
  return new;
end
$$;

drop trigger if exists hub_project_material_definitions_activity on public.hub_projects;
create trigger hub_project_material_definitions_activity
  after update of material_definitions on public.hub_projects
  for each row execute function public.hub_project_material_definitions_activity();
