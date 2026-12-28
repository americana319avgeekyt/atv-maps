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
