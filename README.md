# Renttool

A SvelteKit web app for gauging what a move would be like. Put in a salary offer and a city,
and the city shows up as a two-sided postcard: a photo on the front (or drawn ridgeline art
when no photo is found), and on the back the rent there, your rent ceiling as a stamp,
what you'd keep each month, and a map of nearby towns coloured by whether rent fits. Below
the card: where the money goes, nearby towns against your ceiling, a short Wikipedia lead,
city facts, and pre-filtered searches on Zillow, Apartments.com, Zumper, and HotPads.
The home page at `/` is a 3D map where each city stands as tall as its rent, under a glass
ceiling set by your salary. Once you save jobs or cities it shows those first instead, each on
its own plate, with a link to the whole country. It keeps a link back to your last city. Each city
opens at `/city`, and older `/?city=` links redirect there. The `/compare` view compares up to five cities with an
independent salary and optional entered take-home pay for each comparison entry.
The plan shows the salary saved in Compare and offers an explicit update when it differs.
Updating a comparison salary clears that entry’s entered paycheck, while retaining its expense override.

Choose a one-bedroom, two-bedroom, or shared two-bedroom (an equal split between two
people). The housing choice applies to rent decisions, the map, comparisons, equivalent
salaries, and listing searches. Shared housing searches use the whole apartment ceiling,
twice your personal rent target; Zillow also carries the selected bedroom count.
Rent estimates within 5% below the ceiling use a neutral “Near your rent ceiling” message.
Optional recurring expenses and a savings target show the money left after rent and goals.
They apply across the comparison set. Entered take-home pay belongs to its city and salary
and clears when either changes; estimated tax figures remain visible separately.

The default personal rent ceiling reserves expenses, savings, and a monthly buffer from
entered or estimated take-home pay, capped at the 30%-of-gross-income benchmark.
Choose the gross-income benchmark alone in personal expenses if preferred. Listings,
map markers, nearby options, and comparisons use the chosen ceiling; cities without an
entered paycheck use their own modeled taxes. Each comparison can override monthly
expenses independently, including an explicit zero, and equivalent salaries account
for those overrides.

The apartment check accepts your share of quoted rent, utilities, parking, recurring
fees, deposit, and moving costs. It shows total monthly housing, remaining spending
room, and first-month move-in cash. Inputs are temporary, reset with city/housing changes,
and are excluded from links. Avoid also entering the same costs under recurring expenses.
Warnings identify the rent-ceiling overage and any monthly buffer or budget shortfall separately.

Discovery supports lowest rent, most spending room, rent closest to ceiling, and
straight-line distance from a bundled reference city. Filters persist in session storage
when returning from a city page or reloading the same browser tab.
The featured city stays still during a visit; city discovery remains available through the filters.

Nearby options include a **Commute time** destination search and a maximum driving-time
filter (15–90 minutes). Select an address result to calculate routes from the existing
nearby city centers; the candidate list remains limited to eight places within roughly
25 miles of the active city. This does not filter the map or external listing searches.
Times exclude live traffic; they are not rush-hour or apartment-specific estimates.
Unknown routes are excluded only while the filter is active. Provider failures leave
all nearby cities visible with a retry action. The selected destination and time limit are
saved in this browser and retained across reloads, city changes, and Compare. Compare shows
each entry’s drive time and whether it meets the limit in its card and full breakdown;
comparison entries remain visible even when they exceed the limit. Missing city coordinates
use the bundled coordinate lookup. Routing times are recalculated on each visit.
Clear removes the saved destination. Commute settings stay out of the page address on the
city and compare pages.

Address searches use Photon; one OSRM table request calculates all driving times through
[FOSSGIS](https://routing.openstreetmap.de/about.html). Requests are explicit (no typeahead),
with a 1.1-second per-provider, per-server-instance burst guard. The public routing service
allows at most one request per second and no heavy usage. Before scaling to multiple server
instances or higher traffic, configure `COMMUTE_OSRM_URL` for a dedicated OSRM driving server
or add a shared quota gate; the local guard is not a deployment-wide rate limiter.

Your plan syncs to the URL so a reload or a bookmark restores it, including salaries,
housing, personal costs, buffer, entered paychecks, and comparison expense overrides.

Rebuilt from the original single-file `reference/rent-city-artifact.html` into a deployable
app with serverless endpoints for search and location lookups.

## Run locally

```bash
bun install
bun run dev        # http://localhost:5173
```

Other scripts: `bun run build` (production, adapter-vercel), `bun run preview`,
`bun run format` / `bun run format:check` (Prettier, with the Svelte and Tailwind plugins),
`bun run lint` / `bun run lint:fix` (ESLint flat config), `bun run check` (type-check),
`bun run test` (Vitest unit tests; use this rather than bare `bun test`), `bun run test:data` (network-free Python data-builder tests),
`bun run data:update` (refresh Apartment List and HUD rents and realign dependent city facts),
`bun run data:check` (report whether those bundles are current and aligned),
`bun run test:e2e:install` (download Chromium), and
`bun run test:e2e` (browser/accessibility tests), `bun run images:refresh` (fill missing city
photos from Wikimedia), and `bun run images:review` (generate a local photo contact sheet).
`bun run validate` runs the format check, lint, type-check, unit tests, data-builder tests,
and build in one go.
`bun audit` is an optional manual check that needs network access.

### Data-builder tests

The data-builder regression suite is network-free: `bun run test:data` uses only the small
fixtures checked into `scripts/tests/fixtures/` and Python's standard-library `unittest`.
It exercises the Apartment List, Census ACS, and HUD transformations without downloading or
rewriting bundled snapshots. The refresh commands below are explicit maintainer operations;
they read local source files or download upstream files when no local source is provided, and
are not part of data tests.

### Browser verification

Browser verification is separate from the default unit and build checks. After installing
dependencies, run this sequence locally:

```bash
bun install --frozen-lockfile
bun run test:e2e:install
bun run test:e2e
```

On macOS, `bun run test:e2e:install` performs the normal Playwright browser install. Linux CI
uses `bunx playwright install --with-deps chromium` so Playwright's required system dependencies
are installed before the browser tests.

## Styling

Tailwind CSS v4 through `@tailwindcss/vite`. `src/app.css` holds the postcard palette (navy,
pink, sage, slate) as custom properties republished as Tailwind tokens via `@theme inline`,
plus a small set of shared `pc-` component classes (panels, cards, buttons, segmented
controls, legend keys). The postcard components in `src/lib/components/postcard/` keep their
own scoped `<style>` blocks; the stamp, pins, and fallback art are drawn in SVG and CSS.

`eslint-plugin-better-tailwindcss` enforces class hygiene: no duplicate, conflicting,
unknown, deprecated, or non-canonical classes. Class ordering is left to
`prettier-plugin-tailwindcss`.

## Data sources

| Source                                      | Endpoint            | Key needed | Notes                                             |
| ------------------------------------------- | ------------------- | ---------- | ------------------------------------------------- |
| **Photon** (OSM)                            | `/api/city-suggest` | none       | City autocomplete + coordinates                   |
| **Apartment List Rent Estimates** (bundled) | none                | none       | Monthly city 1BR/2BR estimates                    |
| **Census ACS 5-year** (bundled)             | none                | none       | Structured facts for 628 Census places            |
| **Unsplash / Wikimedia Commons**            | bundled             | none       | One credited photo per city                       |
| **Wikipedia Action API**                    | browser request     | none       | A credited photo for places without a bundled one |
| **Wikipedia REST summary**                  | browser request     | none       | Lead paragraph for the city, when one exists      |
| **FCC Area API**                            | `/api/geocode`      | none       | Coords → county FIPS                              |
| **HUD FMR** (bundled)                       | `/api/fmr`          | none       | FY2027 Fair Market Rents for **every US county**  |
| **SimpleMaps places** (bundled)             | `/api/nearby`       | none       | Nearby towns/suburbs around a point               |
| **SimpleMaps places** (bundled)             | `/api/population`   | none       | Population for a coordinate                       |
| **SimpleMaps places** (bundled)             | `/api/coordinates`  | none       | Exact city/state coordinate fallback              |

- `UNSPLASH_ACCESS_KEY` is only needed by maintainers running `bun run images:unsplash`; it is not
  needed by the deployed app.

The app **degrades gracefully** and needs **no keys at all**: 628 cities use the bundled
November 2026 Apartment List snapshot, and cities outside that snapshot resolve through the
bundled county-level HUD Fair Market Rents table
(`src/lib/data/fmr-county.json`, ~3,200 counties). HUD lookups require no runtime network
request or API key.

The UI identifies the statistic it is showing: Apartment List estimated median rent, or
HUD 40th-percentile Fair Market Rent. See
[docs/API.md](docs/API.md) for the full endpoint reference (params, responses, examples).

City pages use one optional photo per city from `src/lib/data/city-images.json`. The browser loads
the photo directly from Unsplash or Wikimedia. For a place without an entry, the browser looks for a
photo in that place's own Wikipedia article (`src/lib/cityPhoto.svelte.ts`), using the same matching,
size and license rules as the importer (`src/lib/wikimediaPhoto.ts`); the ridgeline stays when there
is none. Attribution appears wherever a photo is displayed; Wikimedia entries also include the
image title, license link, and a notice that the photo is cropped for display.
Each photo is offered in several widths (`cityImageSrcset`), so a small card never downloads the
full-size file. Wikimedia only serves fixed thumbnail widths; if a size is missing, the page falls
back to the address in the manifest.
An optional `focusY` percentage in a manifest entry adjusts its vertical crop in all photo views.

Run `bun run images:refresh` to fill missing entries from Wikimedia without an API key. The importer
matches the city/state Wikipedia article and checks its coordinates against the bundled city
coordinates. It selects landscape photos from that article, rejecting maps, flags, collages,
undersized files, duplicate photos, and files without supported license and author metadata.
It keeps existing entries and saves each accepted photo immediately, so rerunning after an
interruption resumes from the saved catalog. Failed requests exit with an error; unavailable
photos leave the previous entry intact.

- `bun run images:refresh --repair-duplicates` also attempts to replace photos shared by multiple cities.
- `bun run images:refresh --city="Anchorage, AK"` replaces one city's photo when a suitable candidate is found.
- `bun run images:review` writes `.city-images/review.html`, a searchable contact sheet with a
  filter for missing and shared photos. Open it locally to check photo subjects and crops before publishing.

The optional Unsplash importer is available through `bun run images:unsplash`. Set
`UNSPLASH_ACCESS_KEY` in `.env` or the command environment. It requires confirmed city/state
location metadata and rejects photos already assigned to another city. Full-catalog runs save each
accepted entry and wait when the hourly quota is exhausted. Use `--no-wait` to exit with the saved
checkpoint instead, or `--city="City, ST"` to target one city (`--refresh` replaces an existing entry).
Unsplash entries retain the returned CDN URLs and referral links.

The full SimpleMaps places table stays server-side. Restored cities that lack a curated
coordinate use `/api/coordinates` for an exact city/state match, avoiding a roughly 1.25 MB
places-data chunk in the browser build while retaining bundled fallback coverage.

The City snapshot replaces editorial blurbs with consistently sourced Census-place facts:
population, median household income, mean commute, renter-occupied housing share, and
rental vacancy rate. Each snapshot shows its ACS vintage and geography in the UI. Missing
optional facts remain absent; measured zeroes are displayed and remain eligible for comparison.

### Apartment List data refresh and attribution

Refresh the bundled city snapshot from the current historic Rent Estimates CSV linked by the
[Apartment List data page](https://www.apartmentlist.com/research/category/data-rent-estimates):

```bash
bun run data:update
# CI/maintenance check: exits non-zero if a newer snapshot is available
bun run data:check
```

The updater discovers the official CSV, permits only the expected Apartment List CDN and filename,
checks the source period against the CSV, refuses incomplete snapshots, and replaces the bundle
atomically. If the source adds or retires cities, the update command rebuilds the existing ACS
vintage so every bundled rent city keeps its matching city facts. A downloaded file can still be
used for a reproducible or offline refresh:

```bash
python3 scripts/build-apartment-list-data.py /path/to/Apartment_List_Rent_Estimates_YYYY_MM.csv
# optionally select a particular month already present in that file
python3 scripts/build-apartment-list-data.py /path/to/file.csv --period YYYY_MM
```

The generator keeps city-level 1BR/2BR estimates, calculates 1BR year-over-year change,
and refuses to write a snapshot with fewer than 600 cities. The downloaded source is temporary;
commit the updated rent bundles and any rebuilt city facts after running the test commands below.

Data from Apartment List Rent Estimates, © Apartment List, Inc. Use of the data is subject
to the [Apartment List Terms of Service](https://www.apartmentlist.com/about/terms). This
deployment is intended for the maintainer's private, non-commercial use; review the terms
again before making it public or using it commercially. The app keeps this attribution in
its footer.

The home page's "84% of US cities and towns" is counted over every SimpleMaps place, about 30,000,
each at the rent its own page would show, because the rent cities on the map are mostly larger and
dearer. `python3 scripts/build-rent-spread.py` counts them from the bundled files into
`src/lib/data/rent-spread.json`; `data:update` and `data:profiles` run it, and `test:data` fails if
it falls behind.

### Annual Census city-facts refresh

After the Census Bureau releases a new ACS 5-year Summary File, rebuild the city snapshot:

```bash
python3 scripts/build-acs-city-data.py --year 2025
```

The generator downloads six official table-based Summary Files plus the matching national
place Gazetteer into a temporary directory. It uses no API key and makes no runtime request
from the app. To retain or reuse the raw downloads locally, pass `--source-dir /path/to/acs`.
The builder requires at least 600 matches; `data:update` additionally checks exact rent/ACS
city membership after a rebuild and fails if any cities remain missing or extra. Review
the reported match count and sample values before committing
`src/lib/data/acs-city-facts.json`.

### HUD data refresh

`bun run data:update` discovers the latest official county-level HUD workbook, including
recognized revised releases. `bun run data:check` compares its full generated contents
with the bundle, so revisions within the same fiscal year are detected without writing
files. HUD-only operations are also available:

```bash
python3 scripts/build-fmr-data.py --latest
python3 scripts/build-fmr-data.py --check
```

When HUD publishes or revises its county-level Fair Market Rent workbook, regenerate the
bundle with an explicit fiscal-year label and either the official URL or a downloaded file.
Get the county-level XLSX from the [official HUD FMR dataset page](https://www.huduser.gov/portal/datasets/fmr.html):

```bash
python3 scripts/build-fmr-data.py --year FY2027 --url https://www.huduser.gov/portal/datasets/fmr/fmr2027/FY27_FMRs.xlsx
# or
python3 scripts/build-fmr-data.py --year FY2027 --input /path/to/FY27_FMRs.xlsx
```

Running the script without arguments rebuilds the currently bundled FY2027 release. A different
year requires an explicit source. The
generator refuses to overwrite the bundle when fewer than 3,000 counties are parsed and
prints the final county count and file size. Review the metadata and sample counties, then run:

```bash
bun run check
bun run test
bun run build
bun run test:e2e
git add src/lib/data/fmr-county.json src/lib/data/fmr-meta.json
```

Commit the regenerated JSON together with the fiscal-year documentation update.

## Structure

- `src/lib/data/` — bundled rent, ACS, and place data plus coordinates and tax tables
- `src/lib/` — city-aware estimated tax/budget math, formatting, search links, typed API client,
  `appState.svelte.ts` (the rent-plan workspace), `cityCatalog.svelte.ts` (canonical city identity,
  off-list placeholders, stored-city validation, and reference-safe enrichment),
  `rentLookupCoordinator.ts` (shared coordinate and rent-request cancellation),
  `rentPlanPresentation.svelte.ts` (the presentation seam used by both planning routes),
  `planRepresentation.ts` (canonical shareable URL encoding),
  `urlSync.svelte.ts` (state ⇄ address bar), and `salaryField.svelte.ts` (the salary input's own
  state). The workspace keeps plan orchestration, browser storage, and comparison-cap rules behind
  injected adapters; city identity and enrichment stay in the catalog, and lookup coordination stays
  behind the same public workspace seam.
  URL synchronization uses SvelteKit shallow routing so canonical links and city-level Back/Forward
  history stay aligned with the client router.
- `src/lib/planning.ts` — shared housing, monthly expenses, savings, paycheck validation,
  and qualifications for mixed-source comparisons; `cityDiscovery.ts` filters the bundled
  cities by rent target, state, and population.
- `src/lib/compare/` — the compare view's logic: `comparisonModel.ts` (shared comparison input and
  view types), `decision.ts` (metric view model, fit status, and decision briefs),
  `salaryEquivalence.ts` (equivalent-salary analysis), `links.ts` (city navigation links),
  `comparisonSet.svelte.ts` (membership, committed salaries, and persistence), and
  `salaries.svelte.ts` (editable salary drafts)
- `src/lib/components/ui/` — shared: CitySearch (autocomplete combobox), SalaryInput,
  SectionHeading, StatGrid, ThemeToggle
- `src/lib/components/city/` — the city view: CitySidebar (brand, search, salary, actions,
  BudgetCard), SalarySlider, CityActions, CityHeadline, CityImage, Verdict, CityFacts, SearchLinks,
  NearbySuburbs, RentTrendChart, TaxBreakdownChart, ComparisonTable, RentMap (Leaflet),
  SourcesFooter
- `src/lib/components/compare/` — the compare view: ScenarioCard, CompareHighlights,
  CompareMetricsTable
- `src/routes/` — the rent-plan view (`/`), comparison view (`/compare`), privacy page, and terms
  page
- `src/routes/api/` — the serverless data and commute endpoints

The planning routes (`/` and `/compare`) are orchestration only: they use the rent-plan
presentation seam to wire state and intents to components, while owning the section rhythm (the
hairline between result sections and the staggered entrance). Components receive that rhythm
through a `class` prop rather than a `:global()` selector.

## Deploy

Push to a repo and import into Vercel (adapter-vercel is already configured), or run
`vercel`. No API keys are required for off-list HUD rent coverage.

GitHub Actions runs `bun run validate` and the Chromium end-to-end suite on pushes and pull
requests. The app targets Node 22 on Vercel.

### Map tiles

The affordability map uses standard OpenStreetMap tiles with visible attribution, browser caching, and an origin referrer. Only visible tiles are requested; do not add prefetching or offline downloads. Review the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) before expanding map traffic. Browser tests block remote tiles.
