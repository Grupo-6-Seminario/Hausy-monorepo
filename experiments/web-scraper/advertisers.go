package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-rod/rod"
)

// Advertiser is what a ZonaProp microsite says about who publishes a listing.
// A zero count or year means the microsite did not say; an empty Microsite
// means the listing names no microsite at all, as an owner's ad may not.
type Advertiser struct {
	Agency         string `json:"agency"`
	Microsite      string `json:"microsite,omitempty"`
	ActiveListings int    `json:"active_listings,omitempty"`
	PublishesSince int    `json:"publishes_since,omitempty"`
	Plan           string `json:"plan,omitempty"`
	Level          int    `json:"level,omitempty"`
	Ratings        int    `json:"ratings,omitempty"`
	// NoProfile means the listing links a microsite ZonaProp does not serve.
	NoProfile bool      `json:"no_profile,omitempty"`
	ScrapedAt time.Time `json:"scraped_at"`
}

const advertisersFile = "../../data/advertisers.jsonl"

// The microsite states its record in prose; these read it.
var (
	activeListingsText = regexp.MustCompile(`(?m)^([\d.]+) .+ - Propiedades e inmuebles`)
	publishesSinceText = regexp.MustCompile(`Publica desde (\d{4})`)
	planText           = regexp.MustCompile(`(?m)^Anunciante (\p{L}+)$`)
	levelText          = regexp.MustCompile(`(?m)^Nivel (\d+)$`)
	ratingsText        = regexp.MustCompile(`Ver ([\d.]+) calificaci`)
)

// readMicrosite fills what the microsite's visible text states.
func readMicrosite(a *Advertiser, text string) {
	if strings.Contains(text, "No encontramos la página") {
		a.NoProfile = true
		return
	}
	number := func(re *regexp.Regexp) int {
		m := re.FindStringSubmatch(text)
		if m == nil {
			return 0
		}
		n, _ := strconv.Atoi(strings.ReplaceAll(m[1], ".", ""))
		return n
	}
	a.ActiveListings = number(activeListingsText)
	a.PublishesSince = number(publishesSinceText)
	a.Level = number(levelText)
	a.Ratings = number(ratingsText)
	if m := planText.FindStringSubmatch(text); m != nil {
		a.Plan = m[1]
	}
}

// scrapeAdvertisers visits one listing per advertiser in the catalog, follows
// it to the advertiser's microsite and appends what that says. It resumes:
// advertisers already in the output are skipped.
func scrapeAdvertisers(catalogPath, outPath string) error {
	urls, order, err := listingsPerAgency(catalogPath)
	if err != nil {
		return err
	}
	done, err := advertisersDone(outPath)
	if err != nil {
		return err
	}
	out, err := os.OpenFile(outPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer out.Close()
	encoder := json.NewEncoder(out)
	encoder.SetEscapeHTML(false)

	browser, l, err := startBrowser()
	if err != nil {
		return err
	}
	defer l.Kill()
	defer browser.Close()
	page, err := newPage(browser)
	if err != nil {
		return err
	}
	defer page.Close()

	failures := 0
	for i, agency := range order {
		if done[agency] {
			continue
		}
		advertiser := Advertiser{Agency: agency}
		if err := readAdvertiser(page, urls[agency], &advertiser); err != nil {
			failures++
			fmt.Printf("[%d/%d] %s: %v\n", i+1, len(order), agency, err)
			continue
		}
		// A row read nothing from is left out so the next run retries it.
		if advertiser.ActiveListings == 0 && !advertiser.NoProfile {
			failures++
			fmt.Printf("[%d/%d] %s: nothing read from %q\n", i+1, len(order), agency, advertiser.Microsite)
			continue
		}
		advertiser.ScrapedAt = time.Now().UTC()
		if err := encoder.Encode(advertiser); err != nil {
			return err
		}
		fmt.Printf("[%d/%d] %s: %d avisos, desde %d\n", i+1, len(order), agency, advertiser.ActiveListings, advertiser.PublishesSince)
	}
	if failures > 0 {
		fmt.Printf("%d advertisers failed; run again to retry them\n", failures)
	}
	return nil
}

// readAdvertiser finds the microsite path in one of the agency's listings,
// whose link to it is script, not an href, then reads the microsite. A listing
// taken down since the catalog was scraped names no microsite, so the next one
// is tried.
func readAdvertiser(page *rod.Page, listingURLs []string, a *Advertiser) error {
	path := ""
	for _, listingURL := range listingURLs {
		if err := navigate(page, listingURL); err != nil {
			return err
		}
		found, err := page.Eval(`() => (document.documentElement.innerHTML.match(/\/inmobiliarias\/[^"'\s<>\\]+/) || [''])[0]`)
		time.Sleep(requestDelay)
		if err != nil {
			return err
		}
		if path = found.Value.Str(); path != "" {
			break
		}
	}
	if path == "" {
		return nil
	}
	a.Microsite = "https://www.zonaprop.com.ar" + path
	if err := navigate(page, a.Microsite); err != nil {
		return err
	}
	text, err := page.Eval(`() => document.body.innerText`)
	time.Sleep(requestDelay)
	if err != nil {
		return err
	}
	readMicrosite(a, text.Value.Str())
	return nil
}

// listingsPerAgency is up to three listing URLs of each agency, in catalog order.
func listingsPerAgency(path string) (map[string][]string, []string, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, nil, err
	}
	defer file.Close()
	urls := map[string][]string{}
	var order []string
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 1<<20), 1<<24)
	for scanner.Scan() {
		var p Property
		if err := json.Unmarshal(scanner.Bytes(), &p); err != nil {
			return nil, nil, err
		}
		if p.Agency == "" || len(urls[p.Agency]) == 3 {
			continue
		}
		if urls[p.Agency] == nil {
			order = append(order, p.Agency)
		}
		urls[p.Agency] = append(urls[p.Agency], p.URL)
	}
	return urls, order, scanner.Err()
}

func advertisersDone(path string) (map[string]bool, error) {
	done := map[string]bool{}
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return done, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		var a Advertiser
		if json.Unmarshal(scanner.Bytes(), &a) == nil {
			done[a.Agency] = true
		}
	}
	return done, scanner.Err()
}
