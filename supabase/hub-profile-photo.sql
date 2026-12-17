-- Miniatura JPEG del perfil. Usa los permisos existentes del directorio.
alter table public.hub_user_profiles
  add column if not exists avatar_jpeg text
  check (avatar_jpeg is null or
    (octet_length(avatar_jpeg) <= 65536 and
     avatar_jpeg ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]+=*$'));
notify pgrst, 'reload schema';
