-- The listing's main photo, a URL on the portal's CDN that the result card
-- shows. Nullable: agency entries and older scrapes have none.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS image_url text;
