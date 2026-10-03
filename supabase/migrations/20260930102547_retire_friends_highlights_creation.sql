-- Keep historical Friends Highlights rooms readable and updatable, while
-- preventing older clients from creating or switching rooms to that format.
CREATE OR REPLACE FUNCTION public.require_micro_scene_for_new_rooms()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.project_type IS DISTINCT FROM 'micro_scene' THEN
      RAISE EXCEPTION 'Only Micro-Scene rooms can be created'
        USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.project_type IS DISTINCT FROM NEW.project_type
        AND NEW.project_type IS DISTINCT FROM 'micro_scene' THEN
    RAISE EXCEPTION 'Only Micro-Scene rooms can be created'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.require_micro_scene_for_new_rooms() FROM PUBLIC;

DROP TRIGGER IF EXISTS story_rooms_require_micro_scene ON public.story_rooms;
CREATE TRIGGER story_rooms_require_micro_scene
BEFORE INSERT OR UPDATE OF project_type ON public.story_rooms
FOR EACH ROW EXECUTE FUNCTION public.require_micro_scene_for_new_rooms();
