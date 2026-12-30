#!/usr/bin/env node
/* ATV Maps data validator — run before publishing:  node tools/validate-data.mjs
   Enforces the data-integrity rules so a bad record fails loudly instead of
   quietly appearing on the public map. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  atv: 'data/atv-trails.geojson',
  snow_north: 'data/snowmobile-trails-north.geojson',
  snow_south: 'data/snowmobile-trails-south.geojson',
  shared: 'data/shared-trails.geojson',
  junctions: 'data/junctions.geojson',
  towns: 'data/towns.geojson',
  closures: 'data/closures.geojson',
  photos: 'data/photos.geojson',
};
const REQUIRED = ['id', 'name', 'access_classification', 'source'];
let errors = 0, warnings = 0, missingVerified = 0;
const seenIds = new Map();
const fail = m => { console.error('ERROR  ' + m); errors++; };
const warn = m => { console.warn('WARN   ' + m); warnings++; };

function checkCoords(coords, where) {
  if (typeof coords[0] === 'number') {
    const [lng, lat] = coords;
    if (!(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90))
      fail(`${where}: coordinate out of range [${lng}, ${lat}] (GeoJSON order is [longitude, latitude])`);
    else if (!(lat > 43 && lat < 48.5 && lng > -71.5 && lng < -66))
      warn(`${where}: coordinate [${lng}, ${lat}] is outside Maine — intentional?`);
  } else coords.forEach(c => checkCoords(c, where));
}

for (const [layer, file] of Object.entries(FILES)) {
  let data;
  try { data = JSON.parse(readFileSync(join(root, file), 'utf8')); }
  catch (e) { fail(`${file}: cannot parse — ${e.message}`); continue; }
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    fail(`${file}: not a GeoJSON FeatureCollection`); continue;
  }
  console.log(`${file}: ${data.features.length} feature(s)`);
  data.features.forEach((f, i) => {
    const where = `${file} feature ${i} (${f?.properties?.id || f?.properties?.name || 'unnamed'})`;
    if (!f.geometry || !f.geometry.coordinates) { fail(`${where}: missing geometry`); return; }
    checkCoords(f.geometry.coordinates, where);
    const p = f.properties || {};
    for (const key of REQUIRED)
      if (!p[key]) fail(`${where}: missing required property "${key}"`);
    if (p.id) {
      if (seenIds.has(p.id)) fail(`${where}: duplicate id "${p.id}" (also in ${seenIds.get(p.id)})`);
      seenIds.set(p.id, file);
    }
    const cls = String(p.access_classification || '').toLowerCase();
    if (layer === 'atv' && !cls.includes('atv'))
      fail(`${where}: in ATV layer but access_classification "${p.access_classification}" does not document ATV access`);
    if (layer === 'atv' && cls.includes('snowmobile-reference'))
      fail(`${where}: snowmobile-reference record must never be in the ATV layer`);
    if (layer === 'shared' && !cls.includes('shared'))
      fail(`${where}: in shared layer but access_classification does not say shared/dual-use verified`);
    if ((layer === 'atv' || layer === 'shared') && !p.verified_date) missingVerified++;
    if (layer === 'photos' && !p.photo_url)
      fail(`${where}: Trail View photo record without photo_url`);
    if (layer === 'closures' && !p.closure_info && !p.description)
      warn(`${where}: closure without closure_info/description`);
    if (p.verified_date && !/^\d{4}-\d{2}-\d{2}$/.test(p.verified_date))
      fail(`${where}: verified_date must be YYYY-MM-DD`);
  });
}
if (missingVerified) warn(`${missingVerified} ATV/shared record(s) without verified_date — source layer documents use, but no per-segment confirmation date is recorded`);
console.log(`\n${errors} error(s), ${warnings} warning(s)`);
process.exit(errors ? 1 : 0);
