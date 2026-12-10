-- LineVu import stage 3 (spec docs/fitur-linevu-import §6.2, §9): skin photos are written only by the server function
-- (service role) after it checked and re-encoded each photo. Signed-in users keep read access (signed URLs for the
-- profile and comparison views); admins keep delete (permanent customer erasure removes photos first).
-- Max size per object follows the spec (500 KB).
drop policy skin_photos_insert on storage.objects;
drop policy skin_photos_update on storage.objects;
update storage.buckets set file_size_limit = 512000, allowed_mime_types = array['image/webp'] where id = 'skin-photos';
