-- Hub Recsa: perfiles de equipo sin obligación de tener cuenta.
-- Ejecutar en Supabase > SQL Editor después de team-directory.sql.
-- Agrega un ID propio para admitir varias personas sin user_id.
alter table public.hub_user_profiles add column if not exists id uuid;
update public.hub_user_profiles set id = gen_random_uuid() where id is null;
alter table public.hub_user_profiles alter column id set default gen_random_uuid();
alter table public.hub_user_profiles alter column id set not null;

-- Cambia la clave principal de user_id a id; user_id queda opcional y único
-- para mantener el vínculo de las cuentas autenticadas.
alter table public.hub_user_profiles drop constraint if exists hub_user_profiles_pkey;
alter table public.hub_user_profiles add constraint hub_user_profiles_pkey primary key (id);
alter table public.hub_user_profiles alter column user_id drop not null;
alter table public.hub_user_profiles drop constraint if exists hub_user_profiles_user_id_fkey;
alter table public.hub_user_profiles
  add constraint hub_user_profiles_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete set null;
create unique index if not exists hub_user_profiles_user_id_uidx
  on public.hub_user_profiles(user_id);

-- Las personas retiradas se archivan para poder restaurarlas y preservar historial.
alter table public.hub_user_profiles add column if not exists active boolean not null default true;
alter table public.hub_user_profiles add column if not exists archived_at timestamptz;
alter table public.hub_user_profiles add column if not exists created_by uuid references auth.users(id) on delete set null;

grant select, insert, update on public.hub_user_profiles to authenticated, service_role;
