package listing_test

import (
	"fmt"
	"testing"

	"github.com/Grupo-6-Seminario/proyecto-angus-back/internal/listing"
)

// rental is a rent of amount over area m² in Congreso.
func rental(url, currency string, amount, area float64) listing.Listing {
	return listing.Listing{
		URL: url, Neighborhood: "congreso", Operation: "alquiler",
		Price: listing.Money{Amount: &amount, Currency: currency}, CoveredAreaM2: &area,
	}
}

// congreso is five rents at $16.000 per m², the median the others compare to.
func congreso() []listing.Listing {
	var market []listing.Listing
	for i := range 5 {
		market = append(market, rental(fmt.Sprintf("market-%d", i), "ARS", 800000, 50))
	}
	return market
}

// dollarRents is six rents at US$16 per m², in the same barrio.
func dollarRents() []listing.Listing {
	var market []listing.Listing
	for i := range 6 {
		market = append(market, rental(fmt.Sprintf("usd-%d", i), "USD", 800, 50))
	}
	return market
}

func TestPriceAlerts(t *testing.T) {
	tests := []struct {
		name   string
		market []listing.Listing
		url    string
		want   *listing.PriceAlert
	}{
		{
			// The worked example: Perón 1686, $700.000 for 98 m², is
			// $7.143 per m², 55% under $16.000.
			name:   "a rent under half the barrio's median per m²",
			market: append(congreso(), rental("peron", "ARS", 700000, 98)),
			url:    "peron",
			want:   &listing.PriceAlert{BelowMedianPct: 55},
		},
		{
			name:   "a rent just over half the median",
			market: append(congreso(), rental("fair", "ARS", 420000, 50)),
			url:    "fair",
		},
		{
			// $650 for 49 m² is a dollar rent read as pesos, not an offer.
			name:   "a price under a tenth of the median is a data error",
			market: append(congreso(), rental("typo", "ARS", 650, 49)),
			url:    "typo",
		},
		{
			// Beside six dollar rents at US$16 per m², a mixed median would
			// be dollars and $6.000 per m² would not look cheap.
			name:   "pesos compare only with pesos",
			market: append(append(congreso(), dollarRents()...), rental("pesos", "ARS", 300000, 50)),
			url:    "pesos",
			want:   &listing.PriceAlert{BelowMedianPct: 63},
		},
		{
			name:   "a barrio with too few other rents has no median to trust",
			market: append(congreso()[:4], rental("few", "ARS", 300000, 50)),
			url:    "few",
		},
		{
			name: "a rent without an area has no price per m²",
			market: append(congreso(), listing.Listing{URL: "no-area", Neighborhood: "congreso", Operation: "alquiler",
				Price: listing.Money{Amount: new(float64(100000)), Currency: "ARS"}}),
			url: "no-area",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := listing.PriceAlerts(tt.market)[tt.url]
			if (got == nil) != (tt.want == nil) || got != nil && *got != *tt.want {
				t.Fatalf("PriceAlerts()[%q] = %+v, want %+v", tt.url, got, tt.want)
			}
		})
	}
}

// A large home asks less per m² than a studio, so it is compared with homes of
// its size: $7.000 per m² is cheap beside $25.000 studios, not beside 150 m²
// homes at $12.000.
func TestPriceAlertsCompareHomesOfASimilarSize(t *testing.T) {
	var market []listing.Listing
	for i := range 10 {
		market = append(market, rental(fmt.Sprintf("studio-%d", i), "ARS", 1000000, 40))
	}
	for i := range 5 {
		market = append(market, rental(fmt.Sprintf("large-%d", i), "ARS", 1800000, 150))
	}
	market = append(market, rental("large", "ARS", 1050000, 150))
	if got := listing.PriceAlerts(market)["large"]; got != nil {
		t.Fatalf("want no alert beside homes of its size, got %+v", got)
	}
}

// The total area stands in when the ad publishes no covered area.
func TestPriceAlertsReadTheTotalAreaWithoutACoveredOne(t *testing.T) {
	amount, area := 300000.0, 60.0
	cheap := listing.Listing{URL: "total", Neighborhood: "congreso", Operation: "alquiler",
		Price: listing.Money{Amount: &amount, Currency: "ARS"}, TotalAreaM2: &area}
	got := listing.PriceAlerts(append(congreso(), cheap))["total"]
	if got == nil || got.BelowMedianPct != 69 {
		t.Fatalf("want a 69%% alert from $5.000 per m², got %+v", got)
	}
}
