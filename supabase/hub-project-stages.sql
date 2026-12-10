-- Fechas por proceso y señal LISTO en las tarjetas de proyectos.
-- Ejecutar una vez en Supabase > SQL Editor > New query.
alter table public.hub_projects
  add column if not exists stage_timelines jsonb not null default '{}'::jsonb,
  add column if not exists ready_for_next_stage boolean not null default false;

create or replace function public.hub_project_activity_from_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  changes text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (new.id, 'Creó el proyecto', auth.uid());
    return new;
  end if;

  if new.name is distinct from old.name then changes := array_append(changes, 'nombre'); end if;
  if new.client_name is distinct from old.client_name then changes := array_append(changes, 'cliente'); end if;
  if new.address is distinct from old.address then changes := array_append(changes, 'dirección'); end if;
  if new.start_date is distinct from old.start_date then changes := array_append(changes, 'fecha de inicio'); end if;
  if new.sale_date is distinct from old.sale_date then changes := array_append(changes, 'fecha de venta'); end if;
  if new.delivery_date is distinct from old.delivery_date then changes := array_append(changes, 'fecha de entrega'); end if;
  if new.description is distinct from old.description then changes := array_append(changes, 'descripción'); end if;
  if new.status is distinct from old.status then changes := array_append(changes, 'proceso'); end if;
  if new.color is distinct from old.color then changes := array_append(changes, 'color'); end if;
  if new.alert_text is distinct from old.alert_text then changes := array_append(changes, 'alerta'); end if;
  if new.archived_at is distinct from old.archived_at then
    changes := array_append(changes, case when new.archived_at is null then 'recuperó el proyecto' else 'archivó el proyecto' end);
  end if;
  if new.stage_timelines is distinct from old.stage_timelines then
    changes := array_append(changes, 'fechas de procesos');
  end if;
  if new.ready_for_next_stage is distinct from old.ready_for_next_stage then
    changes := array_append(changes, case when new.ready_for_next_stage then 'marcó el proyecto como LISTO para la siguiente etapa' else 'quitó la señal LISTO' end);
  end if;

  if cardinality(changes) > 0 then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (new.id, 'Actualizó ' || array_to_string(changes, ', '), auth.uid());
  end if;
  return new;
end
$$;
