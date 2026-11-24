# Livspace Design Ideas: collections, taxonomy and information architecture

Reference analysis for the Tatva collection taxonomy. Consolidates three research notes (rooms and modular spaces; areas, surfaces and homes; ideas, advice and taxonomies).

## 1. Purpose, date, method and honesty notes

**Purpose.** Understand how Livspace organises its public design gallery (`/in/design-ideas`), its magazine and the pages that link them, so that Tatva can design its own collection taxonomy, URL grammar and specification schema. This document informs Tatva's own information architecture only. We do not copy Livspace images, text, titles, FAQ answers or card copy. Nothing from Livspace is to be reused as content.

**Date of observation.** 23 Nov 2026 (all three notes). Page text that contains a month ("November, 2026") is templated by Livspace and will change.

**Method.** Text-only fetches through a fetch tool that returns rendered body text passed through a summarising model. About 130 fetches in total across the three notes (roughly 32, 41 and 59). No JavaScript was executed, no images were downloaded, no sign-in was attempted, no browser was used.

**Honesty notes.**

- Anything that lives only in the HTML head (title tag in some cases, meta description, canonical, viewport, hreflang, robots meta, JSON-LD) was not observable. "Not visible" means exactly that, not "absent". FAQ blocks may carry FAQPage markup, but this is unconfirmed.
- All design counts are Livspace-displayed figures (hub card numbers, "N+" in titles or H1s, "Showing N Results" lines, last page numbers). They disagree with each other on several pages and none was verified against a full sitemap enumeration.
- Sitemap totals are estimates. `/in/sitemap-design-ideas.xml` is about 6.85 million characters; only five windows of 100,000 characters were read. The magazine, hyperlocal and products sitemaps were also read in part. Where a count comes from a sitemap it is labelled "sitemap estimate".
- Counts of FAQ questions and cards per page are as transcribed by the summarising model and may be off by one or two.
- Page 2 content was never verified: one `?page=2` fetch returned the same first cards as page 1 (cache or client-side swap unknown), and another was blocked by the tool's permission layer, not by the site.
- Not fetched: 14 of the 29 kitchen and modular sub-collections, most surface children, image sitemaps, finishes and handles offering pages, shop category pages, Livspace TV pages, portfolio pages, hyperlocal pages, any `/tag/` page, `/type/decor-and-inspiration`, `/type/expert-advice`, and about 20 magazine categories. Section 11 lists what was read.
- Inferences are marked "(inferred)". Figures quoted from Livspace pages (starting prices, warranty claims, customer counts) are Livspace claims and are not verified.

## 2. Information architecture

### 2.1 Hub

`/in/design-ideas`. H1 "Home Interior Design". No breadcrumbs. A grid of 28 category cards, each showing an image, a label and an "N Designs" count, collapsed behind a "View More Spaces" control (inferred). Below the grid: a Space Saving row (11 cards), "Top Trending" (18 cards), "Recently Added" (18 cards), a budget image block, service and calculator blocks, and two FAQ blocks (4 to 5 and 10 questions). Hub design cards carry an image, a title and a consultation label; the whole card is one link. No filters or sort for designs; the only filter-like widget is the city directory (All 136, North 38, East 15, West 30, South 45, plus an A to Z bar), which belongs to the footer locations block.

### 2.2 Four navigation groups

The Design Ideas mega menu and every category page use the same four groups:

| Group | Members (as labelled in the menu) | Count of categories |
|---|---|---|
| Rooms | Modular Kitchen, Master Bedroom, Living Room, Dining Room, Bathroom, Study Room, Home Office, Kids Bedroom, Guest Bedroom, Balcony, Space Saving | 11 |
| Modular Spaces | Modular Wardrobe, TV Unit, Pooja Room, Foyer, Crockery Unit, Modular Home Bar | 6 |
| Areas/Surfaces | Wallpaper, False Ceiling, Wall Paint, Wall Decor (also "Wall Design"), Flooring, Tile, Window, Door, Staircase, Kitchen Sink | 10 |
| Homes by Livspace | parent page plus 1BHK, 2BHK, 3BHK | 1 parent, 3 children |

Observations: Space Saving is a cross-room theme placed inside Rooms. Kitchen Sink is a product placed inside Areas/Surfaces. Wall Decor mixes wall treatments with wall-mounted furniture (inferred from titles). There is no group for style, colour, material, budget or city, and `llms.txt` states that no dedicated style or colour section exists.

### 2.3 Magazine (`/in/magazine`)

Four types (`/in/magazine/type/<type>`): Rooms, Livspace Homes, Decor and Inspiration, Expert Advice, plus a Commercial Interiors tab that is really a category. About 40 categories (`/in/magazine/category/<slug>`) sit under those types. Articles are flat (`/in/magazine/<slug>`). Tags exist (`/in/magazine/tag/<slug>`) but were not fetched. In the mega menu the magazine appears as two groups, Ideas/Designs and Advice/Tips, with 13 category links. Section 7 covers the structure.

### 2.4 Calculators, portfolio, TV, city pages

- Calculators: three, full home, kitchen and wardrobe, under `/in/interiors/<x>-price-calculator`. Linked from every listing and detail page. Several "GET ESTIMATE" links point at `stage2.livspace.com`, a staging host.
- Portfolio: `/in/livspace-portfolio/{delivered-projects, conceptulized-projects, conceptualized-projects, upcoming-projects}/<slug>`, about 223 URLs (sitemap count, model tally). Note the misspelt and correctly spelt directories both exist. Not fetched.
- Livspace TV: 8 listings (`/in/livspace-tv-videos/{kitchen-designs, design-inspiration, bedroom-designs, 2-bhk, 3-bhk, 4-bhk, expert-advice, vastu-tips}`) and 63 video detail pages (sitemap count). The only 4BHK destination on the site is the TV listing.
- City pages: `/in/interiors/<city>` (136 in the directory, 153 in `/in/sitemap.xml`) and hyperlocal `/in/interiors/<city>/<locality>` pages (about 2,000 or more, sitemap estimate), some with `-bello` or `-vinciago` suffixes (value and luxury sub-brands, inferred). Only the kitchen category has city-specific design collections (`/in/design-ideas/kitchen-designs/<city>`, 24 linked in the footer, about 35 in the sitemap).

### 2.5 Cross-linking

- Every page carries the same mega menu (Offerings, Interior Guides, Cities, Design Ideas, Magazine, Price Calculators, Portfolio, More) and the shop header (wishlist, cart, account, sale banner).
- Listing to magazine: each listing links the matching magazine category (false ceiling to `/category/ceiling-design`) and the 13 magazine links in the footer.
- Magazine to listings: nav links only on most articles. In-body links go to sibling articles far more often than to design listings (one colour article: 23 article links, 0 design-ideas links). Furniture articles link to shop categories.
- Detail to listing: parent listing link and prev/next only on older pages; newer pages add a "Similar Ideas" grid and a "View All" link to the sub-collection.
- Sub-collections (layout, room, door type, BHK, city) are the only facet navigation. There are no filters or sorts anywhere in Design Ideas or the magazine.
- Shop links appear from dining (collections, tables, chairs, sideboards), space saving (space-saving furniture, hydraulic beds, nested tables) and kitchen sink (kitchen shop) listings.

### 2.6 Conversion CTAs (in order of frequency, labels as displayed)

"Get Free Quote" (interstitials between card rows, article blocks), "Book Free Consultation" (hub cards, child-page cards, to `/in/interiors/hire-a-designer`), "Get Estimate" and "Calculate Now" (the three calculators), "Get a callback" (wardrobe listing), "Talk to a Designer" (kitchen), "Get Quote" (child-page cards), "Find a Store" (`/in/interior-designer-near-me`), a phone number and an email address, referral and franchise links. Quote and consultation buttons have no visible href (inferred: modal lead form; field names not observable). Trust strip on every page: lifetime warranty, 45-day move-in guarantee, 146 quality checks, easy EMIs (Livspace claims, not verified).

## 3. Complete collection inventory

Counts are as displayed by Livspace on 23 Nov 2026. "Hub" is the hub card figure; "title" is the N+ figure in the title tag or H1; "shown" is a "Showing N Results" line. Pages is the last numbered page link. Cards per page is the first server-rendered page. "nf" means not fetched. Where filters or sort are "none", only the site-wide city directory was present.

### 3.1 Rooms group

| Group | Category | URL (under https://www.livspace.com) | Displayed count | Child collections | Filters | Sort | Pagination | Cards per page | FAQ | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| Rooms | Modular Kitchen | /in/design-ideas/kitchen-designs | hub 3476; title 3000+; 163 pages | 14 chips (3.5) plus 24 to 35 city pages (3.6) | none | none | ?page=N plus View More | 32 | 10 | code inki; one title and slug mismatch |
| Rooms | Master Bedroom | /in/design-ideas/bedrooms | hub 3369; title 2700+; 136 pages | none under this path; sitemap hints at colour children (pink, green, beige), unverified | none | none | ?page=N | 31 | 5 | code inmbr |
| Rooms | Living Room | /in/design-ideas/living-rooms | hub 2329; no title figure; 105 pages | none | none | none | ?page=N plus View More | 21 | 5 | code inlr |
| Rooms | Dining Room | /in/design-ideas/dining-room | hub 1729; none; 75 pages | dining-room-tiles (nf) | none | none | ?page=N plus View More | 21 | 6 (rendered twice) | code indr; shop links |
| Rooms | Bathroom | /in/design-ideas/bathroom | hub 1413; title 1200+; 66 pages | small-bathroom, bathroom-countertop, bathroom-cabinet (all nf) | none | none | ?page=N plus View More | 31 (29 unique) | 5 | code inbr; some cards are tile designs (intd) |
| Rooms | Study Room | /in/design-ideas/study-room-designs | hub 136; none; 6 pages | none | none | none | ?page=N | 21 | 5 | code inst; cards with inho codes (shares pool with Home Office, inferred) |
| Rooms | Home Office | /in/design-ideas/home-office | hub 1106; none; 52 pages | none | none | none | ?page=N | 21 | 4 (rendered twice) | code inho |
| Rooms | Kids Bedroom | /in/design-ideas/kids-room | hub 1421; title 1200+; 64 pages | girls-bedroom-design, boys-bedroom-design (both nf) | none | none | ?page=N plus View More | 21 | 13 (two blocks) | code inkb |
| Rooms | Guest Bedroom | /in/design-ideas/guest-bedroom | hub 1171; none; 55 pages | none | none | none | ?page=N | 21 | 11 (two blocks) | code ingb |
| Rooms | Balcony | /in/design-ideas/balcony | hub 589; title 100+ (inconsistent); 28 pages | none | none | none | ?page=N | 21 | 5 (rendered twice) | code inbl; some slugs carry a bare "d-in-" code |
| Rooms | Space Saving | /in/design-ideas/space-saving-designs | hub 268; none; 13 pages | none | none | none | ?page=N plus View More | 21 | 5 | code inssd; cross-room theme; room named inside the title |

### 3.2 Modular Spaces group

| Group | Category | URL | Displayed count | Child collections | Filters | Sort | Pagination | Cards per page | FAQ | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| Modular | Modular Wardrobe | /in/design-ideas/wardrobe-designs | hub 1828; title 1550+; H1 1200+; 85 pages | sliding-door (fetched), mirror-wardrobe, walk-in-wardrobe | none | none | ?page=N | 31 | 7 | codes inwr and inwd; wardrobe calculator |
| Modular | TV Unit | /in/design-ideas/tv-unit-designs | hub 1706; title 1450+; 81 pages | tv-unit-with-storage, floor-mounted-tv-stand, wall-mounted-tv-unit (all nf) | none | none | ?page=N plus View More | about 21 | 6 | code intv; template artefact in body text |
| Modular | Pooja Room | /in/design-ideas/pooja-room | hub 885; title 750+; 42 pages | mandir-design (nf) | none | none | ?page=N plus View More | 31 (26 unique) | 5 | code inpr; Vastu-compliant block |
| Modular | Foyer | /in/design-ideas/foyer-room | hub 1088; title 950+; 49 pages | none | none | none | ?page=N plus View More | about 21 | 5 (rendered twice) | code info |
| Modular | Crockery Unit | /in/design-ideas/crockery-unit-designs | hub 347; none; 17 pages | none | none | none | ?page=N plus View More | 21 | 5 | code incu; absent from llms.txt and sitemap.xml |
| Modular | Home Bar | /in/design-ideas/home-bar-designs | hub 324; none; 16 pages | none | none | none | ?page=N plus View More | 21 | 7 | code inhbd; absent from llms.txt and sitemap.xml |

### 3.3 Areas/Surfaces group

| Group | Category | URL | Displayed count | Child collections | Filters | Sort | Pagination | Cards per page | FAQ | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| Surfaces | Wallpaper | /in/design-ideas/home-wallpaper-designs | hub 715; H1 650+; 34 pages | living-room-ideas (fetched), bedroom-wallpaper (nf) | none | none | ?page=N | 21 (inferred) | 5 | code inwl |
| Surfaces | False Ceiling | /in/design-ideas/false-ceiling-designs | hub 1309; title 1100+; 63 pages | bedroom-ceiling (fetched) | none | none | ?page=N | 21 (inferred) | 6 | code infc |
| Surfaces | Wall Paint | /in/design-ideas/wall-paint-designs | hub 615; title 550+; 30 pages | bedroom-wall-painting-ideas (fetched), living-room-wall-painting-ideas (nf) | none | none | ?page=N | 21 (inferred) | 5 | code inwp; 50+ colour names in copy |
| Surfaces | Wall Decor / Wall Design | /in/design-ideas/wall-decor-designs | hub 593; H1 500+; 29 pages | bedroom-wall-design, living-room-wall-design (both nf) | none | none | ?page=N | 21 (inferred) | 5 | code inwd (collides with wardrobe inwd); mixes treatments and wall furniture |
| Surfaces | Flooring | /in/design-ideas/flooring-designs | hub 490; none; 24 pages | wood-tiles-design, pattern-tile, marble-tiles (fetched), black-and-white-tiles-design | none | none | ?page=N | 21 (inferred) | 6 (3 repeated) | code infl; same four children also under tile-designs |
| Surfaces | Tile | /in/design-ideas/tile-designs | hub 810; title 700+; 39 pages | room children kitchen, bedroom, bathroom (fetched), living-room; material children marble-tiles, pattern-tile, wood-tiles-design, black-and-white-tiles-design (sitemap only) | none | none | ?page=N | 21 (inferred) | 7 plus a reworded repeat | code intd |
| Surfaces | Window | /in/design-ideas/window-designs | hub 190; none; 10 pages | none | none | none | ?page=N | 21 (inferred) | 5 (4 repeated) | codes inwi; first three cards were wardrobe designs (leak) |
| Surfaces | Door | /in/design-ideas/door-designs | hub 381; none; 19 pages | plywood-door-design (fetched), grill-door-design, glass-door-designs, glass-pooja-room-door-design (fetched, broken) | none | none | ?page=N | 21 | 13 | code indd; absent from llms.txt and sitemap.xml |
| Surfaces | Staircase | /in/design-ideas/staircase-designs | hub 263; none; 13 pages | staircase-railing-designs (fetched) | none | none | ?page=N | 21 (inferred) | 9 | codes insd and insc; absent from llms.txt and sitemap.xml |
| Surfaces | Kitchen Sink | /in/design-ideas/kitchen-sinks | hub 267; none; 13 pages | none | none | none | ?page=N | 21 (inferred) | 5 | code inks; links to kitchen shop |

### 3.4 Homes by Livspace

| Group | Category | URL | Displayed count | Child collections | Filters | Sort | Pagination | Cards per page | FAQ | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| Homes | Homes by Livspace (parent) | /in/design-ideas/home-interior-designs | hub 354; none; 17 pages | one-bhk-interior, 2-bhk-interior, 3-bhk-interior | BHK selector only | none | ?page=N | 21 (inferred) | 4 | IDs ht_in_ki_NNNN; multi-image cards with a numeric badge (image count, inferred); a 4BHK card exists without a 4BHK collection |
| Homes | 1BHK | /in/design-ideas/home-interior-designs/one-bhk-interior | shown 22; 2 pages | none | none | none | links to parent ?page=N | 21 | 6 | |
| Homes | 2BHK | /in/design-ideas/home-interior-designs/2-bhk-interior | shown 89; 5 pages | none | none | none | links to parent ?page=N | 21 | 5 | |
| Homes | 3BHK | /in/design-ideas/home-interior-designs/3-bhk-interior | shown 79; 4 pages | none | none | none | links to parent ?page=N | 21 | 5 | 4BHK only via Livspace TV |
| Homes | 4BHK (probe) | /in/design-ideas/home-interior-designs/4-bhk-interior | shown 10000; 477 pages | n/a | none | none | ?page=N | 21 | 0 | not a real collection; search fallback (inferred) |
| Homes | Complete, Luxury, Compact homes | none found | n/a | n/a | | | | | | nearest: parent homes page, offerings full-home page, Space Saving listing |

### 3.5 Child collections fetched (one row each)

| Parent | Child | URL | Displayed count | Pages | Cards | FAQ | Card extras | Notes |
|---|---|---|---|---|---|---|---|---|
| Kitchen | L Shape Kitchen | /in/design-ideas/kitchen-designs/l-shape-kitchen | shown 846; title 200+ | 41 | 21 | 4 | Size line, Get Quote, price on some cards | page links point to parent path; two promo tiles inside the grid |
| Wardrobe | Sliding Door Wardrobe | /in/design-ideas/wardrobe-designs/sliding-door | shown 378; title 100+ | 18 | 21 | 4 | Size line, two CTAs | 378 / 21 = 18, consistent |
| Wallpaper | Living Room Wallpapers | /in/design-ideas/home-wallpaper-designs/living-room-ideas | shown 149 | 8 | 21 (inferred) | 5 | Size line | |
| False Ceiling | Bedroom False Ceiling | /in/design-ideas/false-ceiling-designs/bedroom-ceiling | shown 460; title 100+ | 22 | 21 (inferred) | 5 | Size line | detail URLs stay under the parent |
| Wall Paint | Bedroom Wall Paint | /in/design-ideas/wall-paint-designs/bedroom-wall-painting-ideas | shown 229; title 100+ | 11 | 21 (inferred) | 2 | Size line | |
| Flooring | Marble Tiles | /in/design-ideas/flooring-designs/marble-tiles | shown 32 | 2 | 21 (inferred) | 0 | Size line | also exists under tile-designs |
| Tile | Bathroom Tiles | /in/design-ideas/tile-designs/bathroom | shown 250; title 100+ | 12 | 21 (inferred) | 5 | Size line | |
| Door | Plywood Door | /in/design-ideas/door-designs/plywood-door-design | shown 206 | 10 | 21 (inferred) | 0 | | |
| Door | Glass Pooja Room Door | /in/design-ideas/door-designs/glass-pooja-room-door-design | shown 10000 | 477 | 21 (inferred) | 0 | | cards were staircases; empty query fallback (inferred) |
| Staircase | Staircase Railing | /in/design-ideas/staircase-designs/staircase-railing-designs | shown 123 | 6 | 21 (inferred) | 0 | Size line | |
| Kitchen (city) | Bengaluru kitchens | /in/design-ideas/kitchen-designs/bengaluru | shown 411; title 100+ | 20 | 21 (inferred) | 6 | city price line | |

Child collections discovered but not fetched (all under /in/design-ideas/): kitchen-designs/{u-shaped-kitchen, parallel-kitchen, open-kitchen, island-kitchen, modular-kitchen-in-india, india-kitchen, cabinet-design, kitchen-cabinet-design, regalia-kitchens, kitchen-countertop, kitchen-backsplash, granite-kitchen-countertop, dark-green-kitchen-cabinet, dark-grey-kitchen-cabinets, contemporary-island-kitchen}; kids-room/{girls-bedroom-design, boys-bedroom-design}; dining-room/dining-room-tiles; bathroom/{small-bathroom, bathroom-countertop, bathroom-cabinet}; wardrobe-designs/{mirror-wardrobe, walk-in-wardrobe}; tv-unit-designs/{tv-unit-with-storage, floor-mounted-tv-stand, wall-mounted-tv-unit}; pooja-room/mandir-design; home-wallpaper-designs/bedroom-wallpaper; wall-paint-designs/living-room-wall-painting-ideas; wall-decor-designs/{bedroom-wall-design, living-room-wall-design}; flooring-designs/{wood-tiles-design, pattern-tile, black-and-white-tiles-design}; tile-designs/{kitchen, bedroom, living-room, marble-tiles, pattern-tile, wood-tiles-design, black-and-white-tiles-design}; door-designs/{grill-door-design, glass-door-designs}.

### 3.6 Kitchen city pages

Footer-linked (24): hyderabad, bengaluru, mumbai, pune, chennai, gurugram, ahmedabad, kolkata, vadodara, noida, delhi, jaipur, coimbatore, lucknow, vizag, vijayawada, nagpur, patna, surat, kochi, bhubaneswar, guwahati, bhopal, chandigarh. Additional slugs in the sitemap (about 11 more, total about 35): thane, faridabad, indore, raipur, ranchi, kanpur, dehradun, ludhiana, madurai, pondicherry, goa. Pattern `/in/design-ideas/kitchen-designs/<city>`. Only bengaluru was fetched (row above). No city collections exist for any other category.

### 3.7 Magazine categories with story counts

Counts are Livspace's "N stories" or popular-category figures. Articles carry several categories, so counts overlap.

| Type or parent | Category | URL (under /in/magazine) | Stories | Children | Pagination | Notes |
|---|---|---|---|---|---|---|
| Type | Rooms | /type/rooms | 236 | 11 room categories | Load more | breadcrumb Magazine > Rooms |
| Type | Livspace Homes | /type/livspace-homes | 295 | new-home-interiors (572), renovations (48), kitchen-design | Load more | |
| Type | Decor and Inspiration | /category/decor-and-inspiration | 351 | 14 (ceiling-design, celebrity-homes, diy, flooring, furniture, home-decor, lifestyle, lighting, makeovers, plants, storage, trends, wall-design, wardrobes) | ?page=N | |
| Type | Expert Advice | /category/expert-advice | 257 | 6 (finance, home-automation, home-organisation, interior-design, materials, vastu) | ?page=N | |
| Decor | Ceiling Design | /category/ceiling-design | 29 | none | ?page=N | |
| Decor | Furniture | /category/furniture | 113 | none | ?page=N | |
| Decor | Home Decor | /category/home-decor | 89 | none | ?page=N | |
| Decor | Lighting | /category/lighting | 39 | none | ?page=N | |
| Decor | Wall Design | /category/wall-design | 99 | none | ?page=N | |
| Decor | Trends | /category/trendsx-decor-and-inspiration | 90 | none | ?page=N | collision-renamed slug (inferred) |
| Decor | Storage | /category/storage | 35 | none | ?page=N | |
| Decor | Wardrobes | /category/wardrobes | 50 | none | ?page=N | |
| Decor | Lifestyle | /category/lifestyle | 166 | nf | | |
| Homes | Renovations | /category/renovations | 48 | none | ?page=N | also under Livspace Homes |
| Homes | New Home Interiors | /category/new-home-interiors | 572 | nf | | |
| Advice | Interior Design | /category/interior-design | 110 | none | ?page=N | |
| Advice | Vastu | /category/vastu | 51 | none | ?page=N | TV category vastu-tips too |
| Advice | Home Organisation | /category/home-organisation | 134 | none | ?page=N | |
| Advice | Materials | /category/materials | 112 | none | ?page=N | materials101 series |
| Rooms | Kitchen | /category/kitchen | 188 | nf | | |
| Rooms | Kids Room | /category/kids-roomx-rooms | nf | nf | | collision-renamed slug (inferred) |
| Rooms | other room categories | /category/{living-room, master-bedroom, bathroom, balcony, home-office, dining-room, foyer, pooja-room, guest-bedroom, furniture} | nf | | | |
| Other | Commercial Interiors, celebrity-homes, diy-decor-and-inspiration, flooring, makeovers, plants, finance, home-automation, kitchen-design, livspace-homes | | nf | | | |

Magazine articles: about 3,060 to 3,170 (sitemap estimate). Livspace TV: 8 listings, 63 videos (sitemap count). Portfolio: about 223 (sitemap count).

## 4. Category and listing page template anatomy

### 4.1 Common pattern (every category page)

1. Header: shared shop header (wishlist, cart, account, sale banner, location chip, "Find a Store").
2. A bare unlinked label near the top (for example "Kids Room", "Tv Unit Designs"): the slot where a breadcrumb would be (inferred). No breadcrumbs anywhere in Design Ideas.
3. H1: the category name. Title tag pattern: "N+ <Category> Design Ideas in <Month>, <Year> - Livspace"; the month is injected and several titles lack the brand suffix.
4. Optional "What are you looking for?" chip row linking to child collections (kitchen 14, wardrobe 3, bathroom 3, TV unit 3, kids 2, false ceiling 1, homes 3).
5. Card grid, 21 cards on most categories (grouped 3+6+6+6 or 9+6+6) and 31 to 32 on kitchen, bedrooms, bathroom, pooja and wardrobe (which add a "Top Trending" block). Promo blocks sit between groups: promise strip, "Get Free Quote", calculator, a starting-price line.
6. Card: one CDN image (width parameter 3840; aspect ratio not observable), a long descriptive title, whole card is one link. No style, size, price or room badge; no save, like, share or consult control on category cards.
7. Card title grammar: "[Style] [Colour or Material] [Room or Unit] Design with [Feature] and [Feature]". Space Saving uses "[Style] [Room] Space Saving Design with [Feature]". Wardrobe uses "[Style] [N]-Door [Swing or Sliding] Wardrobe Design with [Finish]". False ceiling uses "[Style] [Single or Double Layer] [Gypsum, POP or Wooden] False Ceiling Design with [Lighting]". Staircase uses "[Style] Staircase Design in [Shape] [Material] with [Railing]". Kitchen sink uses "[Style] Kitchen Sink Design in or with [Material, Mount type]".
8. Filters: none. Sort: none. The city directory is the only filter-like widget and is not a design filter.
9. Pagination: numbered links 1, 2, 3, ellipsis, last, plus "Next"; URL `?page=N`. A "View More" button and the text "Loading more design ideas" sit alongside (inferred: load-more script on top of crawlable pagination).
10. Common blocks: a nine-video strip with fallback text (inferred: swipeable reels carousel), budget block, promise strip, calculators, Popular Services, Popular Locations, Popular Stories, footer with the four groups and magazine links.
11. FAQ: 4 to 13 questions, category-specific, sometimes rendered twice or in two overlapping blocks.

### 4.2 Child collection (subcategory) page differences

- A count line "Showing N Results" (sometimes "Showing N Results for <Child>"), absent on parent categories.
- Richer cards: title, a "Size: W x H feet" line, one or two CTAs ("Book Free Consultation", "Get Quote"), and on some kitchen cards a rupee price (a range from about 2.6 lakh to 7.8 lakh was seen on L-shape; Livspace figures). Promo tiles sit inside the grid.
- Sibling chips repeat the parent's chip row.
- Pagination links point at the parent path (`/in/design-ideas/kitchen-designs?page=N` from the L-shape child; `/in/design-ideas/false-ceiling-designs?page=2` from bedroom-ceiling). Either a bug or shared client-side state (inferred).
- Detail URLs stay under the parent (`/false-ceiling-designs/designs/...` from the bedroom-ceiling child).
- FAQ: 0 to 6 questions, child-specific.
- Home children (1, 2, 3 BHK) use the same template; their cards carry several room images and a numeric badge.

### 4.3 Detail URL grammar and category codes

Current grammar: `/in/design-ideas/<category-slug>/designs/<title-slug>-d-<code>-<qtr><year>-<n>`.

| Code | Category | Code | Category |
|---|---|---|---|
| inki | kitchen | inwr, inwd | wardrobe (inwd also seen for wall decor) |
| inmbr | master bedroom | intv | TV unit |
| inlr | living room | inpr | pooja room |
| inbr | bathroom | info | foyer |
| inkb | kids bedroom | incu | crockery unit |
| indr | dining | inhbd | home bar |
| inst | study | intd | tile |
| inho | home office | infc | false ceiling |
| inbl | balcony | inwp | wall paint |
| ingb | guest bedroom | inwl | wallpaper |
| inssd | space saving | infl | flooring |
| indd | door | inwi | window |
| insd, insc | staircase | inks | kitchen sink |

`<qtr>` is jfm, amj, jas or ond (quarter the design was added, inferred); `<year>` is four digits; `<n>` is a sequence number within the batch. A bare `d-in-` code appears on some balcony slugs.

Home collections use a different grammar: `/in/design-ideas/home-interior-designs/designs/ht_in_ki_<nnnn>-<slug>` (older ones `ht_in_lr_`), sequential and project-like rather than batch-coded.

Legacy grammars seen in the sitemap: numeric prefixes (`/living-rooms/designs/1687-refined-tastes`), `lk-in-fy-0007`, `lk-in-din-0033`, `lk-up-17`, `ht-in-ki-0001`, `fc-in-mbr-0043`, and an older product-style path `/in/design-ideas/<category>/designs-price/<slug>` (mostly kitchens).

### 4.4 Pagination and load-more behaviour and its bugs

- Numbered `?page=N` pagination plus a "View More" load-more control and a loading placeholder: a hybrid that serves crawlers and phones at once (inferred).
- Bugs observed: ellipsis link points to `page=1` on several pages; child pages paginate against the parent path; kitchen `?page=2` returned the same first three cards as page 1 (distinct paging unverified); pagination counts, hub counts and title figures disagree (section 9).
- Page size: 21 cards is consistent with 21 x pages roughly matching hub counts (inferred, not confirmed).

## 5. Design detail page anatomy

### 5.1 Common layout (eight pages fetched)

Hero image (one, duplicated in markup; no gallery on single-room designs), Previous Project and Next Project thumbnail cards (96px), H1, a USP strip (customisable, warranty, EMI, delivery, rating), a "<Category> Design Details" block of bold label fields (not prose), optional bullet lists, "Read More" expander, calculator CTA, testimonials, a 12 to 13 item category-generic FAQ, footer. Prev/next cards repeat near the bottom. No breadcrumbs (the tile page shows a single category link above the H1, the closest thing seen). No save, like or share control on the design; the header wishlist icon is the only save affordance. No price per design; only calculator and quote CTAs. No designer name, city field, duration or budget. A stray slug-like line ("D Inmbr Amj2026 1004") sometimes renders above the hero.

### 5.2 Specification field sets per category

| Category (page fetched) | Fields observed | Lists | Related block |
|---|---|---|---|
| Kitchen (inki, jas2026) | Layout, Room dimension (13x10 feet), Style, Colour, Shutter finish (material and sheen), Countertop, Ideal for | Storage Features (2), Special Features (2) | Similar Ideas (6, same layout) plus View All to the L-shape child |
| Master bedroom (inmbr, amj2026) | Style, Room dimension (16x13 feet), Lighting | Furniture Highlights (5), Wall Features (4), Storage Features (3), Room Highlights (4) | prev/next only |
| Living room (inlr, ond2026) | Style, Ideal for, room size (14x18 feet) | Furniture Highlights, Storage Features, Room Highlights | prev/next only |
| Wardrobe (inwr, amj2025) | Type (swing), Door count, Dimensions W x D x H (10x2x7 feet), Style, Colour (a laminate name), Shutters (pattern, sheen), unlabelled room size (16x14 feet); italic notes listing carcass options, shutter material options and shutter finish options | Design Benefits (2) | prev/next only |
| False ceiling (infc, amj2026) | Type (single layer), Material (gypsum), Shape, Lighting, Style, Finish, unlabelled size (14x18 feet) | none | prev/next only |
| Flooring (infl, ond2026) | Colour, Shape (plank), Style, Tile Size (7x48 inch), Pattern (layout), unlabelled room size (12x12 feet); no Material or Finish label although the title names vinyl | Special Features (4) | prev/next only |
| Tile (intd, ond2026) | Style, Material, Finish, Tile Size (600x600 mm), Suitable for (rooms), Colour, Shape, Pattern, Room size (6x10 feet) | Special Features (4) | Similar Ideas (6) plus a category link above the H1 |
| 2BHK home (ht_in_ki_0305) | Type (Flat), BHK, Wardrobe (room and unit); city only in the title tag | "What We Love" and "Pro Tip" paragraphs | Similar Ideas (6, all 2BHK) plus View All; 7 images, rooms identifiable only from alt text |

Takeaways: field sets vary by category with no shared core beyond Style and a size; sizes are sometimes unlabelled and mix feet, inches and millimetres; colours and materials often live inside bullet lists instead of discrete fields; dimensions have no "measured versus estimated" marker.

### 5.3 Template differences, older and newer pages

Pages coded ond2026 (tile, kitchen jas2026, the 2BHK home) have a "Similar Ideas" grid, a "View All" link and richer labelled specs. Pages coded amj2026 and earlier (bedroom, wardrobe, false ceiling, living room ond2026 is an exception with prev/next only) have prev/next only. Inferred: the template changed during 2026 and the rollout is uneven.

### 5.4 FAQ and CTAs on detail pages

FAQ: 12 to 13 questions, generic to the category, repeated across every detail page in that category; one answer mismatched its question; one answer garbled. CTAs: "Read More", "GET ESTIMATE" (calculator, often on the staging host), "GET FREE QUOTE" twice (no href; modal inferred), "Calculate Your Interiors Cost", Previous and Next Project, phone and email links, "View All" on newer pages.

## 6. Taxonomies as Livspace exposes them

Livspace has no listing pages for style, colour or material. These vocabularies appear only inside card titles, slugs, specification fields, FAQ text and magazine articles. Two kitchen colour children (dark-green-kitchen-cabinet, dark-grey-kitchen-cabinets) and one material child (granite-kitchen-countertop) are the only facet collections of this kind.

### 6.1 Style union (36 names, consolidated from titles, slugs and two style articles)

Scandinavian, Japandi, Wabi-sabi, Zen, Indian Traditional, Neo Ethnic, Traditional, Contemporary, Modern, Modern Indian, Indo-Modern, Transitional, Classic, Modern Classic, Mid-Century Modern, Art Deco, Vintage, Boho or Bohemian, Eclectic, Maximalist, Minimalist, Industrial, Rustic, Modern Farmhouse, Coastal, Resort, Tropical, Mediterranean, Colonial, Shabby Chic, Biophilic, Chateaucore, Grandmacore, Colour or Material Drenching, Luxe or Luxury, Glam.

Also used as style-like labels: marketing tiers (Luxury "Vinciago", Value "Bello", Modular, Renovation) and compound moods on the living room page (Warm Modern, Modern Chic, Modern Glam, Eclectic-Glam, Colour Pop, Calm Nature, Playful Modern, Timeless). Modern and Contemporary dominate card titles.

### 6.2 Colour vocabulary and pairings

Names seen (wall paint listing and colour articles, 50 or more): beige, cream, tan, greige, taupe, ivory, sage green, olive, mint, emerald, peacock green, pista green, leafy green, navy, midnight blue, indigo, powder blue, sapphire, oceanic blue, grey-blue, charcoal grey, mushroom grey, dusty pink, blush pink, dusty coral, rose, peach, apricot, terracotta, ochre, clay, maroon, lavender, mustard, pale yellow, gold, walnut, metallics, marigold, champagne, teal, white, grey.

Pairings named: sage green with beige; dusty pink with charcoal grey; midnight blue with soft lavender; peach with green; rose with blue; deep blue with gold; sage with grey, beige, brown, white, pink, black, mustard or blue. One article names a white as the trend colour for 2026.

### 6.3 Material and finish vocabulary

Carcass and shutter: laminate, acrylic, membrane (matt membrane), PU paint, veneer, polymer, pre-laminate, MDF, HDF HMR (HDMR), plywood, BWR plywood, marine ply, particle board, PVC, WPC. Surfaces: gypsum, POP, glass (fluted, reeded, arched, frosted, backlit), marble, onyx, granite, quartz, Corian, terrazzo, concrete, brick, stone, ceramic, vitrified, SPC, vinyl, engineered wood, cork. Woods: oak, walnut, teak, acacia, bamboo, mahogany. Natural fibres and textiles: rattan, cane, jute, macrame, velvet, boucle, linen, leather. Metals: brass, copper, bronze, aluminium, steel. Wallpaper textures: textured, 3D, matte, metallic, flock, concrete effect, faux marble, foil, non-woven, fibreglass. Paint finishes: matte, satin, eggshell, gloss, silk, emulsion, elastomeric. Shutter sheens: matte, high gloss.

Offering pages for finishes exist at `/in/interiors/offerings/finishes/{laminates, acrylic, membrane, pu-paint, glass}` plus handles and kitchen-cabinets pages (not fetched).

### 6.4 Lighting vocabulary

False ceiling page and lighting articles: cove, tray, recessed LED, spotlights, downlights, LED strip, backlit panels, pendant, chandelier (cloud, crystal, tiered), magnetic track, sconces, smart dimmers, under-cabinet lighting, arched LED nook. Shop lighting taxonomy: functional, decorative, ceiling, pendant, chandeliers, spotlights, downlights, lamps (table, floor, study), wall lights, false ceiling lights, recessed spotlights, surface downlights, true ceiling lights, surface spotlights.

### 6.5 Furniture, storage, decor and textile coverage

| Topic | Shop | Magazine | Design Ideas listing |
|---|---|---|---|
| Sofas, tables, beds, dining | yes (sofas by type, seats, material; tables; beds king, queen, storage, hydraulic, upholstered) | Furniture (113): sofa types, consoles, dining tables, bunk beds, centre tables | none (furniture appears only inside room designs) |
| Modular units | partly (space-saving furniture collection) | Wardrobes (50), wardrobe101 series | yes: wardrobe, TV unit, crockery unit, home bar, pooja, foyer |
| Storage | hydraulic beds, nested tables | Home Organisation (134), Storage (35) | Space Saving (268) |
| Lighting | yes (full taxonomy above) | Lighting (39) | none standalone; inside false ceiling |
| Wall art and decor | decor collection | Wall Design (99), Home Decor (89) | Wall Decor (593) |
| Rugs, curtains, linen | Furnishings: bedding, bath, kitchen and table linen, curtains, cushions | carpet and curtain guides | none |
| Plants, DIY, celebrity homes | no | yes (categories) | no |

### 6.6 Material combinations and trends

Combinations named in one article: wood with stone, wood with marble, wood with wood, metal with glass, brick with steel, marble with steel, wood with tiles, wood with mirror. Trends named for 2026 in one article: bold warm colours, multi-purpose interiors, curves and arches, natural materials, concrete, layering and texturing, minimal maximalism, indoor swings, metallic accents, room dividers, layered lighting, stoneware, natural light. Vastu appears as a recurring theme (pooja listing block, door FAQs, magazine category, TV category).

## 7. Magazine and advice structure

### 7.1 Types and categories

Four types (Rooms, Livspace Homes, Decor and Inspiration, Expert Advice). Decor has 14 children, Expert Advice 6, Rooms 11, Livspace Homes 3; ten categories have no children. About 40 category URLs in the sitemap. Counts per category in section 3.7. Articles carry several categories, so the counts overlap.

### 7.2 Hub and type pages

Hub: type tabs, Editor's pick (4), Recent stories (10 plus load more), Design gallery (6), Livspace Homes (5), Livspace TV (tabs 2, 3, 4 BHK, 8 videos), Most Read (4), Popular categories (8 with counts), Browse all topics. Cards: image, category label, H3 title; no author or date. Type pages: breadcrumb "Magazine > <Type>", an intro sentence, load more, room or topic sub-links. Category pages: H1 "All posts in <Category>", an intro with "N stories", numbered `?page=N` with 10 cards per page (inferred), card with image, category label, title and byline; sidebar with popular categories and all topics grouped by type; no category FAQ. The pagination widget showed only pages 1 and 2 in text even for 351 stories (truncated or dynamic, unverified).

### 7.3 Article template (eight articles)

Flat URL with no date or category. Recurring slug prefixes: materials101-, kitchens101-, wardrobe101-, lighting101-, livspace101-, hometour-, gallery-, decor-, trends-, expertopinion-, buying-guide-, budget-, vastu-, design-element-. Header: one primary category label (even when the article sits in several), H1 (often differs from the title tag), publish date, no author on the article page, no read time, no update date. Newer articles have an "In This Article" table of contents with anchors to H2s. Body: H2 sections, H3 sub-points, 7 to 10 inline images, galleries on gallery- articles. Closing blocks: a "how Livspace helps" block (rendered twice), FAQ (older articles reuse 4 generic questions; newer ones have 3 to 5 topic questions), "Your Interior Guide" (4), Recent Posts (6), Related posts (8 to 10), popular categories, all topics. Tags: 2 to 10, linking to `/tag/`. Social share: Facebook, Pinterest, WhatsApp, X. Inline CTAs: estimate and calculator, consultation, free quote, designer near me, reviews, shop categories in furniture articles. No comments.

### 7.4 Cross-linking behaviour

Articles link to other articles far more than to design collections. Design listings link to one matching magazine category each. The magazine type for Livspace Homes is the editorial twin of the Homes by Livspace design collection but the two are not linked card to card. Tags exist but their pages were not fetched.

## 8. Mobile and interaction clues (all inferred from text)

- Hub category images carry `_m_` in their filenames and the listing image sitemap pairs desktop and mobile image URLs, so separate mobile art direction exists.
- Images are served from a CDN with width parameters (96 for thumbnails, 3840 for full), implying responsive srcset.
- Load-more plus numbered pagination, a loading placeholder, interleaved promo blocks between card rows and a "Read More" expander on detail pages all suit a phone feed.
- A tap-to-call link and a location chip (city plus pincode) sit in the header; location is detected or chosen client side.
- Testimonial blocks render twice, consistent with separate desktop and mobile carousels.
- Nine video elements with fallback text suggest a swipeable reels strip.
- Dropdown nav items use `#` hrefs (JavaScript menus).
- Not observable: hamburger, sticky bottom CTA bar, app-store links, WhatsApp link, hover or quick-view states, whether saving requires sign-in, lead form field names, viewport or AMP behaviour (robots disallows `/amp/`, so AMP variants existed or exist).

## 9. Data quality problems observed (lessons for Tatva)

| Problem | Where seen | Lesson |
|---|---|---|
| Count mismatches | wardrobe hub 1828, title 1550+, H1 1200+; balcony hub 589, title 100+; L-shape title 200+, shown 846; `/sitemap.xml` reported as 228, 246 and 275 by different reads | one source of truth for counts, computed from the index, and never a hard-coded "N+" in a title |
| Leaking categories | wardrobe cards under window-designs; tile cards under bathroom; staircase cards under the glass pooja door child and the 4BHK probe; study cards with home-office codes | a listing must be driven by an explicit taxonomy assignment, not a free-text query; empty results must render an empty state, not the whole catalogue |
| Search fallback with a capped count | "Showing 10000 Results" and 477 pages on an empty child | any slug under a category resolves; return 404 or a real empty state instead |
| Staging host links | "GET ESTIMATE" to stage2.livspace.com on detail pages and in articles | environment-aware link building and a link check in CI |
| Slug collisions | kids-roomx-rooms, trendsx-decor-and-inspiration (renamed on collision); code inwd used for both wardrobe and wall decor; conceptulized and conceptualized both exist in the portfolio path | unique slugs per namespace with a collision test; one code per category |
| Pagination bugs | ellipsis to page 1; child pages paginating against the parent path; page 2 serving page 1 cards | pagination state must live in the child's own URL; verify page 2 in tests |
| Duplicate cards | bathroom 31 cards with 29 unique; pooja 31 links with 26 unique | de-duplicate within a response |
| Template artefacts | TV unit body text listing surface categories; stray slug text above heroes; FAQ answer mismatched to question; FAQ blocks rendered twice | content templates reviewed per category; render-once components |
| Sitemap hygiene | raw spaces and truncated slugs in locs; a 6.8M character flat urlset; category listings only at the end; hub-only categories missing from `/sitemap.xml` and `llms.txt` | split sitemaps by category under an index; include every live listing |
| Inconsistent units | sizes in feet, inches and millimetres, some unlabelled | typed size fields with units and a measured or estimated flag |
| Invisible hierarchy | no breadcrumbs anywhere; group labels only in the menu | breadcrumbs on every listing and detail page |

## 10. What this means for Tatva

### 10.1 Proposed Tatva collection taxonomy

Nine groups. Each collection is a saved query over design records with facet values, not a hand-curated list, so counts are always computed. Facets marked "exists" are already in the Tatva facet model per the prior audits (room, style, trade, material, furniture, lighting, feature, theme, colour family). Facets marked "new" need adding.

| Group | Categories (children in brackets) | Facets driving it | Status in Tatva |
|---|---|---|---|
| Rooms | Kitchen (L-shape, U-shape, parallel, island, open, straight, Indian, small), Living room, Master bedroom, Guest bedroom, Kids room (girls, boys, shared), Dining, Bathroom (small, powder room), Study, Home office, Balcony, Foyer or entrance, Utility, Pooja room, Terrace | room (exists), layout (new), feature (exists) | room exists; layout new |
| Modular spaces | Wardrobe (sliding, swing, walk-in, mirror, loft), TV unit (wall, floor, with storage), Crockery unit, Home bar, Mandir unit, Shoe cabinet, Vanity, Study unit, Bookshelf | furniture (exists), unit type (new), door count (new) | furniture exists; unit type and door count new |
| Surfaces and materials | False ceiling (by room, by material), Flooring (tile, wood, marble, vinyl, pattern), Wall tile (by room), Wall paint (by room, by colour), Wallpaper (by room), Wall panelling and decor, Windows, Doors (main, internal, glass, grill, pooja), Staircase (and railing), Countertop, Backsplash, Sink and fittings | material (exists), trade (exists), finish (new), pattern (new), shape (new) | material and trade exist; finish, pattern, shape new |
| Whole homes by BHK and type | 1BHK, 2BHK, 3BHK, 4BHK and above, Villa, Duplex, Penthouse, Studio, Renovation, Compact, Luxury | bhk (new), home type (new), theme (exists for compact, luxury) | bhk and home type new |
| Styles | one collection per style in the 36-name union, grouped into families (Modern family, Classic family, Indian family, Natural family, Eclectic family) | style (exists) | exists; add style families |
| Colours | one collection per colour family (whites and creams, greys, beiges and browns, greens, blues, pinks, yellows and mustards, terracotta and clay, black, metallics) with named shades and pairings as children | colour family (exists), colour pairing (new) | colour family exists; pairing new |
| Materials | wood, laminate, veneer, acrylic, PU, glass, marble, granite, quartz, terrazzo, concrete, brick, rattan and cane, metal, textile; each with finish children | material (exists), finish (new) | material exists; finish new |
| Budget bands | economy, mid, premium, luxury per category family, with honest data states (quoted, estimated, not available) | price band (new), price state (new) | new |
| Ideas and guides | editorial series by room, material, lighting, Vastu, storage, trends, buying guides; each guide links its matching collections and each collection links its guides | guide topic (new), existing facets as tags | new |

What this covers that Livspace has: every one of the 28 categories and all discovered children, the BHK homes, kitchen city pages (as a city facet on any collection, not a kitchen-only path), and the magazine categories. What it adds that Livspace lacks: style, colour and material collections; filters and sort on every listing; per-design save and share; similar designs on every detail page; price band labels with honest data states; measured versus estimated sizes; breadcrumbs; computed counts; empty states; 4BHK and villa collections; lighting as a facet.

### 10.2 Proposed URL grammar

| Page | Pattern | Example |
|---|---|---|
| Hub | `/ideas` | `/ideas` |
| Group | `/ideas/<group>` | `/ideas/rooms`, `/ideas/styles` |
| Category | `/ideas/<group>/<category>` | `/ideas/rooms/kitchen` |
| Child collection | `/ideas/<group>/<category>/<child>` | `/ideas/rooms/kitchen/l-shape` |
| Facet filter (canonical to the category) | `/ideas/<group>/<category>?style=<s>&colour=<c>&material=<m>&budget=<b>&city=<x>&sort=<o>&page=<n>` | `/ideas/rooms/kitchen?style=japandi&budget=mid` |
| Design detail | `/ideas/<category>/d/<slug>` | `/ideas/kitchen/d/japandi-oak-l-shape-kitchen-tv7k2` |
| Guide | `/guides/<topic>/<slug>` | `/guides/materials/laminate-vs-acrylic` |

Rules: one canonical path per design regardless of which collections include it; the detail slug ends in a short stable id so the title can change; child pagination lives on the child path; every slug unique within its namespace with a test; no environment hosts in links; sitemaps split per category under an index and include every live listing.

### 10.3 Proposed spec-field schema per category family

Shared core on every design: title, category, room (where applicable), style (one primary, up to two secondary), colour family and named shades, materials, finishes, lighting, features, theme tags, images (ordered, per-room captions), size (value, unit, measured or estimated flag), price band (band, state: quoted, estimated, not available), designer or source, city (optional), date added.

| Family | Fields specific to the family | Units and states |
|---|---|---|
| Room (kitchen, bedroom, living, dining, bathroom, study, balcony, foyer) | layout (L, U, parallel, island, open, straight for kitchen; bed position or seating layout for others), room dimension W x D, ceiling height, furniture highlights (structured list of furniture items with material), storage features, wall features, lighting scheme, ideal for (household type), countertop and backsplash for kitchen | feet or metres; measured or estimated |
| Modular unit (wardrobe, TV unit, crockery, bar, mandir, vanity) | unit type, door count and door mechanism (swing, sliding), unit dimensions W x D x H, carcass material, shutter material, shutter finish and sheen, internal accessories, handle type, mounting (wall, floor) | millimetres or feet; quoted dimensions flagged as supplier or estimated |
| Surface (ceiling, flooring, tile, paint, wallpaper, panelling, door, window, staircase) | surface type, material, finish, shape, pattern or layout, module size (tile size, plank size, roll width), coverage area, suitable rooms, lighting integration (ceiling), paint sheen and brand-neutral shade name | module in millimetres; area in square feet or square metres |
| Whole home (BHK and type) | home type (flat, villa, duplex, penthouse, studio), bhk, carpet area, number of rooms covered with per-room sub-records, modular units included, scope (full home, renovation, partial), project duration, city | area in square feet with measured or estimated flag; duration in weeks as estimated |

### 10.4 Listing and detail behaviour Tatva should build

Breadcrumbs on every page. Filters: style, colour family, material, budget band, size range, city, with counts per option. Sort: newest, most saved, size, budget. Pagination on the collection's own path with a real page 2. Cards with badges for style, size and price state, and per-card save and share. Detail pages with an image gallery with per-room captions, the structured spec block from 10.3, similar designs computed by facet overlap, links to each collection the design belongs to, and a guide link. Empty states instead of fallback catalogues. Counts computed from the index and shown once.

## 11. Appendix: URLs read across the three notes (deduplicated)

Base host is https://www.livspace.com unless shown in full.

### 11.1 Discovery files

/robots.txt; /llms.txt; /llms-full.txt; /sitemap.xml; /sitemap-static.xml; /sitemap-dynamic.xml; /sitemap-products.xml (first 100k characters); /in/sitemapIndex.xml; /in/sitemap.xml; /in/sitemap-magazine.xml (four slices, whole file); /in/sitemap-design-ideas.xml (five windows of 100k characters); /in/sitemap-design-ideas-listing-image.xml; /in/sitemap-city-hyperlocal-pages.xml (first 100k characters); /in/sitemap-livspace-tv-listing.xml; /in/sitemap-livspace-tv-video-detail.xml; /in/sitemap-portfolio.xml.

Not fetched: /in/sitemap-magazine-image.xml; /in/sitemap-design-ideas-image.xml; /in/sitemap-portfolio-image.xml.

### 11.2 Design Ideas hub and 28 category pages

/in/design-ideas; /in/design-ideas/kitchen-designs; /in/design-ideas/bedrooms; /in/design-ideas/living-rooms; /in/design-ideas/dining-room; /in/design-ideas/bathroom; /in/design-ideas/study-room-designs; /in/design-ideas/home-office; /in/design-ideas/kids-room; /in/design-ideas/guest-bedroom; /in/design-ideas/balcony; /in/design-ideas/space-saving-designs; /in/design-ideas/wardrobe-designs; /in/design-ideas/tv-unit-designs; /in/design-ideas/pooja-room; /in/design-ideas/foyer-room; /in/design-ideas/crockery-unit-designs; /in/design-ideas/home-bar-designs; /in/design-ideas/home-wallpaper-designs; /in/design-ideas/false-ceiling-designs; /in/design-ideas/wall-paint-designs; /in/design-ideas/wall-decor-designs; /in/design-ideas/window-designs; /in/design-ideas/flooring-designs; /in/design-ideas/tile-designs; /in/design-ideas/kitchen-sinks; /in/design-ideas/door-designs; /in/design-ideas/staircase-designs; /in/design-ideas/home-interior-designs.

Pagination checks: /in/design-ideas/kitchen-designs?page=2 (fetched, same cards as page 1); /in/design-ideas/false-ceiling-designs?page=2 (blocked by the tool, not fetched).

### 11.3 Child collection and city pages

/in/design-ideas/kitchen-designs/l-shape-kitchen; /in/design-ideas/kitchen-designs/bengaluru; /in/design-ideas/wardrobe-designs/sliding-door; /in/design-ideas/home-wallpaper-designs/living-room-ideas; /in/design-ideas/false-ceiling-designs/bedroom-ceiling; /in/design-ideas/wall-paint-designs/bedroom-wall-painting-ideas; /in/design-ideas/flooring-designs/marble-tiles; /in/design-ideas/tile-designs/bathroom; /in/design-ideas/door-designs/plywood-door-design; /in/design-ideas/door-designs/glass-pooja-room-door-design; /in/design-ideas/staircase-designs/staircase-railing-designs; /in/design-ideas/home-interior-designs/one-bhk-interior; /in/design-ideas/home-interior-designs/2-bhk-interior; /in/design-ideas/home-interior-designs/3-bhk-interior; /in/design-ideas/home-interior-designs/4-bhk-interior (probe).

### 11.4 Design detail pages

/in/design-ideas/kitchen-designs/designs/contemporary-beige-l-shaped-kitchen-design-with-glass-crockery-cabinets-d-inki-jas2026-391
/in/design-ideas/bedrooms/designs/modern-master-bedroom-design-with-mustard-yellow-bed-and-slatted-wardrobe-d-inmbr-amj2026-1004
/in/design-ideas/wardrobe-designs/designs/6-door-geometric-contemporary-swing-wardrobe-design-d-inwr-amj2025-101
/in/design-ideas/living-rooms/designs/contemporary-living-room-design-with-terracotta-sofa-and-marble-table-d-inlr-ond2026-364
/in/design-ideas/false-ceiling-designs/designs/modern-single-layer-false-ceiling-design-with-rectangular-gypsum-frame-d-infc-amj2026-1105
/in/design-ideas/flooring-designs/designs/modern-flooring-design-with-cool-grey-planks-and-running-bond-d-infl-ond2026-10
/in/design-ideas/tile-designs/designs/minimal-tile-design-with-floor-to-wall-terrazzo-and-brass-shower-d-intd-ond2026-6
/in/design-ideas/home-interior-designs/designs/ht_in_ki_0305-modern-2bhk-flat-design-with-blue-accents-and-gold-highlights

Sample detail URLs noted from listings but not fetched (one per category): guest-bedroom ...caramel-suede-bed-and-charcoal-panel-d-ingb-ond2026-381; kids-room ...navy-corner-bed-and-white-desk-d-inkb-ond2026-390; dining-room ...travertine-table-and-mustard-chairs-d-indr-ond2026-378; bathroom ...beige-tiles-and-round-backlit-mirror-d-inbr-amj2026-299; study-room-designs ...polka-dot-wallpaper-d-inst-ond2023-1583; home-office ...arched-led-nook-and-double-desk-d-inho-ond2026-204; balcony ...rattan-egg-swing-and-leaf-pattern-rug-d-inbl-ond2026-386; space-saving-designs ...rattan-bunk-bed-d-inssd-ond2026-400; tv-unit-designs ...acacia-wood-panel-and-fluted-slat-d-intv-ond2026-225; pooja-room ...backlit-circular-om-cutout-and-floating-glass-shelves-d-inpr-amj2026-568; foyer-room ...tall-wardrobe-and-blue-console-d-info-ond2026-196; crockery-unit-designs ...teak-credenza-and-side-glass-display-d-incu-ond2026-298; home-bar-designs ...compact-credenza-and-wine-matrix-d-inhbd-ond2026-304; home-wallpaper-designs ...peach-floral-sprig-motifs-nook-d-inwl-ond2026-182; home-interior-designs/designs/ht_in_ki_0310-contemporary-1bhk-flat-design-with-parallel-kitchen-and-yellow-highlights.

### 11.5 Magazine

Hub and types: /in/magazine; /in/magazine/type/rooms; /in/magazine/type/livspace-homes.

Categories: /in/magazine/category/decor-and-inspiration; /ceiling-design; /furniture; /home-decor; /lighting; /wall-design; /renovations; /expert-advice; /interior-design; /vastu; /home-organisation; /materials; /trendsx-decor-and-inspiration; /storage; /wardrobes (all under /in/magazine/category/).

Articles: /in/magazine/storage-solutions-wardrobe-design-ideas-2bhk; /in/magazine/sage-green-colour-in-interior-design; /in/magazine/design-styles-for-home; /in/magazine/8-material-combinations-interior-design; /in/magazine/room-colour-combination; /in/magazine/latest-interior-design-trends-in-india; /in/magazine/gallery-sofa-design; /in/magazine/interior-design-styles-for-every-personality.

### 11.6 Other paths referenced but not fetched

/in/interiors/home-interior-price-calculator; /in/interiors/kitchen-price-calculator; /in/interiors/wardrobe-price-calculator; /in/interiors/hire-a-designer; /in/interior-designer-near-me; /in/interiors/offerings/full-home-interiors; /in/interiors/offerings/know-your-wardrobe; /in/interiors/offerings/finishes/{laminates, acrylic, membrane, pu-paint, glass}; /in/livspace-portfolio/{delivered-projects, conceptulized-projects, conceptualized-projects, upcoming-projects}; /in/livspace-tv-videos/{kitchen-designs, design-inspiration, bedroom-designs, 2-bhk, 3-bhk, 4-bhk, expert-advice, vastu-tips}; /in/page/livspace-reviews; /products/collections/{dining-room, kitchen, space-saving-furniture, hydraulic-storage-beds, side-and-nested-tables}/shop and other shop category paths; /in/magazine/tag/<slug>; stage2.livspace.com calculator links (staging host).
