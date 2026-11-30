package postgres

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
)

// AdvertiserProfile is one line of data/advertisers.jsonl: what an agency's
// microsite on the portal says. A zero count or year means it did not say.
type AdvertiserProfile struct {
	Agency         string    `json:"agency"`
	Microsite      string    `json:"microsite,omitempty"`
	ActiveListings int       `json:"active_listings,omitempty"`
	PublishesSince int       `json:"publishes_since,omitempty"`
	Plan           string    `json:"plan,omitempty"`
	Level          int       `json:"level,omitempty"`
	Ratings        int       `json:"ratings,omitempty"`
	NoProfile      bool      `json:"no_profile,omitempty"`
	ScrapedAt      time.Time `json:"scraped_at"`
}

// SaveAdvertiserProfiles replaces the profile of every agency already in the
// catalog and reports how many it saved. A profile of an agency with no
// listing here is skipped: it describes nothing a search can show.
func (s *Store) SaveAdvertiserProfiles(ctx context.Context, profiles []AdvertiserProfile) (int, error) {
	saved := 0
	err := s.inTx(ctx, func(tx pgx.Tx) error {
		for _, p := range profiles {
			tag, err := tx.Exec(ctx, `
				INSERT INTO advertiser_profiles (agency_id, microsite, active_listings, publishes_since, plan, level, ratings, no_profile, scraped_at)
				SELECT id, $2, $3, $4, $5, $6, $7, $8, $9 FROM agencies WHERE name = $1
				ON CONFLICT (agency_id) DO UPDATE SET
					microsite = EXCLUDED.microsite, active_listings = EXCLUDED.active_listings,
					publishes_since = EXCLUDED.publishes_since, plan = EXCLUDED.plan, level = EXCLUDED.level,
					ratings = EXCLUDED.ratings, no_profile = EXCLUDED.no_profile, scraped_at = EXCLUDED.scraped_at`,
				p.Agency, nullable(p.Microsite), positive(p.ActiveListings), positive(p.PublishesSince),
				nullable(p.Plan), positive(p.Level), positive(p.Ratings), p.NoProfile, p.ScrapedAt)
			if err != nil {
				return fmt.Errorf("postgres: save advertiser %q: %w", p.Agency, err)
			}
			saved += int(tag.RowsAffected())
		}
		return nil
	})
	return saved, err
}

// positive stores an unstated (zero) count as NULL.
func positive(n int) *int {
	if n <= 0 {
		return nil
	}
	return &n
}
