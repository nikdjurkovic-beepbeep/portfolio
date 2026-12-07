-- Section categories: a category flagged as a section owns the URL folder /<slug>/.
-- Its hub page lives at /<slug>/ and every page assigned to it lives at /<slug>/<page-slug>/.
-- Membership is derived from the page path, so it can never disagree with the live URL.

ALTER TABLE terms ADD COLUMN section INTEGER NOT NULL DEFAULT 0;   -- 1 = section category (drives URLs)
ALTER TABLE terms ADD COLUMN hub_page_id INTEGER;                  -- pages.id of the hub page at /<slug>/
ALTER TABLE terms ADD COLUMN cta TEXT NOT NULL DEFAULT '';         -- link text on the hub cards, e.g. "Read the study →"
