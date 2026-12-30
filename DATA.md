# ATV Maps — GeoJSON data guide

All trail data lives in `data/*.geojson` as GeoJSON `FeatureCollection`s.
Coordinates are always **[longitude, latitude]**. Lines are `LineString` or
`MultiLineString`; junctions/towns/closure points are `Point`. After any
edit, run `node tools/validate-data.mjs` and fix every error.

## Which file?

| File | Only put a record here when… |
|---|---|
| `atv-trails.geojson` | ATV access is **documented** (club/municipal/state/landowner source). |
| `snowmobile-trails-north/south.geojson` | It's a snowmobile route shown for reference. Never implies ATV access. |
| `shared-trails.geojson` | Dual ATV + snowmobile use is **independently verified**. |
| `junctions.geojson` | A documented junction point/sign (note what the sign actually proves). |
| `towns.geojson` | Town/destination reference points (not trailheads). |
| `closures.geojson` | A closure/restriction with a documented source and dates. |
| `photos.geojson` | Trail View photo pin. Hosted `photo_url` images must be the owner's own photos (or clearly licensed with attribution) — never copied Google Street View imagery. |

## Properties (every record)

| Property | Required | Meaning |
|---|---|---|
| `id` | ✅ | Unique, stable, URL-safe (used in `#deep-links`). e.g. `AK-39`, `atv-its81-madawaska` |
| `name` | ✅ | Display name. |
| `access_classification` | ✅ | e.g. `atv-verified`, `snowmobile-reference`, `shared-verified`, `town-reference`, `closure`. |
| `source` | ✅ | Who/what documents this: club + map edition, town office, state dataset, sign photo, GPS track date… |
| `description` | | Plain-language summary shown in details. |
| `route_id` | | Official trail number/designation if different from `id`. |
| `route_refs` | | Array of connected route refs, e.g. `["ITS 81", "ITS 83"]`. |
| `destinations` | | Array of destination names (searchable). |
| `aliases` | | Array of alternate names (searchable). |
| `access_status` | | `open`, `closed`, `seasonal`, `unknown`, `unverified`… |
| `seasonal_restrictions` | | Dates/conditions, or `null` if none documented. |
| `closure_info` | | Closure details + dates, or `null`. |
| `verified_date` | | `YYYY-MM-DD` access/status was last confirmed, or `null` = not yet verified. |
| `notes` | | Anything a rider/editor must not miss. |
| `photo_url` | photos only ✅ | Relative path to hosted photo, e.g. `assets/photos/ak37-sign-snow.svg` (JPEG embedded in SVG so the text-only GitHub push tool can publish it; max ~1200 px wide, EXIF stripped). |
| `photo_date` | photos only | `YYYY-MM-DD` the photo was taken. |

Do **not** add a typed-in distance: the site computes mapped length from the
geometry itself, so the number can never disagree with the drawn line.

## Copy-ready examples

> ⚠️ The coordinates below are **format examples only** (a short stub near
> AK-39) — do not publish them as a real trail. Replace with documented
> geometry and a real source.

ATV trail line (`data/atv-trails.geojson`):

```json
{
  "type": "Feature",
  "geometry": { "type": "LineString",
    "coordinates": [[-68.32505, 47.33016], [-68.32000, 47.33500]] },
  "properties": {
    "id": "example-atv-segment",
    "name": "Example ATV segment (replace me)",
    "route_id": null,
    "route_refs": [],
    "destinations": [],
    "description": "What this segment connects, in plain language.",
    "access_classification": "atv-verified",
    "access_status": "seasonal",
    "seasonal_restrictions": "Example: open May 15–Nov 30, weather permitting.",
    "closure_info": null,
    "source": "Example: <club name> trail map, <edition/date>, confirmed by <name/role>.",
    "verified_date": "2026-12-28",
    "notes": "Example: landowner permission on file with the club."
  }
}
```

Closure point (`data/closures.geojson`):

```json
{
  "type": "Feature",
  "geometry": { "type": "Point", "coordinates": [-68.32505, 47.33016] },
  "properties": {
    "id": "example-closure",
    "name": "Example closure (replace me)",
    "description": "Bridge washout; no through travel.",
    "access_classification": "closure",
    "access_status": "closed",
    "seasonal_restrictions": null,
    "closure_info": "Closed from YYYY-MM-DD until further notice.",
    "source": "Example: <club/town/state> notice dated YYYY-MM-DD.",
    "verified_date": "2026-12-28",
    "notes": "Remove this record when the source confirms reopening."
  }
}
```

## Editing workflow

1. Get the documented source first (map, notice, GPS track, sign photo).
2. Add/edit the feature in the correct file with all required properties.
3. `node tools/validate-data.mjs` — fix errors, consciously accept warnings.
4. Serve locally (`python3 -m http.server 8000`), check the record renders,
   searches, and its details read correctly on desktop + phone widths.
5. Commit/push; GitHub Pages redeploys. Hard-refresh the live site to verify.
