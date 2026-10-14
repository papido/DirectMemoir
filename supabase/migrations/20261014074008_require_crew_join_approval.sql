-- Requests remain private and never grant access to room content before approval.
CREATE TABLE moderation_private.crew_join_requests (
  room_id uuid NOT NULL REFERENCES public.story_rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  PRIMARY KEY (room_id, user_id)
);
ALTER TABLE moderation_private.crew_join_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moderation_private.crew_join_requests FROM PUBLIC, anon, authenticated;
CREATE INDEX crew_join_requests_pending ON moderation_private.crew_join_requests(room_id, requested_at)
  WHERE status = 'pending';

CREATE FUNCTION moderation_private.request_crew_join(p_code text, p_user_id uuid, p_username text, p_avatar_url text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room public.story_rooms%ROWTYPE; v_user uuid := auth.uid(); v_count integer;
BEGIN
  IF v_user IS NULL OR v_user IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  IF p_code IS NULL OR trim(p_code) !~ '^[a-zA-Z0-9_-]{6,64}$' THEN RAISE EXCEPTION 'Enter a valid crew code'; END IF;
  SELECT * INTO v_room FROM public.story_rooms
  WHERE left(id::text, length(trim(p_code))) = lower(trim(p_code))
    OR lower(legacy_code) = lower(trim(p_code))
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF NOT moderation_private.room_available(v_room.id, v_user) THEN
    RAISE EXCEPTION 'This crew is unavailable to your account.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.room_members WHERE room_id = v_room.id AND user_id = v_user)
    OR v_room.created_by = v_user THEN
    RETURN jsonb_build_object('success', true, 'room', to_jsonb(v_room));
  END IF;
  SELECT count(*) INTO v_count FROM public.room_members WHERE room_id = v_room.id;
  IF v_count >= 3 THEN
    RETURN jsonb_build_object('success', false, 'error', 'crew_limit_reached', 'message', 'Room is full (Max 3 members)');
  END IF;
  INSERT INTO public.profiles(id, username, avatar_url)
    VALUES(v_user, coalesce(p_username, 'Director'), p_avatar_url) ON CONFLICT(id) DO NOTHING;
  INSERT INTO moderation_private.crew_join_requests(room_id, user_id)
    VALUES(v_room.id, v_user)
    ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'pending', requested_at = now(), reviewed_by = NULL, reviewed_at = NULL
    WHERE crew_join_requests.status <> 'pending';
  RETURN jsonb_build_object('success', false, 'pending', true, 'room_id', v_room.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.join_room_v2(p_code text, p_user_id uuid, p_username text DEFAULT NULL, p_avatar_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.request_crew_join(p_code, p_user_id, p_username, p_avatar_url);
$$;

CREATE FUNCTION moderation_private.pending_crew_joins(p_room_id uuid)
RETURNS TABLE(user_id uuid, username text, avatar_url text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT moderation_private.room_available(p_room_id, auth.uid()) OR NOT (
    EXISTS (SELECT 1 FROM public.room_members m WHERE m.room_id = p_room_id AND m.user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.story_rooms r WHERE r.id = p_room_id AND r.created_by = auth.uid())
  ) THEN RAISE EXCEPTION 'Crew membership required'; END IF;
  RETURN QUERY SELECT q.user_id, coalesce(p.username, 'Director'), p.avatar_url
    FROM moderation_private.crew_join_requests q LEFT JOIN public.profiles p ON p.id = q.user_id
    WHERE q.room_id = p_room_id AND q.status = 'pending'
      AND moderation_private.room_available(p_room_id, q.user_id)
    ORDER BY q.requested_at;
END;
$$;
CREATE FUNCTION public.get_pending_crew_joins(p_room_id uuid)
RETURNS TABLE(user_id uuid, username text, avatar_url text)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT * FROM moderation_private.pending_crew_joins(p_room_id);
$$;

CREATE FUNCTION moderation_private.review_crew_join(p_room_id uuid, p_user_id uuid, p_approve boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_room public.story_rooms%ROWTYPE; v_status text;
BEGIN
  SELECT * INTO v_room FROM public.story_rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found'; END IF;
  IF auth.uid() IS NULL OR NOT moderation_private.room_available(p_room_id, auth.uid()) OR NOT (
    v_room.created_by = auth.uid() OR EXISTS (
      SELECT 1 FROM public.room_members WHERE room_id = p_room_id AND user_id = auth.uid()
    )
  ) THEN RAISE EXCEPTION 'Crew membership required'; END IF;
  SELECT status INTO v_status FROM moderation_private.crew_join_requests
    WHERE room_id = p_room_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_status <> 'pending' THEN RAISE EXCEPTION 'This request has already been reviewed'; END IF;
  IF p_approve IS NULL THEN RAISE EXCEPTION 'Choose approve or reject'; END IF;
  IF p_approve AND NOT moderation_private.room_available(p_room_id, p_user_id) THEN
    RAISE EXCEPTION 'This account cannot join this crew';
  END IF;
  UPDATE moderation_private.crew_join_requests
    SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
        reviewed_by = auth.uid(), reviewed_at = now()
    WHERE room_id = p_room_id AND user_id = p_user_id;
  IF p_approve THEN
    INSERT INTO public.room_members(room_id, user_id) VALUES(p_room_id, p_user_id) ON CONFLICT DO NOTHING;
    IF v_room.status = 'lobby' AND NOT (p_user_id = ANY(coalesce(v_room.turn_order, '{}'::uuid[]))) THEN
      UPDATE public.story_rooms SET turn_order = array_append(coalesce(turn_order, '{}'::uuid[]), p_user_id)
        WHERE id = p_room_id;
    END IF;
  END IF;
END;
$$;
CREATE FUNCTION public.review_crew_join(p_room_id uuid, p_user_id uuid, p_approve boolean)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.review_crew_join(p_room_id, p_user_id, p_approve);
$$;

CREATE FUNCTION moderation_private.my_crew_join_status(p_room_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT status FROM moderation_private.crew_join_requests WHERE room_id = p_room_id AND user_id = (SELECT auth.uid());
$$;
CREATE FUNCTION public.get_my_crew_join_status(p_room_id uuid)
RETURNS text LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT moderation_private.my_crew_join_status(p_room_id);
$$;

-- Old RPCs and direct inserts must also require approval. Existing memberships
-- and room creation remain valid; trusted server operations have no auth.uid().
CREATE FUNCTION moderation_private.require_join_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.room_id = OLD.room_id AND NEW.user_id = OLD.user_id THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.room_members WHERE room_id = NEW.room_id AND user_id = NEW.user_id) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.story_rooms WHERE id = NEW.room_id AND created_by = NEW.user_id AND created_by = auth.uid()) THEN RETURN NEW; END IF;
  IF NOT moderation_private.room_available(NEW.room_id, NEW.user_id) OR NOT EXISTS (
    SELECT 1 FROM moderation_private.crew_join_requests
    WHERE room_id = NEW.room_id AND user_id = NEW.user_id AND status = 'approved'
  ) THEN RAISE EXCEPTION 'Crew membership requires approval'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_crew_join_approval BEFORE INSERT OR UPDATE ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION moderation_private.require_join_approval();

CREATE FUNCTION moderation_private.revoke_join_approval_after_leave()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE moderation_private.crew_join_requests SET status = 'rejected'
    WHERE room_id = OLD.room_id AND user_id = OLD.user_id AND status = 'approved';
  RETURN OLD;
END;
$$;
CREATE TRIGGER revoke_crew_join_approval AFTER DELETE ON public.room_members
  FOR EACH ROW EXECUTE FUNCTION moderation_private.revoke_join_approval_after_leave();

REVOKE ALL ON FUNCTION moderation_private.request_crew_join(text,uuid,text,text),
  moderation_private.pending_crew_joins(uuid), moderation_private.review_crew_join(uuid,uuid,boolean),
  moderation_private.my_crew_join_status(uuid), moderation_private.require_join_approval(), moderation_private.revoke_join_approval_after_leave(),
  public.join_room_v2(text,uuid,text,text), public.get_pending_crew_joins(uuid),
  public.review_crew_join(uuid,uuid,boolean), public.get_my_crew_join_status(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION moderation_private.request_crew_join(text,uuid,text,text),
  moderation_private.pending_crew_joins(uuid), moderation_private.review_crew_join(uuid,uuid,boolean),
  moderation_private.my_crew_join_status(uuid), public.join_room_v2(text,uuid,text,text),
  public.get_pending_crew_joins(uuid), public.review_crew_join(uuid,uuid,boolean), public.get_my_crew_join_status(uuid)
  TO authenticated;
