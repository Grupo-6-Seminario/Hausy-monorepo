package postgres_test

import (
	"context"
	"testing"
	"time"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/agency"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/auth"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/listing"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/quality"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/search"
	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/store/postgres"
)

// A listing carries what its advertiser's microsite says: a record, no public
// profile, or nothing when the advertiser was never read.
func TestCandidatesCarryTheAdvertisersProfile(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	for url, agency := range map[string]string{"https://ex.test/yacoub": "Yacoub", "https://ex.test/juan": "Juan", "https://ex.test/unread": "Sin leer"} {
		if err := store.Save(ctx, listing.Listing{Source: "zonaprop", URL: url, Neighborhood: "congreso", Agency: agency, Description: "Departamento.",
			Operation: "alquiler", Price: listing.Money{Amount: float64Ptr(700000), Currency: "ARS"}, ScrapedAt: time.Date(2026, 11, 29, 0, 0, 0, 0, time.UTC)}); err != nil {
			t.Fatal(err)
		}
		if err := store.SaveReview(ctx, url, quality.Review{Status: quality.Passed}); err != nil {
			t.Fatal(err)
		}
	}
	read := time.Date(2026, 11, 29, 23, 57, 0, 0, time.UTC)
	saved, err := store.SaveAdvertiserProfiles(ctx, []postgres.AdvertiserProfile{
		{Agency: "Yacoub", Microsite: "https://www.zonaprop.com.ar/inmobiliarias/yacoub_17161084-inmuebles.html", ActiveListings: 15182, PublishesSince: 2012, Plan: "Premier", Level: 4, Ratings: 834, ScrapedAt: read},
		{Agency: "Juan", Microsite: "https://www.zonaprop.com.ar/inmobiliarias/juan_30635563-inmuebles.html", NoProfile: true, ScrapedAt: read},
		{Agency: "Not in the catalog", ActiveListings: 3, ScrapedAt: read},
	})
	if err != nil || saved != 2 {
		t.Fatalf("want 2 profiles saved for catalog agencies, got %d (%v)", saved, err)
	}
	// Loading again replaces rather than duplicates.
	if _, err := store.SaveAdvertiserProfiles(ctx, []postgres.AdvertiserProfile{{Agency: "Yacoub", ActiveListings: 15200, PublishesSince: 2012, ScrapedAt: read}}); err != nil {
		t.Fatal(err)
	}

	got, err := store.Candidates(ctx, search.Query{Neighborhoods: []string{"congreso"}})
	if err != nil {
		t.Fatal(err)
	}
	byURL := map[string]listing.Listing{}
	for _, c := range got {
		byURL[c.Listing.URL] = c.Listing
	}
	yacoub, juan, unread := byURL["https://ex.test/yacoub"], byURL["https://ex.test/juan"], byURL["https://ex.test/unread"]
	if yacoub.AdvertiserListings == nil || *yacoub.AdvertiserListings != 15200 || yacoub.AdvertiserSince == nil || *yacoub.AdvertiserSince != 2012 || yacoub.AdvertiserNoProfile {
		t.Errorf("Yacoub: want 15200 listings since 2012, got %v %v %v", yacoub.AdvertiserListings, yacoub.AdvertiserSince, yacoub.AdvertiserNoProfile)
	}
	if !juan.AdvertiserNoProfile || juan.AdvertiserListings != nil || juan.AdvertiserSince != nil {
		t.Errorf("Juan: want no public profile and no record, got %v %v %v", juan.AdvertiserListings, juan.AdvertiserSince, juan.AdvertiserNoProfile)
	}
	if unread.AdvertiserNoProfile || unread.AdvertiserListings != nil || unread.AdvertiserSince != nil {
		t.Errorf("unread: want nothing, got %v %v %v", unread.AdvertiserListings, unread.AdvertiserSince, unread.AdvertiserNoProfile)
	}
}

// A listing an agency manages in Hausy is not the portal's, so a scraped
// agency of the same name lends it no record.
func TestAManagedListingCarriesNoPortalProfile(t *testing.T) {
	store := openTestStore(t)
	ctx := context.Background()
	realtor, err := auth.NewLocal(store).SignUp(ctx, auth.Registration{Email: uniqueEmail(), Password: "alquileres-caba", Name: "Yacoub", Role: auth.RoleRealtor})
	if err != nil {
		t.Fatal(err)
	}
	created, err := store.Add(ctx, agency.Owner{ID: realtor.ID, Name: realtor.Name}, postgresAgencyPropertyInput())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.SaveAdvertiserProfiles(ctx, []postgres.AdvertiserProfile{{Agency: "Yacoub", ActiveListings: 15182, PublishesSince: 2012, ScrapedAt: time.Now()}}); err != nil {
		t.Fatal(err)
	}
	got, err := store.Candidates(ctx, search.Query{Neighborhoods: []string{created.Neighborhood}})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || !got[0].Listing.Managed || got[0].Listing.AdvertiserListings != nil || got[0].Listing.AdvertiserSince != nil {
		t.Fatalf("want the managed listing without a portal record, got %+v", got)
	}
}
