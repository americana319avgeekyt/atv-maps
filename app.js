'use strict';
/* ATV Maps — statewide Maine trail mapping (static, GitHub Pages friendly).
   Data integrity rule: nothing is drawn or labelled ATV-legal unless its
   GeoJSON record documents that access. Empty layers stay visibly empty. */

const PLANNING_BOUNDS = L.latLngBounds([43.02, -71.08], [47.47, -66.92]); // whole state of Maine
const LAYERS = [
  { id: 'atv',       file: 'data/atv-trails.geojson',        label: 'ATV trails',
    sub: 'Documented ATV access only', color: '#497A8B', kindLabel: 'ATV trail' },
  { id: 'snow',      files: ['data/snowmobile-trails-north.geojson', 'data/snowmobile-trails-south.geojson'],
    label: 'Snowmobile reference trails',
    sub: 'Reference only — not ATV access', color: '#1a73e8', kindLabel: 'Snowmobile reference trail' },
  { id: 'shared',    file: 'data/shared-trails.geojson',     label: 'Verified shared trails',
    sub: 'Verified for both ATV & snowmobile', color: '#9334e6', kindLabel: 'Verified shared trail' },
  { id: 'junctions', file: 'data/junctions.geojson',         label: 'Trail junctions',
    sub: 'Documented junction signs & points', color: '#d93025', kindLabel: 'Trail junction' },
  { id: 'towns',     file: 'data/towns.geojson',             label: 'Towns & destinations',
    sub: 'Approximate town centres', color: '#3c4043', kindLabel: 'Town / destination' },
  { id: 'closures',  file: 'data/closures.geojson',          label: 'Closures & restrictions',
    sub: 'Documented closures only', color: '#e8710a', kindLabel: 'Closure / restriction' },
  { id: 'photos',    file: 'data/photos.geojson',            label: 'Trail View photos',
    sub: "Owner's field photos — tap a pin", color: '#f9ab00', kindLabel: 'Trail View photo' },
];
const layerById = Object.fromEntries(LAYERS.map(l => [l.id, l]));

/* ---------------- map & basemaps ---------------- */
const map = L.map('map', { zoomControl: false, attributionControl: true,
  preferCanvas: true, renderer: L.canvas({ tolerance: 10, padding: 0.5 }) })
  .fitBounds(PLANNING_BOUNDS);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ position: 'bottomleft', imperial: true, metric: true }).addTo(map);
/* Town labels only once zoomed in enough to read them without clutter. */
const lineLayers = [];
const syncTownLabels = () => {
  map.getContainer().classList.toggle('labels-hidden', map.getZoom() < 10);
  map.getContainer().classList.toggle('junctions-hidden', map.getZoom() < 11);
  map.getContainer().classList.toggle('shields-hidden', map.getZoom() < 9);
  const wScale = map.getZoom() < 9 ? 0.5 : map.getZoom() < 11 ? 0.75 : 1;
  for (const { layer, def, props } of lineLayers) {
    const st = lineStyle(def, props);
    layer.setStyle({ ...st, weight: st.weight * wScale });
  }
};
map.on('zoomend', syncTownLabels); syncTownLabels();

const standard = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);
const satellite = L.tileLayer(
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19,
    attribution: 'Powered by <a href="https://www.esri.com">Esri</a> — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  });

function setBasemap(which) {
  const isSat = which === 'satellite';
  if (isSat) { map.removeLayer(standard); satellite.addTo(map); }
  else { map.removeLayer(satellite); standard.addTo(map); }
  for (const [id, on] of [['basemap-standard', !isSat], ['basemap-satellite', isSat]]) {
    const el = document.getElementById(id);
    el.classList.toggle('selected', on);
    el.setAttribute('aria-pressed', String(on));
  }
}
document.getElementById('basemap-standard').addEventListener('click', () => setBasemap('standard'));
document.getElementById('basemap-satellite').addEventListener('click', () => setBasemap('satellite'));

/* ---------------- state ---------------- */
const groups = {};            // layerId -> L.layerGroup
const records = [];           // searchable records
const recordById = new Map();
let selectedId = null;
let selectionLayer = null;
let userLatLng = null;
let browseFilter = 'all';
for (const def of LAYERS) groups[def.id] = L.layerGroup().addTo(map);

/* ---------------- helpers ---------------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const titleCase = s => String(s || '').replace(/[-_]/g, ' ')
  .replace(/\b\w/g, c => c.toUpperCase());

let toastTimer = null;
function toast(msg, ms = 4200) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

function haversineMi(a, b) {
  const R = 3958.8, rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/* Length of a LineString/MultiLineString from its own geometry — never a
   typed-in distance, so the number always matches what is drawn. */
function lineLengthMi(geometry) {
  const lines = geometry.type === 'LineString' ? [geometry.coordinates]
    : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
  let total = 0;
  for (const line of lines)
    for (let i = 1; i < line.length; i++)
      total += haversineMi({ lat: line[i - 1][1], lng: line[i - 1][0] },
                           { lat: line[i][1], lng: line[i][0] });
  return total;
}
const fmtMi = mi => mi < 0.1 ? `${Math.round(mi * 5280)} ft`
  : `${mi.toFixed(mi < 10 ? 2 : 1)} mi (${(mi * 1.60934).toFixed(1)} km)`;

function featureCenter(geometry) {
  if (geometry.type === 'Point')
    return L.latLng(geometry.coordinates[1], geometry.coordinates[0]);
  const pts = [];
  const walk = c => { if (typeof c[0] === 'number') pts.push([c[1], c[0]]); else c.forEach(walk); };
  walk(geometry.coordinates);
  return L.latLngBounds(pts).getCenter();
}

/* ---------------- rendering records ---------------- */
function lineStyle(def, props) {
  const closed = /closed/i.test(props.access_status || '') || def.id === 'closures';
  return {
    color: closed ? '#e8710a' : def.color,
    weight: def.id === 'shared' ? 5 : 3.5,
    opacity: 0.92,
    dashArray: def.id === 'snow' ? '2 8' : closed ? '10 7' : null,
    lineCap: 'round', lineJoin: 'round',
  };
}
function pointIcon(def, props) {
  if (def.id === 'towns')
    return L.divIcon({ className: '', html: '<div class="town-dot" style="width:13px;height:13px"></div>',
      iconSize: [13, 13], iconAnchor: [6, 6] });
  if (def.id === 'closures')
    return L.divIcon({ className: '', html: '<div class="closure-x" style="width:24px;height:24px;font-size:14px">✕</div>',
      iconSize: [24, 24], iconAnchor: [12, 12] });
  if (def.id === 'photos')
    return L.divIcon({ className: '', html: '<div class="photo-pin" title="Trail View photo">📷</div>',
      iconSize: [34, 34], iconAnchor: [17, 30] });
  const letter = def.id === 'junctions' ? 'J' : '•';
  return L.divIcon({ className: '',
    html: `<div class="pin" style="width:28px;height:28px;background:${def.color};font-size:13px"><span>${letter}</span></div>`,
    iconSize: [28, 28], iconAnchor: [14, 26], popupAnchor: [0, -24] });
}

function addFeature(def, feature, index) {
  const props = feature.properties || {};
  const id = props.id || `${def.id}-${index}`;
  const record = {
    id, layerId: def.id, def, props, geometry: feature.geometry,
    name: props.name || props.route_id || 'Unnamed record',
    center: featureCenter(feature.geometry),
    lengthMi: /LineString/.test(feature.geometry.type) ? lineLengthMi(feature.geometry) : null,
    searchText: [props.name, props.route_id, props.id, props.description, props.destinations,
      Array.isArray(props.route_refs) ? props.route_refs.join(' ') : props.route_refs,
      Array.isArray(props.aliases) ? props.aliases.join(' ') : props.aliases,
      def.label, def.kindLabel].filter(Boolean).join(' ').toLowerCase(),
  };
  record.searchSquash = record.searchText.replace(/[^a-z0-9]/g, '');

  let layer;
  if (feature.geometry.type === 'Point') {
    layer = L.marker(record.center, { icon: pointIcon(def, props), title: record.name });
    if (def.id === 'towns')
      layer.bindTooltip(record.name, { permanent: true, direction: 'top',
        offset: [0, -8], className: 'town-label' });
    if (def.id === 'junctions')
      layer.bindTooltip(props.route_id || record.name, { permanent: true,
        direction: 'top', offset: [0, -24], className: 'junction-label' });
  } else {
    layer = L.geoJSON(feature, { style: () => lineStyle(def, props) });
    lineLayers.push({ layer, def, props });
  }
  if (def.id === 'photos') {
    layer.on('click', () => openTrailView(id));
  } else {
    layer.bindPopup(`<strong>${esc(record.name)}</strong><br>${esc(def.kindLabel)}` +
      (props.access_classification ? `<br><small>${esc(titleCase(props.access_classification))}</small>` : '') +
      `<br><button class="popup-btn" data-details="${esc(id)}">View details</button>`);
    layer.on('click', () => selectRecord(id, { fly: false, openPanel: true }));
  }
  layer.addTo(groups[def.id]);
  record.layer = layer;
  records.push(record);
  recordById.set(id, record);
}
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-details]');
  if (btn) selectRecord(btn.dataset.details, { fly: false, openPanel: true });
});

/* ---------------- details panel ---------------- */
function accessBadge(props, def) {
  const cls = (props.access_classification || '').toLowerCase();
  const status = (props.access_status || '').toLowerCase();
  if (/closed/.test(status)) return '<span class="badge bad">Closed — see record</span>';
  if (def.id === 'snow' || cls.includes('snowmobile-reference'))
    return '<span class="badge warn">Snowmobile reference — ATV access NOT verified</span>';
  if (def.id === 'atv' && /verified/.test(cls + status))
    return '<span class="badge good">ATV access documented</span>';
  if (def.id === 'shared') return '<span class="badge good">Verified shared use</span>';
  if (/unknown|unverified/.test(cls + status))
    return '<span class="badge warn">Access unverified</span>';
  return '';
}
function metaRow(label, value) {
  return value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '';
}
function renderDetails(record) {
  const p = record.props, def = record.def;
  const dests = Array.isArray(p.destinations) ? p.destinations.join(' · ') : p.destinations;
  const refs = Array.isArray(p.route_refs) ? p.route_refs.join(' · ') : p.route_refs;
  const streetView = 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' +
    `${record.center.lat},${record.center.lng}`;
  const directions = 'https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=' +
    (userLatLng ? `${userLatLng.lat}%2C${userLatLng.lng}%3B` : '') +
    `${record.center.lat}%2C${record.center.lng}`;
  $('details-body').innerHTML = `
    <span class="detail-kind ${def.id}">${esc(def.kindLabel)}</span>
    <h3>${esc(record.name)}</h3>
    ${accessBadge(p, def)}
    ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ''}
    <dl class="meta">
      ${metaRow('Route / ID', p.route_id || p.id)}
      ${metaRow('Trail refs', refs)}
      ${metaRow('Destinations', dests)}
      ${record.lengthMi != null ? metaRow('Mapped length', fmtMi(record.lengthMi) + ' — from drawn geometry') : ''}
      ${metaRow('Access', p.access_classification ? titleCase(p.access_classification) : '')}
      ${metaRow('Access status', p.access_status ? titleCase(p.access_status) : '')}
      ${metaRow('Seasonal', p.seasonal_restrictions)}
      ${metaRow('Closures', p.closure_info)}
      ${metaRow('Source', p.source)}
      ${metaRow('Last verified', p.verified_date || (def.id === 'towns' ? '' : 'Not yet verified'))}
      ${metaRow('Coordinates', `${record.center.lat.toFixed(5)}, ${record.center.lng.toFixed(5)}`)}
      ${metaRow('Notes', p.notes)}
    </dl>
    <div class="detail-actions">
      <button class="primary" id="trail-directions" type="button">➤ Directions</button>
      ${p.photo_url ? '<button id="open-trail-view" type="button">📷 Trail View</button>' : ''}
      <a href="${streetView}" target="_blank" rel="noopener">Open Street View (Google)</a>
      <a href="${directions}" target="_blank" rel="noopener">Road directions</a>
      <button id="copy-coords" type="button">Copy coordinates</button>
      <button id="copy-link" type="button">Copy link</button>
    </div>
    <p class="fine-print">Road directions are for getting to this point by road — they are not trail routing and do not confirm trail access.
      Street View opens Google Maps at these coordinates (road crossings and nearby roads; most trails have no Google coverage).</p>`;
  $('details').hidden = false;
  $('trail-directions')?.addEventListener('click', () => window.openDirections?.(record));
  $('open-trail-view')?.addEventListener('click', () => openTrailView(record.id));
  $('copy-coords').addEventListener('click', () =>
    copyText(`${record.center.lat.toFixed(5)}, ${record.center.lng.toFixed(5)}`, 'Coordinates copied.'));
  $('copy-link').addEventListener('click', () =>
    copyText(`${location.origin}${location.pathname}#${encodeURIComponent(record.id)}`, 'Link copied.'));
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); }
  catch { toast(text); }
}

function selectRecord(id, { fly = true, openPanel = true } = {}) {
  const record = recordById.get(id);
  if (!record) return;
  selectedId = id;
  /* Google Maps-style selected-route highlight: white casing + slate-teal line. */
  if (selectionLayer) { map.removeLayer(selectionLayer); selectionLayer = null; }
  if (record.geometry.type !== 'Point') {
    selectionLayer = L.layerGroup([
      L.geoJSON(record.geometry, { style: { color: '#fff', weight: 9, opacity: .95 } }),
      L.geoJSON(record.geometry, { style: { color: '#497A8B', weight: 5, opacity: 1 } }),
    ]).addTo(map);
  } else {
    selectionLayer = L.circleMarker(record.center, { radius: 13, color: '#497A8B',
      weight: 3, fillColor: '#7FB3C2', fillOpacity: .35 }).addTo(map);
  }
  /* Make sure its layer is visible. */
  const toggle = $(`layer-${record.layerId}`);
  if (toggle && !toggle.checked) { toggle.checked = true; map.addLayer(groups[record.layerId]); }
  renderDetails(record);
  renderBrowse();
  if (openPanel) showPanel();
  if (fly) {
    if (record.geometry.type === 'Point')
      map.flyTo(record.center, Math.max(map.getZoom(), record.layerId === 'towns' ? 12 : 14),
        { duration: 0.9 });
    else
      map.flyToBounds(record.layer.getBounds().pad(0.15), { duration: 0.9 });
  }
  history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  if (window.innerWidth <= 760) $('panel').classList.add('expanded');
  $('details').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('details-close').addEventListener('click', () => {
  $('details').hidden = true; selectedId = null; renderBrowse();
  if (selectionLayer) { map.removeLayer(selectionLayer); selectionLayer = null; }
  history.replaceState(null, '', location.pathname);
});

/* ---------------- layer list + browse ---------------- */
function renderLayerList(counts, failed) {
  $('layer-list').innerHTML = LAYERS.map(def => {
    const n = counts[def.id];
    const countHtml = failed.has(def.id)
      ? '<span class="layer-count empty">failed to load</span>'
      : `<span class="layer-count${n === 0 ? ' empty' : ''}">${n} record${n === 1 ? '' : 's'}</span>`;
    return `<label class="layer-row">
      <input type="checkbox" id="layer-${def.id}" checked>
      <span class="swatch ${def.id}"></span>
      <span class="grow">${esc(def.label)}<span class="layer-sub">${esc(def.sub)}</span></span>
      ${countHtml}</label>`;
  }).join('');
  for (const def of LAYERS)
    $(`layer-${def.id}`).addEventListener('change', e =>
      e.target.checked ? map.addLayer(groups[def.id]) : map.removeLayer(groups[def.id]));
}
const browseGroup = r => r.layerId === 'towns' ? 'towns'
  : r.layerId === 'junctions' ? 'junctions'
  : r.layerId === 'closures' ? 'closures'
  : r.layerId === 'photos' ? 'photos' : 'trails';
function renderBrowse() {
  const items = records
    .filter(r => browseFilter === 'all' || browseGroup(r) === browseFilter)
    .sort((a, b) => a.def.label.localeCompare(b.def.label) || a.name.localeCompare(b.name));
  const shown = items.slice(0, 100);
  $('record-list').innerHTML = items.length ? shown.map(r => `
    <button class="record-item${r.id === selectedId ? ' selected' : ''}" data-record="${esc(r.id)}">
      <span class="dot" style="background:${r.def.color};margin-top:3px"></span>
      <span><span class="r-name">${esc(r.name)}</span>
      <span class="r-sub" style="display:block">${esc(r.def.kindLabel)}${
        r.lengthMi != null ? ` · ${esc(fmtMi(r.lengthMi))}` : ''}${
        r.props.access_classification ? ` · ${esc(titleCase(r.props.access_classification))}` : ''}</span></span>
    </button>`).join('') + (items.length > shown.length
      ? `<p class="muted">Showing ${shown.length} of ${items.length.toLocaleString()} records — search by trail, club, junction, or town to narrow it down.</p>` : '')
    : `<p class="muted">No documented records in this group yet. That means nothing verified has been
       loaded — not that nothing exists. See the data guide in the project README to add records.</p>`;
  for (const btn of $('record-list').querySelectorAll('[data-record]'))
    btn.addEventListener('click', () => selectRecord(btn.dataset.record));
}
$('browse-chips').addEventListener('click', e => {
  const chip = e.target.closest('[data-filter]');
  if (!chip) return;
  browseFilter = chip.dataset.filter;
  for (const c of $('browse-chips').children) c.classList.toggle('selected', c === chip);
  renderBrowse();
});

/* ---------------- search ---------------- */
const searchInput = $('search'), suggestions = $('suggestions');
let suggestionItems = [], activeSuggestion = -1;
function searchRecords(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const squash = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const qSquash = squash(q);
  const score = r => {
    const name = r.name.toLowerCase();
    if (name === q || (r.props.id || '').toLowerCase() === q ||
        squash(r.props.id) === qSquash || squash(r.props.route_id) === qSquash) return 0;
    if (name.startsWith(q)) return 1;
    if (name.includes(q)) return 2;
    return r.searchText.includes(q) || (qSquash && r.searchSquash.includes(qSquash)) ? 3 : 99;
  };
  return records.map(r => [score(r), r]).filter(([s]) => s < 99)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name))
    .slice(0, 8).map(([, r]) => r);
}
function renderSuggestions() {
  const q = searchInput.value;
  $('clear-search').hidden = !q;
  suggestionItems = searchRecords(q);
  activeSuggestion = suggestionItems.length ? 0 : -1;
  if (!q.trim()) { suggestions.hidden = true; searchInput.setAttribute('aria-expanded', 'false'); return; }
  suggestions.innerHTML = suggestionItems.length ? suggestionItems.map((r, i) => `
    <li role="option" data-index="${i}" class="${i === activeSuggestion ? 'active' : ''}">
      <span class="dot" style="background:${r.def.color}"></span>
      <span><span class="s-name">${esc(r.name)}</span><br>
      <span class="s-sub">${esc(r.def.kindLabel)}${r.props.destinations
        ? ' · ' + esc(Array.isArray(r.props.destinations) ? r.props.destinations.join(', ') : r.props.destinations) : ''}</span></span>
    </li>`).join('')
    : `<li class="s-empty">No documented record matches “${esc(q.trim())}”.
       Try a town, a junction ID like AK-39, or a trail number once trails are loaded.</li>`;
  suggestions.hidden = false;
  searchInput.setAttribute('aria-expanded', 'true');
}
searchInput.addEventListener('input', renderSuggestions);
searchInput.addEventListener('focus', renderSuggestions);
searchInput.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!suggestionItems.length) return;
    activeSuggestion = (activeSuggestion + (e.key === 'ArrowDown' ? 1 : -1) +
      suggestionItems.length) % suggestionItems.length;
    [...suggestions.children].forEach((li, i) =>
      li.classList.toggle('active', i === activeSuggestion));
  } else if (e.key === 'Enter') {
    const r = suggestionItems[activeSuggestion] || suggestionItems[0];
    if (r) { suggestions.hidden = true; selectRecord(r.id); searchInput.blur(); }
  } else if (e.key === 'Escape') {
    suggestions.hidden = true; searchInput.blur();
  }
});
suggestions.addEventListener('mousedown', e => {
  const li = e.target.closest('[data-index]');
  if (!li) return;
  e.preventDefault();
  const r = suggestionItems[Number(li.dataset.index)];
  if (r) { suggestions.hidden = true; selectRecord(r.id); }
});
document.addEventListener('click', e => {
  if (!e.target.closest('.search-box')) suggestions.hidden = true;
});
$('clear-search').addEventListener('click', () => {
  searchInput.value = ''; renderSuggestions(); searchInput.focus();
});

/* ---------------- panel show/hide ---------------- */
const panel = $('panel');
if (window.innerWidth <= 900) panel.classList.add('hidden-panel');
function showPanel() {
  panel.classList.remove('hidden-panel');
  $('panel-toggle').setAttribute('aria-expanded', 'true');
}
$('panel-toggle').addEventListener('click', () => {
  const hidden = panel.classList.toggle('hidden-panel');
  $('panel-toggle').setAttribute('aria-expanded', String(!hidden));
  setTimeout(() => map.invalidateSize(), 280);
});
$('sheet-handle').addEventListener('click', () => {
  if (panel.classList.contains('hidden-panel')) showPanel();
  else panel.classList.toggle('expanded');
  setTimeout(() => map.invalidateSize(), 280);
});

/* ---------------- locate / reset / measure ---------------- */
let locationLayer = null;
$('locate').addEventListener('click', () => {
  if (!navigator.geolocation) { toast('Geolocation is not available in this browser.'); return; }
  toast('Finding your location…', 2500);
  navigator.geolocation.getCurrentPosition(pos => {
    userLatLng = L.latLng(pos.coords.latitude, pos.coords.longitude);
    if (locationLayer) map.removeLayer(locationLayer);
    locationLayer = L.layerGroup([
      L.circle(userLatLng, { radius: pos.coords.accuracy, color: '#1a73e8', weight: 1, fillOpacity: 0.12 }),
      L.circleMarker(userLatLng, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }),
    ]).addTo(map);
    map.flyTo(userLatLng, Math.max(map.getZoom(), 13));
    if (selectedId) renderDetails(recordById.get(selectedId)); // refresh directions origin
  }, err => toast(`Could not get your location: ${err.message}`),
  { enableHighAccuracy: true, timeout: 12000 });
});
$('reset-view').addEventListener('click', () => map.flyToBounds(PLANNING_BOUNDS));

let measuring = false, measurePoints = [], measureLayer = L.layerGroup().addTo(map);
function renderMeasure() {
  measureLayer.clearLayers();
  measurePoints.forEach(p => L.circleMarker(p,
    { radius: 5, color: '#fff', weight: 2, fillColor: '#202124', fillOpacity: 1 }).addTo(measureLayer));
  if (measurePoints.length > 1)
    L.polyline(measurePoints, { color: '#202124', weight: 3, dashArray: '6 6' }).addTo(measureLayer);
  let total = 0;
  for (let i = 1; i < measurePoints.length; i++)
    total += haversineMi(measurePoints[i - 1], measurePoints[i]);
  $('measure-text').textContent = measurePoints.length < 2
    ? 'Tap the map to add measure points.'
    : `Distance: ${fmtMi(total)} · ${measurePoints.length} points`;
}
function setMeasuring(on) {
  measuring = on;
  $('measure').setAttribute('aria-pressed', String(on));
  $('measure-bar').hidden = !on;
  if (on) renderMeasure();
}
$('measure').addEventListener('click', () => setMeasuring(!measuring));
$('measure-done').addEventListener('click', () => setMeasuring(false));
$('measure-clear').addEventListener('click', () => { measurePoints = []; renderMeasure(); });
$('measure-undo').addEventListener('click', () => { measurePoints.pop(); renderMeasure(); });
map.on('click', e => { if (measuring) { measurePoints.push(e.latlng); renderMeasure(); } });

/* ---------------- data loading ---------------- */
async function loadLayer(def) {
  let total = 0;
  for (const file of def.files || [def.file]) {
    const res = await fetch(file, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${file} returned HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features))
      throw new Error(`${file} is not a valid GeoJSON FeatureCollection`);
    data.features.forEach((f, i) => {
      if (f && f.geometry) addFeature(def, f, total + i);
    });
    total += data.features.length;
  }
  return total;
}
async function loadData() {
  const status = $('data-status');
  status.textContent = 'Loading data…'; status.className = 'status-pill loading';
  const results = await Promise.allSettled(LAYERS.map(loadLayer));
  const counts = {}, failed = new Set(), errors = [];
  results.forEach((r, i) => {
    const def = LAYERS[i];
    if (r.status === 'fulfilled') counts[def.id] = r.value;
    else { counts[def.id] = 0; failed.add(def.id); errors.push(`${def.label}: ${r.reason.message}`); }
  });
  renderLayerList(counts, failed);
  renderBrowse();
  renderNetworkStats();
  addRouteShields();
  syncCategoryChips();
  const total = records.length;
  if (errors.length) {
    status.textContent = 'Some data failed to load'; status.className = 'status-pill error';
    const box = $('data-errors');
    box.hidden = false;
    box.innerHTML = `<strong>Data problem — treat the map as incomplete.</strong><br>
      ${errors.map(esc).join('<br>')}
      <br>Missing data is <em>not</em> evidence that no trails exist there.
      <br><button id="retry-data" type="button">Retry loading</button>`;
    $('retry-data').addEventListener('click', () => location.reload());
  } else {
    status.textContent = `${total} documented records`; status.className = 'status-pill ready';
    $('data-errors').hidden = true;
  }
  /* Deep link: #AK-39 etc. */
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash && recordById.has(hash)) selectRecord(hash);
}
window.addEventListener('hashchange', () => {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash && recordById.has(hash) && hash !== selectedId) selectRecord(hash);
});
if (!window.L) {
  $('data-status').textContent = 'Map library failed to load';
  toast('The map library could not load. Check your connection and reload.', 8000);
} else {
  loadData().catch(err => {
    $('data-status').textContent = 'Data failed to load';
    $('data-status').className = 'status-pill error';
    toast(`Data failed to load: ${err.message}`, 8000);
  });
}

/* ---------------- V2: network stats, category chips, route shields ---------------- */
function layerMiles(layerId) {
  return records.filter(r => r.layerId === layerId)
    .reduce((sum, r) => sum + (r.lengthMi || 0), 0);
}
function renderNetworkStats() {
  const el = $('network-stats');
  if (!el) return;
  const fmt = n => Math.round(n).toLocaleString();
  el.innerHTML =
    `<strong>${fmt(layerMiles('atv'))} mi</strong> ATV · ` +
    `<strong>${fmt(layerMiles('snow'))} mi</strong> snowmobile · ` +
    `<strong>${fmt(layerMiles('shared'))} mi</strong> shared<br>` +
    `<span>${records.length.toLocaleString()} documented records statewide</span>`;
  for (const def of LAYERS) {
    const row = $(`layer-${def.id}`)?.closest('.layer-row');
    const badge = row?.querySelector('.layer-count');
    const mi = layerMiles(def.id);
    if (badge && mi > 0) badge.textContent = `${fmt(mi)} mi`;
  }
}
function syncCategoryChips() {
  for (const chip of document.querySelectorAll('[data-chip-layer]')) {
    const toggle = $(`layer-${chip.dataset.chipLayer}`);
    chip.classList.toggle('selected', !toggle || toggle.checked);
  }
}
document.querySelector('.category-chips')?.addEventListener('click', e => {
  const chip = e.target.closest('[data-chip-layer]');
  if (!chip) return;
  const toggle = $(`layer-${chip.dataset.chipLayer}`);
  if (toggle) { toggle.checked = !toggle.checked; toggle.dispatchEvent(new Event('change')); }
  syncCategoryChips();
});
document.addEventListener('change', e => {
  if (e.target.id?.startsWith('layer-')) syncCategoryChips();
});
/* ITS route shields, one per route per ~0.22° grid cell, like map route markers. */
function addRouteShields() {
  const seen = new Set();
  for (const r of records) {
    if (r.layerId !== 'snow' || !r.props.route_id) continue;
    const key = `${r.props.route_id}|${Math.round(r.center.lat / 0.22)}|${Math.round(r.center.lng / 0.22)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    L.marker(r.center, { interactive: false, keyboard: false,
      icon: L.divIcon({ className: '', html: `<div class="route-shield">${esc(r.props.route_id.replace('ITS ', ''))}</div>`,
        iconSize: [30, 20], iconAnchor: [15, 10] }) }).addTo(groups.snow);
  }
}

/* ---------------- Trail View (street-view-style photo viewer) ----------------
   Hosted photos are the site owner's own field photos. Google Street View is
   only linked out to from the details panel — never copied or embedded. */
let trailViewList = [], trailViewIdx = 0;
function openTrailView(id) {
  trailViewList = records.filter(r => r.layerId === 'photos' && r.props.photo_url)
    .sort((a, b) => a.name.localeCompare(b.name));
  trailViewIdx = Math.max(0, trailViewList.findIndex(r => r.id === id));
  if (!trailViewList.length) return;
  renderTrailView();
  $('trail-view').hidden = false;
  document.body.classList.add('trail-view-open');
  $('trail-view-close').focus();
}
function renderTrailView() {
  const r = trailViewList[trailViewIdx];
  if (!r) return;
  const img = $('trail-view-img');
  img.src = r.props.photo_url;
  img.alt = r.name;
  $('trail-view-title').textContent = r.name;
  $('trail-view-sub').textContent =
    `${r.center.lat.toFixed(5)}, ${r.center.lng.toFixed(5)}` +
    (r.props.photo_date ? ` · ${r.props.photo_date}` : '') +
    ` · photo ${trailViewIdx + 1} of ${trailViewList.length} · owner's field photo`;
  const multi = trailViewList.length > 1;
  $('trail-view-prev').hidden = !multi;
  $('trail-view-next').hidden = !multi;
}
function stepTrailView(d) {
  if (!trailViewList.length) return;
  trailViewIdx = (trailViewIdx + d + trailViewList.length) % trailViewList.length;
  renderTrailView();
}
function closeTrailView() {
  $('trail-view').hidden = true;
  document.body.classList.remove('trail-view-open');
  $('trail-view-img').removeAttribute('src');
}
$('trail-view-close').addEventListener('click', closeTrailView);
$('trail-view-prev').addEventListener('click', () => stepTrailView(-1));
$('trail-view-next').addEventListener('click', () => stepTrailView(1));
document.addEventListener('keydown', e => {
  if ($('trail-view').hidden) return;
  if (e.key === 'Escape') closeTrailView();
  if (e.key === 'ArrowLeft') stepTrailView(-1);
  if (e.key === 'ArrowRight') stepTrailView(1);
});

/* Shared surface for nav.js (directions + turn-by-turn navigation). */
window.ATV = { map, records, recordById, searchRecords, selectRecord, openTrailView, toast, esc,
  haversineMi, get userLatLng() { return userLatLng; },
  setUserLatLng(ll) { userLatLng = ll; } };
