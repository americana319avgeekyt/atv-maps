# Jarvis handoff — ATV Maps

You are continuing the ATV Maps project. The repository is a static GitHub Pages website.

## Goal
Build a polished, Google Maps-inspired interface for a Northern Maine trail map. Keep the product name exactly **ATV Maps**.

## Current stack
- HTML, CSS, vanilla JavaScript
- Leaflet 1.9.4
- OpenStreetMap standard tiles
- Esri World Imagery satellite layer (review terms/attribution)
- GeoJSON data files

## First tasks
1. Inspect the existing files before changing them.
2. Improve the UI while keeping it fast, responsive, and accessible.
3. Add support for rendering GeoJSON LineStrings from `data/atv-trails.geojson` and `data/snowmobile-trails.geojson` as separate layers.
4. Preserve the separation between ATV routes and snowmobile references.
5. Add source/verification metadata to every route and show it in the details panel.
6. Add useful loading/error states and avoid silently treating missing data as an empty verified trail network.
7. Keep GitHub Pages compatibility: use relative paths, no backend, no build step unless explicitly justified.

## Critical mapping rules
- The AK-39 junction is at latitude 47.33016, longitude -68.32505.
- The provided sign photo documents snowmobile signage (ITS 81 / ITS 83). Keep it as a snowmobile-reference junction.
- Never label ITS routes or snowmobile trails as ATV-legal without separate authoritative confirmation.
- Never invent trail geometry, access permissions, closures, or distances.
- Distinguish verified, unverified, closed, seasonal, and unknown access status.
- Treat the proposed regional extent as a planning area, not a legal boundary.

## Initial project geography
Northern Maine planning coverage. Macwahoc replaces Danforth as the eastern reference point. Millinocket and the Houlton area remain in the broad planning extent. Fort Kent is the northern reference point.

## Definition of done for the first iteration
- Map loads and is usable on desktop and mobile.
- Standard and satellite basemaps work.
- ATV, snowmobile-reference, and junction layers can be toggled independently.
- GeoJSON line features display with distinct styling.
- Search finds known towns, trails, and junctions.
- Clicking a feature displays its source and verification status.
- No unverified snowmobile route is presented as ATV access.

## v3.0 update (Dec 30, 2026) — statewide + Trail View
- Coverage is now the **whole state of Maine** at Owen's direction ("make it
  for the whole state, and pull up photos so we can make an street view").
  `tools/build-data.py` BBOX = (-71.10, 43.00, -66.90, 47.50); it also writes
  `towns.geojson` (36 approximate centres). Closures/photos files are NOT
  written by the build — field records there survive rebuilds.
- Counts: ATV 641 (4,752.7 mi), snowmobile 4,340 (12,817.5 mi), shared 162
  (270.9 mi), junctions 42 (AK31 joined when coverage widened; AK-39 keeps
  Owen's 47.33016, -68.32505; AK-37 field-verified Dec 30), towns 36,
  closures 2 (both cleared Dec 28), Trail View photos 3. Total 5,226.
- Trail View: `data/photos.geojson` + `assets/photos/` (owner's own photos
  only). Every details panel also links out to Google Street View pano at the
  record coordinates. Never scrape/embed Google imagery.
- Routing graph is scoped to a padded origin/destination box with wider
  retries (see nav.js `findRoute`); verified routes in README v3.0 section.
- Junction documentation is still northern-Maine only — say so honestly.
  Photo coverage is 3 pins near Madawaska until Owen adds more.
