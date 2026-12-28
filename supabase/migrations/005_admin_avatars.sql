-- 005: admin profile pictures (applied)
-- Public "avatars" bucket; an admin can only upload/replace/delete files in
-- their own folder (avatars/<user id>/...). The picture's URL is kept in the
-- admin's auth user metadata (avatar_url), so no table is needed.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 1048576,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "admins upload own avatar" on storage.objects;
create policy "admins upload own avatar" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and public.is_admin() and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "admins update own avatar" on storage.objects;
create policy "admins update own avatar" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and public.is_admin() and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "admins delete own avatar" on storage.objects;
create policy "admins delete own avatar" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and public.is_admin() and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "admins list own avatar" on storage.objects;
create policy "admins list own avatar" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
