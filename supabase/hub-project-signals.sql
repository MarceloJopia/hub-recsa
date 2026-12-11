-- Señales de proyectos: Listo, alertas por nivel y pendientes.
-- Ejecutar una vez en Supabase > SQL Editor > New query > Run.

create table if not exists public.hub_project_signals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.hub_projects(id) on delete cascade,
  signal_type text not null check (signal_type in ('ready', 'alert', 'pending')),
  severity text check (severity in ('warning', 'alert', 'emergency')),
  pending_category text check (pending_category in ('materiales', 'rectificacion', 'aprobacion', 'compra', 'otro')),
  description text not null default '',
  resolved_at timestamptz,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hub_project_signals_fields_check check (
    (signal_type = 'ready' and severity is null and pending_category is null)
    or
    (signal_type = 'alert' and severity is not null and pending_category is null and length(btrim(description)) > 0)
    or
    (signal_type = 'pending' and severity is null and pending_category is not null)
  )
);

create index if not exists hub_project_signals_project_active_idx
  on public.hub_project_signals (project_id, created_at desc)
  where resolved_at is null;

create index if not exists hub_project_signals_project_resolved_idx
  on public.hub_project_signals (project_id, resolved_at desc)
  where resolved_at is not null;

create unique index if not exists hub_project_signals_one_active_ready_idx
  on public.hub_project_signals (project_id)
  where signal_type = 'ready' and resolved_at is null;

alter table public.hub_project_signals enable row level security;
revoke all on table public.hub_project_signals from anon, authenticated;
grant select, insert, update, delete on table public.hub_project_signals to authenticated;
drop policy if exists "Authenticated users manage project signals" on public.hub_project_signals;
create policy "Authenticated users manage project signals"
  on public.hub_project_signals for all to authenticated
  using (auth.uid() is not null)
  with check (auth.uid() is not null);

create or replace function public.hub_project_signals_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists hub_project_signals_touch_updated_at on public.hub_project_signals;
create trigger hub_project_signals_touch_updated_at
  before update on public.hub_project_signals
  for each row execute function public.hub_project_signals_touch_updated_at();

create or replace function public.hub_project_activity_from_signal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_key uuid;
  message text;
  label text;
begin
  if tg_op = 'DELETE' then
    project_key := old.project_id;
    label := case old.signal_type
      when 'ready' then 'Listo para siguiente etapa'
      when 'pending' then 'Pendiente de ' || coalesce(old.pending_category, 'otro')
      else coalesce(old.severity, 'alerta') || ': ' || old.description
    end;
    message := 'Eliminó señal “' || label || '”';
  elsif tg_op = 'INSERT' then
    project_key := new.project_id;
    label := case new.signal_type
      when 'ready' then 'Listo para siguiente etapa'
      when 'pending' then 'Pendiente de ' || coalesce(new.pending_category, 'otro')
      else coalesce(new.severity, 'alerta') || ': ' || new.description
    end;
    message := 'Activó señal “' || label || '”';
  else
    project_key := new.project_id;
    label := case new.signal_type
      when 'ready' then 'Listo para siguiente etapa'
      when 'pending' then 'Pendiente de ' || coalesce(new.pending_category, 'otro')
      else coalesce(new.severity, 'alerta') || ': ' || new.description
    end;
    if new.resolved_at is distinct from old.resolved_at then
      message := case when new.resolved_at is null
        then 'Reactivó señal “' || label || '”'
        else 'Desactivó señal “' || label || '”'
      end;
    elsif new.signal_type is distinct from old.signal_type
      or new.severity is distinct from old.severity
      or new.pending_category is distinct from old.pending_category
      or new.description is distinct from old.description then
      message := 'Editó señal “' || label || '”';
    end if;
  end if;

  if message is not null and exists (select 1 from public.hub_projects where id = project_key) then
    insert into public.hub_project_activity (project_id, event_text, actor_id)
    values (project_key, message, auth.uid());
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

drop trigger if exists hub_project_activity_from_signal on public.hub_project_signals;
create trigger hub_project_activity_from_signal
  after insert or update or delete on public.hub_project_signals
  for each row execute function public.hub_project_activity_from_signal();

create or replace function public.hub_project_signals_resolve_ready_on_stage_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    update public.hub_project_signals
    set resolved_at = now()
    where project_id = new.id
      and signal_type = 'ready'
      and resolved_at is null;
  end if;
  return new;
end
$$;

drop trigger if exists hub_project_signals_resolve_ready_on_stage_change on public.hub_projects;
create trigger hub_project_signals_resolve_ready_on_stage_change
  after update of status on public.hub_projects
  for each row execute function public.hub_project_signals_resolve_ready_on_stage_change();

-- Migra las señales antiguas para que el cambio conserve lo que ya estaba visible.
insert into public.hub_project_signals (project_id, signal_type, severity, description, created_at)
select p.id, 'alert', 'alert', btrim(p.alert_text), coalesce(p.updated_at, now())
from public.hub_projects p
where nullif(btrim(p.alert_text), '') is not null
  and not exists (
    select 1 from public.hub_project_signals s
    where s.project_id = p.id
      and s.signal_type = 'alert'
      and s.description = btrim(p.alert_text)
  );

insert into public.hub_project_signals (project_id, signal_type, created_at)
select p.id, 'ready', coalesce(p.updated_at, now())
from public.hub_projects p
where p.ready_for_next_stage is true
  and p.status <> 'done'
  and not exists (
    select 1 from public.hub_project_signals s
    where s.project_id = p.id and s.signal_type = 'ready'
  );

do $$
begin
  alter publication supabase_realtime add table public.hub_project_signals;
exception when duplicate_object then null;
  when undefined_object then null;
end;
$$;
