package buyer

import "testing"

// The fixed reply counts what the results header counts (the listings shown),
// and names the larger match total only when the list is cut, so it never
// contradicts "N departamentos".
func TestEditReplyCountsLikeTheResultsHeader(t *testing.T) {
	cases := []struct {
		name     string
		restore  bool
		shown    int
		branches []BranchReport
		want     string
	}{
		{"none", false, 0, nil, "Saqué esa condición. Ahora no hay avisos con lo que pediste."},
		{"one", false, 1, []BranchReport{{Matches: 1}}, "Saqué esa condición. Ahora es 1."},
		{"all shown", false, 4, []BranchReport{{Matches: 3, Unconfirmed: 1}}, "Saqué esa condición. Ahora son 4."},
		{"cut list", false, 10, []BranchReport{{Matches: 30}, {Matches: 2, Unconfirmed: 2}}, "Saqué esa condición. Coinciden 34 avisos; te muestro los 10 más relevantes."},
		{"restore", true, 4, []BranchReport{{Matches: 4}}, "Volví a sumar esa condición. Ahora son 4."},
	}
	for _, c := range cases {
		if got := editReply(c.restore, c.shown, c.branches); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}
