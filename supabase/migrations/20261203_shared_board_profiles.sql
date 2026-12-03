-- Perfiles compartidos de planchas para Hub Recsa.
-- Acceso temporal: lectura, creación, edición y eliminación anónima.
-- Cambiar estas políticas cuando la autenticación del equipo esté lista.
create table if not exists public.board_profiles (
  id text primary key,
  name text not null check (length(trim(name)) between 1 and 120),
  material text not null check (length(trim(material)) between 1 and 120),
  thickness numeric(8,2) not null check (thickness > 0),
  length numeric(8,2) not null check (length > 0),
  width numeric(8,2) not null check (width > 0),
  rotate boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.board_profiles enable row level security;
grant select, insert, update, delete on public.board_profiles to anon, authenticated;

drop policy if exists "Shared board profiles are readable" on public.board_profiles;
create policy "Shared board profiles are readable"
  on public.board_profiles for select to anon, authenticated
  using (true);

drop policy if exists "Shared board profiles can be created" on public.board_profiles;
create policy "Shared board profiles can be created"
  on public.board_profiles for insert to anon, authenticated
  with check (true);

drop policy if exists "Shared board profiles can be updated" on public.board_profiles;
create policy "Shared board profiles can be updated"
  on public.board_profiles for update to anon, authenticated
  using (true) with check (true);

drop policy if exists "Shared board profiles can be deleted" on public.board_profiles;
create policy "Shared board profiles can be deleted"
  on public.board_profiles for delete to anon, authenticated
  using (true);

insert into public.board_profiles (id, name, material, thickness, length, width, rotate)
values
  ('melamina-blanca-15', 'Melamina blanca 15mm', 'Blanco', 15, 2500, 1830, true),
  ('melamina-blanca-18', 'Melamina blanca 18mm', 'Blanco', 18, 2500, 1830, true),
  ('aglomerado-encina-15', 'Aglomerado encina 15mm', 'Encina', 15, 2400, 1500, false),
  ('aglomerado-encina-18', 'Aglomerado encina 18mm', 'Encina', 18, 2400, 1500, false),
  ('melamina-carvalo-15', 'Melamina carvalo 15mm', 'Carvalo', 15, 2500, 1830, false),
  ('melamina-carvalo-18', 'Melamina carvalo 18mm', 'Carvalo', 18, 2500, 1830, false),
  ('melamina-taupe-15', 'Melamina Taupe 15mm', 'Taupe', 15, 2500, 1830, true),
  ('melamina-taupe-18', 'Melamina Taupe 18mm', 'Taupe', 18, 2500, 1830, true),
  ('durolac-blanco-3', 'Durolac Blanco 3mm', 'Durolac', 3, 2500, 1830, true)
on conflict (id) do update set
  name = excluded.name,
  material = excluded.material,
  thickness = excluded.thickness,
  length = excluded.length,
  width = excluded.width,
  rotate = excluded.rotate,
  updated_at = now();