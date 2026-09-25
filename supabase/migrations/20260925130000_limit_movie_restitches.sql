-- The first successful stitch is free; each movie can be stitched five more times.
-- Keep reservations on the server so concurrent requests cannot exceed the limit.
create table public.movie_stitch_usage (
  room_id uuid not null references public.story_rooms(id) on delete cascade,
  movie_id text not null,
  successful_stitches int not null default 0 check (successful_stitches between 0 and 6),
  reserved_request_id uuid,
  reserved_at timestamptz,
  primary key (room_id, movie_id)
);

alter table public.movie_stitch_usage enable row level security;
revoke all on public.movie_stitch_usage from public, anon, authenticated;
grant all on public.movie_stitch_usage to service_role;

create function public.reserve_movie_stitch(
  p_room_id uuid, p_movie_id text, p_request_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_usage public.movie_stitch_usage%rowtype;
begin
  insert into public.movie_stitch_usage (room_id, movie_id, successful_stitches)
  values (
    p_room_id, p_movie_id,
    case when p_movie_id = p_room_id::text and exists (
      select 1 from public.story_rooms
      where id = p_room_id and final_stitch_at is not null
    ) then 1 else 0 end
  ) on conflict (room_id, movie_id) do nothing;

  select * into strict v_usage from public.movie_stitch_usage
  where room_id = p_room_id and movie_id = p_movie_id for update;

  if v_usage.reserved_request_id = p_request_id then
    return jsonb_build_object('accepted', true, 'successful_stitches', v_usage.successful_stitches);
  end if;
  if v_usage.reserved_request_id is not null
    and v_usage.reserved_at > now() - interval '20 minutes' then
    return jsonb_build_object('accepted', false, 'status', 'in_progress');
  end if;
  if v_usage.successful_stitches >= 6 then
    return jsonb_build_object('accepted', false, 'status', 'limit_reached', 'restitches_used', 5);
  end if;

  update public.movie_stitch_usage
  set reserved_request_id = p_request_id, reserved_at = now()
  where room_id = p_room_id and movie_id = p_movie_id;
  return jsonb_build_object('accepted', true, 'successful_stitches', v_usage.successful_stitches);
end;
$$;

create function public.settle_movie_stitch(
  p_room_id uuid, p_movie_id text, p_request_id uuid, p_success boolean
) returns int language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  update public.movie_stitch_usage
  set successful_stitches = successful_stitches + case when p_success then 1 else 0 end,
      reserved_request_id = null, reserved_at = null
  where room_id = p_room_id and movie_id = p_movie_id
    and reserved_request_id = p_request_id
  returning successful_stitches into v_count;
  return v_count;
end;
$$;

revoke all on function public.reserve_movie_stitch(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.settle_movie_stitch(uuid, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.reserve_movie_stitch(uuid, text, uuid) to service_role;
grant execute on function public.settle_movie_stitch(uuid, text, uuid, boolean) to service_role;
