-- Storage DELETE policy for story-media
drop policy if exists "Anyone can delete story media" on storage.objects;
create policy "Anyone can delete story media" on storage.objects
  for delete using (bucket_id = 'story-media');
