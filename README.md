# ATV Maps — Northern Maine Trails

A polished, Google Maps–inspired (original branding, no Google assets) regional
trail-mapping website for Northern Maine. Static site: HTML, CSS, vanilla
JavaScript, [Leaflet](https://leafletjs.com/) 1.9.4, OpenStreetMap standard
tiles, Esri World Imagery satellite tiles, and GeoJSON trail data. No backend,
no build step — it runs as-is on GitHub Pages.

## Planning coverage

Northern Maine, with reference points **Fort Kent** (north), **Macwahoc**
(east — replaces Danforth), **Millinocket** (west), and the **Houlton** region
(south). This is a planning area, not a legal boundary.

## What's implemented (v2, slate-teal Google Maps-style theme)

- Full-screen interactive map: smooth pan/zoom, scale bar, zoom controls.
- Floating search card with live suggestions. Search by **town**, **trail
  number / route ID**, **junction identifier** (try `AK-39`), or
  **destination** (try `Van Buren`). Keyboard: ↑/↓ + Enter, Esc.
- Expandable information sidebar (mobile: bottom sheet with drag-handle tap
  to expand; ☰ toggles the panel), Google Maps-style category chips under
  the search bar (ATV / Snowmobile / Shared / Junctions / Towns), ITS route
  shields and junction labels that appear as you zoom in, and a network
  mileage summary in the panel.
- **Six independently selectable layers**, each with its own GeoJSON file,
  colour/symbol, and live record count:
  1. ATV trails (muted slate-teal #497A8B solid) — `data/atv-trails.geojson`
  2. Snowmobile reference trails (blue dashed) — `data/snowmobile-trails.geojson`
  3. Verified shared trails (purple) — `data/shared-trails.geojson`
  4. Trail junctions (red pins) — `data/junctions.geojson`
  5. Towns & destinations (labelled dots) — `data/towns.geojson`
  6. Closures & restrictions (orange ✕ / dashed) — `data/closures.geojson`
- Clickable markers and trail lines (with a wide invisible tap target for
  phones) opening a details panel: access classification/status badges,
  source, last-verified date, seasonal restrictions, closure info, notes,
  coordinates, destinations, and trail refs.
- **Distance calculations**: every mapped line's length is computed from its
  own drawn geometry (never a typed-in number), plus a 📏 measure tool
  (tap points, undo/clear, mi + km).
- **Directions**: "Road directions to this point" opens OpenStreetMap road
  directions (from your location if you've used ◎). This is road routing to
  a point — *not* trail routing, and it does not confirm trail access.
  Trail-by-trail routing is only offered once verified, connected trail
  geometry exists (see Outstanding below).
- Standard / satellite basemap switch with proper attribution
  (© OpenStreetMap contributors; Powered by Esri).
- Geolocate (◎), reset view (⌂), copy coordinates, copy deep link
  (`#AK-39` opens that record), browse list with All/Towns/Junctions/
  Trails/Closures filters.
- Honest data states: loading pill, per-layer counts, an explicit error
  banner with retry if any GeoJSON fails, and "0 records = nothing verified
  loaded yet, not that nothing exists" messaging. Missing data is never
  silently shown as an empty verified network.
- Responsive desktop + mobile layout, accessible labels/focus states,
  reduced-motion support, web-app manifest + favicon.
- `tools/validate-data.mjs` — data-integrity checker (see below).

## Data integrity rules (non-negotiable)

- **Never** classify a snowmobile trail as an ATV trail without independent
  verification of ATV access. The validator rejects snowmobile-reference
  records in the ATV layer.
- Never invent trail locations, permissions, distances, or closures.
- Every record carries: `source`, `verified_date`, `access_classification`,
  `access_status`, `seasonal_restrictions`, `closure_info`, `notes`
  (see `DATA.md` for the full schema and copy-ready examples).
- The closures layer stays empty until a documented closure source exists.

### V2 trail data (loaded Dec 28, 2026)

Built by `tools/build-data.py` from public statewide ArcGIS layers hosted by
Center for Community GIS, clipped to the planning coverage, simplified to ~8 m:

| Layer | Segments | Mapped miles in coverage |
|---|---:|---:|
| ATV trails | 182 | 1,182.2 |
| Snowmobile reference | 1,104 | 2,303.5 |
| Verified shared | 39 | 103.6 |
| Junctions (AK/PT) | 40 | — |
| Towns | 13 | — |
| Closures | 0 | — |

- **ATV**: every segment in the Maine statewide ATV trail layer (Bureau of
  Parks and Lands ATV program club data; 155 segments, 35 clubs) plus
  ATV-flagged Maine Trail Finder trails. Width limits, club-membership, and
  no-motorcycles source notes are kept in each record.
- **Snowmobile**: every segment in the Maine statewide snowmobile layer
  (BPL / Maine Snowmobile Association club data; 1,099 segments, ~101 clubs;
  ITS 73/81/83/85/86/88/89/90/92/105/110/111/112/114/116/120 corridors plus
  connector and local club trails) plus snowmobile-flagged Trail Finder trails.
- **Shared**: Trail Finder trails flagged for BOTH ATV and snowmobile use
  (Bangor & Aroostook Rail Trail, Aroostook Valley Trail, Katahdin Region
  Multiuse Trail, Salmon Brook Lake Bog, Mt Chase, Dolby, Stockholm).
- **Junctions**: AK1–AK39 and PT11–PT23 from the Northern Maine Snowmobile
  Trails 2026–2027 map junction table. **AK-39** keeps the project-supplied
  photographed-sign coordinates (47.33016, -68.32505; ITS 81/83), corroborated
  by that map within ~70 ft — still snowmobile-reference, not ATV access.
- Town points are approximate centres, not trailheads/access points.
- Cross-check: OpenStreetMap has 577 ATV/snowmobile-designated ways in the
  coverage; they largely duplicate the state club layers (and include
  private-access ways), so they were a coverage check, not merged.
- Honest limits: source club/GPS dates vary in age; 192 ATV/shared records
  have no per-segment verified date (validator warning). Routes change with
  landowner permission, harvests, and weather. "All trails" = all segments in
  these statewide public datasets inside the coverage, not a guarantee every
  local spur on the ground is captured.

## Run locally

GeoJSON is loaded with `fetch`, so serve the folder (opening `index.html`
as a `file://` page will block data loading in most browsers):

```bash
cd atv-maps
python3 -m http.server 8000
# open http://localhost:8000
```

Leaflet and basemap tiles require an internet connection.

## Validate data before publishing

```bash
node tools/validate-data.mjs
```

Checks every GeoJSON file: valid FeatureCollection, required properties,
duplicate IDs, coordinate sanity (catches lat/lng swaps), ATV/shared
classification rules, and `verified_date` format. Fix all errors before
deploying; warnings need a conscious decision.

## Deploy to GitHub Pages

1. Create a GitHub repository, e.g. `atv-maps`.
2. Upload **the contents of this folder** to the repository root
   (`index.html` must sit at the root). All paths are relative, so it works
   at `https://<user>.github.io/atv-maps/` with no changes.
3. Repository **Settings → Pages → Build and deployment**: Source =
   *Deploy from a branch*, Branch = `main`, folder = `/ (root)`. Save.
4. Wait for the Pages build, then open the published URL and hard-refresh
   (Ctrl/Cmd+Shift+R) to bypass cached files.
5. Verify on the live URL: map loads, satellite toggles, search finds
   `AK-39`, layer counts show, details panel opens. Then check on a phone.

To update later: edit files, run the validator, commit/push to `main` —
Pages redeploys automatically.

## Outstanding data & verification requirements

Nothing below is guessed in the current build; each item needs a documented
source before it appears on the map:

1. **Per-segment currency** — club-by-club confirmation that each loaded
   segment is still open/routed as drawn, with `verified_date` recorded
   (192 ATV/shared records currently have no confirmation date).
2. **Local spurs not in state layers** — club-only trails that never reached
   the statewide datasets; add only with documented geometry + permission.
3. **Shared-use confirmation** — re-verify dual-use flags with managers.
4. **AK-39 / junction field checks** — sign details and any ATV legality.
5. **ATV junction/access points** — documented trailheads and parking.
6. **Closures/restrictions feed** — a documented source and update routine;
   the closures layer stays empty rather than implying "all open."
7. **Seasonal rules** — opening/closing dates or conditions per route/club.
8. **Trailheads, parking, fuel, services** — only with documented locations
   and permission status; town centres are not substitutes.
9. **Trail routing** — needs verified, connected geometry with junction
   topology before turn-by-turn trail directions can be offered honestly.
10. **Satellite terms check** — Esri World Imagery is used with attribution
    as in the starter; re-confirm current Esri terms for your use before
    heavy public traffic, and consider a keyed provider if usage grows.
11. **Offline use** — not included; tile/data caching for no-signal riding
    would need a service worker and tile-provider permission.

## Files

```
index.html                  page structure
styles.css                  all styling (desktop + mobile bottom sheet)
app.js                      map, layers, search, details, measure, data loading
manifest.webmanifest        installable-web-app metadata
assets/favicon.svg          ATV Maps pin logo
data/atv-trails.geojson
data/snowmobile-trails.geojson
data/shared-trails.geojson
data/junctions.geojson      AK-39 snowmobile-reference junction
data/towns.geojson          13 town/destination reference points
data/closures.geojson
tools/validate-data.mjs     data-integrity validator
tools/build-data.py         rebuild trail GeoJSON from public state layers
DATA.md                     GeoJSON schema + copy-ready record examples
JARVIS_HANDOFF.md           original project handoff (preserved)
```
