-- Add reversible project archiving and a separate project start date.
-- Safe to run on an existing Hub Recsa project database.
alter table public.hub_projects
  add column if not exists archived_at timestamptz,
  add column if not exists start_date date;

update public.hub_projects
set start_date = sale_date
where start_date is null and sale_date is not null;

alter table public.hub_projects
  drop constraint if exists hub_projects_start_delivery_order;
alter table public.hub_projects
  add constraint hub_projects_start_delivery_order
  check (start_date is null or delivery_date is null or delivery_date >= start_date);

create index if not exists hub_projects_archived_at_created_at_idx
  on public.hub_projects (archived_at, created_at);
