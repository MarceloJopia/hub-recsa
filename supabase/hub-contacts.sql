-- Hub Recsa: agenda compartida de personas, empresas, proveedores y fabricantes.
-- Ejecutar una vez en Supabase > SQL Editor > New query > Run.

create table if not exists public.hub_contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  email text not null default '',
  phone text not null default '',
  entity_type text not null default 'persona'
    check (entity_type in ('persona', 'empresa')),
  company_name text not null default '',
  relationship text not null default 'otro'
    check (relationship in ('cliente', 'proveedor', 'fabricante', 'otro')),
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists hub_contacts_name_lower_idx
  on public.hub_contacts (lower(name));
create index if not exists hub_contacts_relationship_name_idx
  on public.hub_contacts (relationship, name);

alter table public.hub_contacts enable row level security;
revoke all on table public.hub_contacts from anon;
grant select, insert, update, delete on table public.hub_contacts to authenticated;

drop policy if exists "Authenticated users manage Hub contacts" on public.hub_contacts;
create policy "Authenticated users manage Hub contacts"
  on public.hub_contacts for all to authenticated
  using (true) with check (true);

create or replace function public.hub_contacts_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end
$$;

drop trigger if exists hub_contacts_updated_at on public.hub_contacts;
create trigger hub_contacts_updated_at
  before update on public.hub_contacts
  for each row execute function public.hub_contacts_set_updated_at();
