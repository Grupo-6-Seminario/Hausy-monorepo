package main

import (
	"encoding/json"
	"fmt"
	"os"
)

// probeScript reports what a listing page actually exposes, so the extraction
// selectors are written against the real document instead of a guess. ZonaProp
// ships obfuscated class names that rotate, so anything structured the page
// already carries (JSON-LD, an embedded state blob, stable data attributes) is
// a far better anchor than a CSS class.
const probeScript = `() => {
	const dump = (root, depth) => {
		if (!root || depth > 3) return null;
		return {
			tag: root.tagName, id: root.id || '', qa: root.getAttribute('data-qa') || '',
			cls: (root.className && root.className.toString ? root.className.toString() : '').slice(0, 60),
			text: (root.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120),
			children: Array.from(root.children).map(c => dump(c, depth + 1)).filter(Boolean),
		};
	};

	const pick = sel => {
		const el = document.querySelector(sel);
		return el ? dump(el, 0) : null;
	};

	return {
		url: location.href,
		priceBlock: pick('#article-container > div'),
		articleHeader: pick('#article-container'),
		iconFeatures: pick('#section-icon-features-property'),
		generalFeatures: pick('#reactGeneralFeatures'),
		mapSection: pick('#map-section'),
		publisher: pick('#reactPublisherData'),
		agencyLead: (document.querySelector('[data-qa="linkMicrositioAnuncianteLeads"], [data-qa="linkMicrositioAnunciante"]') || {}).innerText || '',
		longDescription: (document.querySelector('#longDescription') || {}).innerText || '',
		// Where the photos are: every image the page loads from the CDN, with
		// the nearest ancestors that name it, plus the share image.
		images: Array.from(document.querySelectorAll('img'))
			.map(img => ({ src: img.currentSrc || img.src, srcset: img.getAttribute('srcset') || '', alt: img.alt || '',
				path: [img.parentElement, img.parentElement && img.parentElement.parentElement, img.closest('[id], [data-qa]')]
					.filter(Boolean).map(el => el.tagName + '#' + (el.id || '') + '[' + (el.getAttribute('data-qa') || '') + ']') }))
			.filter(img => /zonapropcdn|naventcdn/.test(img.src)),
		ogImage: (document.querySelector('meta[property="og:image"]') || {}).content || '',
		jsonLdImages: Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
			.map(s => { try { const d = JSON.parse(s.textContent); return d.image || (d['@graph'] || []).map(g => g.image).filter(Boolean); } catch { return null; } })
			.filter(Boolean),
		listingLinks: Array.from(document.querySelectorAll('a[href*="/propiedades/clasificado/"]'), a => a.href).slice(0, 5),
		// Where the advertiser's microsite is, and what any page says in words:
		// a microsite's listing count and seniority are prose, not anchors.
		publisherLinks: Array.from(document.querySelectorAll('#reactPublisherData a, [data-qa^="linkMicrositio"]'), a => ({ text: a.innerText.trim(), href: a.href })),
		micrositePaths: Array.from(new Set(document.documentElement.innerHTML.match(/\/inmobiliarias\/[^"'\s<>\\]+/g) || [])).slice(0, 5),
		bodyText: document.body.innerText.replace(/\n{2,}/g, '\n').slice(0, 4000),
	};
}`

func probe(targetURL string) error {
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

	if err := navigate(page, targetURL); err != nil {
		return err
	}

	result, err := page.Eval(probeScript)
	if err != nil {
		return err
	}

	var dump any
	if err := result.Value.Unmarshal(&dump); err != nil {
		return err
	}

	file, err := os.Create("probe.json")
	if err != nil {
		return err
	}
	defer file.Close()

	encoder := json.NewEncoder(file)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(dump); err != nil {
		return err
	}

	fmt.Println("wrote probe.json")
	return nil
}
