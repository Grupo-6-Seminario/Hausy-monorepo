package listing

import (
	"math"
	"slices"
)

// PriceAlert flags a rent far below what its barrio asks, the commonest bait
// in a fake ad. BelowMedianPct is how far its price per m² sits under the
// median of comparable listings.
type PriceAlert struct {
	BelowMedianPct int `json:"below_median_pct"`
}

// A median needs this many other comparable listings before it says anything.
const minComparables = 5

// PriceAlerts flags, keyed by URL, the listings in market whose price per m²
// is under half the median of the other comparable ones: same neighborhood,
// operation and currency, and between half and one and a half times its area,
// since a large home always asks less per m² than a studio. Under a tenth of
// the median is a misread price, such as dollars stored as pesos, not an offer.
func PriceAlerts(market []Listing) map[string]*PriceAlert {
	type group struct{ neighborhood, operation, currency string }
	type priced struct {
		url         string
		area, perM2 float64
	}
	groups := map[group][]priced{}
	for _, l := range market {
		area := l.CoveredAreaM2
		if area == nil {
			area = l.TotalAreaM2
		}
		if l.Price.Amount == nil || area == nil || *area <= 0 || *l.Price.Amount <= 0 {
			continue
		}
		g := group{l.Neighborhood, l.Operation, l.Price.Currency}
		groups[g] = append(groups[g], priced{l.URL, *area, *l.Price.Amount / *area})
	}
	alerts := map[string]*PriceAlert{}
	for _, homes := range groups {
		for i, home := range homes {
			var comparable []float64
			for j, other := range homes {
				if j != i && other.area >= home.area/2 && other.area <= home.area*1.5 {
					comparable = append(comparable, other.perM2)
				}
			}
			if len(comparable) < minComparables {
				continue
			}
			m := median(comparable)
			if home.perM2 < m/2 && home.perM2 >= m/10 {
				alerts[home.url] = &PriceAlert{BelowMedianPct: int(math.Round((1 - home.perM2/m) * 100))}
			}
		}
	}
	return alerts
}

func median(v []float64) float64 {
	s := slices.Sorted(slices.Values(v))
	if len(s)%2 == 1 {
		return s[len(s)/2]
	}
	return (s[len(s)/2-1] + s[len(s)/2]) / 2
}
