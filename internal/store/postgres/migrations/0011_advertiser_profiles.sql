-- What the portal's microsite says about an agency that publishes listings,
-- read by the scraper's -advertisers mode (data/advertisers.jsonl). An agency
-- without a row was never read; no_profile means the portal serves no
-- microsite for it. The counts are NULL when the microsite did not state them.
CREATE TABLE IF NOT EXISTS advertiser_profiles (
    agency_id       bigint PRIMARY KEY REFERENCES agencies (id) ON DELETE CASCADE,
    microsite       text,
    active_listings integer,
    publishes_since integer,
    plan            text,
    level           integer,
    ratings         integer,
    no_profile      boolean NOT NULL DEFAULT false,
    scraped_at      timestamptz NOT NULL
);
