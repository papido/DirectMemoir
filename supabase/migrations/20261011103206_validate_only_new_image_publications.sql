-- Preserve safety checks for new publications without blocking unrelated updates.
CREATE OR REPLACE FUNCTION moderation_private.enforce_approved_images()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_url text; v_previous_urls text[] := ARRAY[]::text[];
BEGIN
  IF auth.uid() IS NULL THEN
    -- Signup metadata is user-editable. Do not publish an unapproved avatar
    -- through the privileged Auth profile-creation trigger.
    IF TG_TABLE_NAME='profiles' THEN
      IF NEW.avatar_url IS NOT NULL
        AND NEW.avatar_url !~ '^https://api[.]dicebear[.]com/[0-9]+[.](x|[0-9]+)/bottts/(png|svg)[?]seed='
        AND NOT EXISTS(SELECT 1 FROM moderation_private.approved_images WHERE url=NEW.avatar_url) THEN
        NEW.avatar_url := 'https://api.dicebear.com/7.x/bottts/png?seed=' || NEW.id::text;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- Updating credits, reservations or prompts does not publish unchanged photos.
  -- Do not approve these URLs globally: copying one into another row is still checked.
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(image), ARRAY[]::text[]) INTO v_previous_urls
    FROM moderation_private.image_urls(to_jsonb(OLD)) AS image;
  END IF;
  FOR v_url IN SELECT DISTINCT * FROM moderation_private.image_urls(to_jsonb(NEW)) LOOP
    IF NOT (v_url = ANY(v_previous_urls))
      AND v_url !~ '^https://api[.]dicebear[.]com/[0-9]+[.](x|[0-9]+)/bottts/(png|svg)[?]seed='
      AND NOT EXISTS(SELECT 1 FROM moderation_private.approved_images WHERE url=v_url) THEN
      RAISE EXCEPTION 'Photo safety check required. Update the app and upload the photo again';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
