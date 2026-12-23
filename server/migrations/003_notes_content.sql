-- Notes move to a new `content` column so we can store longer, formatted text.
-- `body` is kept for now and will be dropped in a later release.
ALTER TABLE notes ADD COLUMN content TEXT;
UPDATE notes SET content = body WHERE content IS NOT NULL;
