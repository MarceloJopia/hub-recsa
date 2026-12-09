-- Add reversible archiving to Hub Recsa projects.
-- Safe to run once on a project with the existing hub_projects table.
alter table public.hub_projects
  add column if not exists archived_at timestamptz;

create index if not exists hub_projects_archived_at_created_at_idx
  on public.hub_projects (archived_at, created_at);
