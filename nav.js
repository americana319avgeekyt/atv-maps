/* ATV Maps directions + turn-by-turn navigation.
   Routes are computed over the documented trail network only:
   ATV mode = ATV + verified-shared segments; Snowmobile mode =
   snowmobile-reference + verified-shared segments. No connected
   documented route = the app says so instead of inventing one.
   Times are estimates: trail speed depends on conditions, stops,
   and the rider. The planner shows a range, and live navigation
   re-estimates arrival from actual GPS speed when available. */
'use strict';
(() => {
const { map, records, searchRecords, toast, esc, haversineMi } = window.ATV;
const $ = id => document.getElementById(id);

/* ---------------- routing graph ---------------- */
const graphCache = {};
/* Statewide network is ~5,000 segments, so the routing graph is built only
   for a padded box around origin+destination (retried wider, then statewide,
   if no connected route is found in the smaller box). */
function lineParts(geometry) {
  if (geometry.type === 'LineString') return [geometry.coordinates];
  if (geometry.type === 'MultiLineString') return geometry.coordinates;
  return [];
}
function buildGraph(mode, bounds) {
  const cacheKey = mode + '|' + (bounds
    ? [bounds.minLat, bounds.minLng, bounds.maxLat, bounds.maxLng]
        .map(v => v.toFixed(2)).join(',') : 'statewide');
  if (graphCache[cacheKey]) return graphCache[cacheKey];
  const layers = mode === 'atv' ? ['atv', 'shared'] : ['snow', 'shared'];
  /* Club segments cross each other mid-line, so endpoints alone don't
     connect. Node the network: split lines where they intersect, and
     snap endpoints onto lines passing within ~0.12 mi. */
  const lines = [];
  for (const r of records) {
    if (!layers.includes(r.layerId)) continue;
    if (bounds && (r.center.lat < bounds.minLat || r.center.lat > bounds.maxLat ||
                   r.center.lng < bounds.minLng || r.center.lng > bounds.maxLng)) continue;
    for (const part of lineParts(r.geometry)) {
      if (part.length < 2) continue;
      lines.push({ pts: part.map(([lng, lat]) => ({ lat, lng })),
                   name: r.props.route_id || r.name, record: r });
    }
  }
  const subs = [];
  lines.forEach((line, li) => {
    for (let i = 0; i < line.pts.length - 1; i++)
      subs.push({ li, i, a: line.pts[i], b: line.pts[i + 1], splits: [] });
  });
  const CELL = 0.01, grid = new Map();
  const cellKey = (cx, cy) => cx + ',' + cy;
  subs.forEach((s, si) => {
    const x1 = Math.floor(Math.min(s.a.lng, s.b.lng) / CELL), x2 = Math.floor(Math.max(s.a.lng, s.b.lng) / CELL);
    const y1 = Math.floor(Math.min(s.a.lat, s.b.lat) / CELL), y2 = Math.floor(Math.max(s.a.lat, s.b.lat) / CELL);
    for (let cx = x1; cx <= x2; cx++) for (let cy = y1; cy <= y2; cy++) {
      const k = cellKey(cx, cy);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(si);
    }
  });
  const seenPair = new Set();
  const intersect = (s, t) => {
    const d = (s.b.lng - s.a.lng) * (t.b.lat - t.a.lat) - (s.b.lat - s.a.lat) * (t.b.lng - t.a.lng);
    if (Math.abs(d) < 1e-12) return;
    let u = ((t.a.lng - s.a.lng) * (t.b.lat - t.a.lat) - (t.a.lat - s.a.lat) * (t.b.lng - t.a.lng)) / d;
    let v = ((t.a.lng - s.a.lng) * (s.b.lat - s.a.lat) - (t.a.lat - s.a.lat) * (s.b.lng - s.a.lng)) / d;
    if (u < -0.001 || u > 1.001 || v < -0.001 || v > 1.001) return;
    u = Math.min(1, Math.max(0, u)); v = Math.min(1, Math.max(0, v));
    const p = { lat: s.a.lat + u * (s.b.lat - s.a.lat), lng: s.a.lng + u * (s.b.lng - s.a.lng) };
    s.splits.push({ t: u, p }); t.splits.push({ t: v, p });
  };
  for (const ids of grid.values())
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j];
      if (subs[a].li === subs[b].li) continue;
      const k = a < b ? a + '-' + b : b + '-' + a;
      if (seenPair.has(k)) continue;
      seenPair.add(k); intersect(subs[a], subs[b]);
    }
  for (const line of lines) for (const p of [line.pts[0], line.pts[line.pts.length - 1]]) {
    const cx = Math.floor(p.lng / CELL), cy = Math.floor(p.lat / CELL);
    let best = null;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const si of grid.get(cellKey(cx + dx, cy + dy)) || []) {
        const s = subs[si], vx = s.b.lng - s.a.lng, vy = s.b.lat - s.a.lat;
        const L = vx * vx + vy * vy;
        const u = L ? Math.max(0, Math.min(1, ((p.lng - s.a.lng) * vx + (p.lat - s.a.lat) * vy) / L)) : 0;
        const q = { lat: s.a.lat + u * vy, lng: s.a.lng + u * vx };
        const d = haversineMi(p, q);
        if (d < 0.12 && (!best || d < best.d)) best = { d, s, u, q };
      }
    if (best) best.s.splits.push({ t: best.u, p: best.q });
  }
  const nodes = new Map();
  const nodeFor = p => {
    const k = p.lat.toFixed(3) + ',' + p.lng.toFixed(3);
    if (!nodes.has(k)) nodes.set(k, { key: k, lat: p.lat, lng: p.lng, edges: [] });
    return nodes.get(k);
  };
  const byLine = new Map();
  for (const s of subs) {
    if (!byLine.has(s.li)) byLine.set(s.li, []);
    byLine.get(s.li).push(s);
  }
  lines.forEach((line, li) => {
    const pts = [line.pts[0]];
    for (const s of byLine.get(li).sort((x, y) => x.i - y.i)) {
      for (const sp of s.splits.sort((x, y) => x.t - y.t))
        if (haversineMi(pts[pts.length - 1], sp.p) > 0.01) pts.push(sp.p);
      if (haversineMi(pts[pts.length - 1], s.b) > 0.01) pts.push(s.b);
    }
    for (let i = 1; i < pts.length; i++) {
      const a = nodeFor(pts[i - 1]), b = nodeFor(pts[i]);
      if (a === b) continue;
      const mi = haversineMi(pts[i - 1], pts[i]);
      a.edges.push({ to: b.key, mi, pts: [pts[i - 1], pts[i]], name: line.name, record: line.record });
      b.edges.push({ to: a.key, mi, pts: [pts[i], pts[i - 1]], name: line.name, record: line.record });
    }
  });
  return (graphCache[cacheKey] = { nodes });
}
function nearestNode(graph, latlng, maxMi = 3) {
  let best = null, bestMi = Infinity;
  for (const n of graph.nodes.values()) {
    const d = haversineMi(latlng, n);
    if (d < bestMi) { bestMi = d; best = n; }
  }
  return bestMi <= maxMi ? { node: best, mi: bestMi } : null;
}
function findRoute(mode, from, to) {
  /* Try a padded box around the trip first (fast statewide), then wider,
     then the whole state. A route found in a small box could in theory miss
     a shorter detour outside it; the padding (60% of span, min ~0.35°) makes
     that unlikely, and disconnected results always retry wider. */
  const spanLat = Math.abs(to.lat - from.lat), spanLng = Math.abs(to.lng - from.lng);
  const attempts = [1, 2.5, null];
  let last = null;
  for (const mult of attempts) {
    let bounds = null;
    if (mult) {
      const padLat = Math.max(0.35, spanLat * 0.6) * mult;
      const padLng = Math.max(0.45, spanLng * 0.6) * mult;
      bounds = {
        minLat: Math.min(from.lat, to.lat) - padLat,
        maxLat: Math.max(from.lat, to.lat) + padLat,
        minLng: Math.min(from.lng, to.lng) - padLng,
        maxLng: Math.max(from.lng, to.lng) + padLng,
      };
    }
    last = findRouteInGraph(buildGraph(mode, bounds), from, to);
    if (!last.error) return last;
    if (last.error === 'off-network' && mult === null) return last;
  }
  return last;
}
function findRouteInGraph(graph, from, to) {
  const start = nearestNode(graph, from), goal = nearestNode(graph, to);
  if (!start || !goal) return { error: 'off-network', start, goal };
  const dist = new Map([[start.node.key, 0]]);
  const prev = new Map();
  const open = [[0, start.node.key]];
  const push = item => { open.push(item); let i = open.length - 1;
    while (i > 0) { const par = (i - 1) >> 1;
      if (open[par][0] <= open[i][0]) break;
      [open[par], open[i]] = [open[i], open[par]]; i = par; } };
  const pop = () => { const top = open[0], last = open.pop();
    if (open.length) { open[0] = last; let i = 0;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < open.length && open[l][0] < open[m][0]) m = l;
        if (r < open.length && open[r][0] < open[m][0]) m = r;
        if (m === i) break;
        [open[m], open[i]] = [open[i], open[m]]; i = m; } }
    return top; };
  while (open.length) {
    const [d, k] = pop();
    if (k === goal.node.key) break;
    if (d > (dist.get(k) ?? Infinity)) continue;
    for (const e of graph.nodes.get(k).edges) {
      const nd = d + e.mi;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd); prev.set(e.to, { from: k, edge: e });
        push([nd, e.to]);
      }
    }
  }
  if (!dist.has(goal.node.key)) return { error: 'disconnected', start, goal };
  const edges = [];
  for (let k = goal.node.key; k !== start.node.key;) {
    const p = prev.get(k); edges.unshift(p.edge); k = p.from;
  }
  const pts = [];
  const steps = [];
  let cum = 0;
  for (const e of edges) {
    for (const pt of e.pts) {
      if (!pts.length || haversineMi(pts[pts.length - 1], pt) > 0.001) pts.push(pt);
    }
    const last = steps[steps.length - 1];
    if (last && last.name === e.name) { last.mi += e.mi; last.endMi = cum + e.mi; }
    else steps.push({ name: e.name, mi: e.mi, startMi: cum, endMi: cum + e.mi });
    cum += e.mi;
  }
  return { pts, steps, mi: cum, startGapMi: start.mi, endGapMi: goal.mi };
}

/* ---------------- time estimates (honest ranges) ---------------- */
const SPEEDS = { atv: { slow: 10, typical: 15, fast: 20, label: 'ATV' },
                 snow: { slow: 18, typical: 25, fast: 35, label: 'Snowmobile' } };
function fmtMin(min) {
  if (min < 60) return `${Math.max(1, Math.round(min))} min`;
  return `${Math.floor(min / 60)} hr ${Math.round(min % 60)} min`;
}
function timeRange(mi, mode) {
  const s = SPEEDS[mode];
  return { typical: mi / s.typical * 60, low: mi / s.fast * 60, high: mi / s.slow * 60 };
}
function arrivalClock(minFromNow) {
  const t = new Date(Date.now() + minFromNow * 60000);
  return t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, '');
}

/* ---------------- planner card ---------------- */
let dest = null, origin = null;      // {name, latlng} ; origin null = my location
let mode = 'atv', route = null, routeLayer = null;

window.openDirections = record => {
  dest = { name: record.name, latlng: record.center };
  mode = record.layerId === 'snow' || record.layerId === 'junctions' ? 'snow' : 'atv';
  renderPlanner();
  $('directions-card').hidden = false;
  document.body.classList.add('directions-open');
};

function endpointRow(id, dotClass, value, placeholder) {
  return `<div class="dir-row"><span class="dir-dot ${dotClass}"></span>
    <input id="${id}" type="search" value="${esc(value)}" placeholder="${placeholder}"
      autocomplete="off" aria-label="${placeholder}">
    <ul id="${id}-list" class="suggestions dir-list" hidden></ul></div>`;
}
function renderPlanner() {
  const card = $('directions-card');
  card.innerHTML = `
    <div class="dir-head">
      <button id="dir-close" aria-label="Close directions">←</button>
      <div class="dir-modes" role="group" aria-label="Travel mode">
        <button data-mode="atv" class="${mode === 'atv' ? 'selected' : ''}">🏍 ATV</button>
        <button data-mode="snow" class="${mode === 'snow' ? 'selected' : ''}">❄ Snowmobile</button>
      </div>
    </div>
    ${endpointRow('dir-from', 'from', origin ? origin.name : 'My location', 'Choose starting point')}
    ${endpointRow('dir-to', 'to', dest ? dest.name : '', 'Choose destination')}
    <button id="dir-swap" aria-label="Swap start and destination">⇅</button>
    <div id="dir-result" class="dir-result"></div>`;
  $('dir-close').onclick = closePlanner;
  $('dir-swap').onclick = () => { [origin, dest] = [dest, origin]; renderPlanner(); compute(); };
  card.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
    mode = b.dataset.mode; renderPlanner(); compute();
  });
  wireEndpoint('dir-from', v => { origin = v; compute(); });
  wireEndpoint('dir-to', v => { dest = v; compute(); });
  compute();
}
function wireEndpoint(id, set) {
  const input = $(id), list = $(`${id}-list`);
  input.addEventListener('input', () => {
    const q = input.value.trim();
    if (!q) { list.hidden = true; return; }
    const hits = searchRecords(q).slice(0, 6);
    list.innerHTML = hits.map(r =>
      `<li data-id="${esc(r.id)}"><strong>${esc(r.name)}</strong>
       <span>${esc(r.kindLabel)}</span></li>`).join('');
    list.hidden = !hits.length;
    list.querySelectorAll('li').forEach(li => li.onclick = () => {
      const r = records.find(x => x.id === li.dataset.id);
      input.value = r.name; list.hidden = true;
      set({ name: r.name, latlng: r.center });
    });
  });
  input.addEventListener('blur', () => setTimeout(() => list.hidden = true, 200));
}
function closePlanner() {
  $('directions-card').hidden = true;
  document.body.classList.remove('directions-open');
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
  route = null;
}
function getOriginLatLng(cb) {
  if (origin) return cb(origin.latlng);
  if (window.ATV.userLatLng) return cb(window.ATV.userLatLng);
  if (!navigator.geolocation) return cb(null);
  navigator.geolocation.getCurrentPosition(
    p => { const ll = { lat: p.coords.latitude, lng: p.coords.longitude };
           window.ATV.setUserLatLng(ll); cb(ll); },
    () => cb(null), { timeout: 8000 });
}
function compute() {
  const box = $('dir-result');
  if (!dest) { box.innerHTML = '<p class="muted">Pick a destination to plan a trail route.</p>'; return; }
  box.innerHTML = '<p class="muted">Finding the documented trail route…</p>';
  getOriginLatLng(from => {
    if (!from) {
      box.innerHTML = `<p class="dir-warn">Location unavailable. Search for a starting
        town, junction, or trail above instead.</p>`;
      return;
    }
    route = findRoute(mode, from, dest.latlng);
    if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
    if (route.error) {
      box.innerHTML = `<p class="dir-warn">No connected documented ${SPEEDS[mode].label}
        route between these points in the loaded trail data
        ${route.error === 'off-network' ? '(one point is more than 3 mi from the network)' : ''}.
        Try the other mode, or a start/destination closer to a mapped trail.
        ATV Maps won't invent a connection that isn't documented.</p>`;
      return;
    }
    routeLayer = L.layerGroup([
      L.polyline(route.pts, { color: '#fff', weight: 10, opacity: .95 }),
      L.polyline(route.pts, { color: mode === 'atv' ? '#497A8B' : '#2B7FFF', weight: 6 }),
      L.circleMarker(route.pts[0], { radius: 7, color: '#fff', weight: 3, fillColor: '#497A8B', fillOpacity: 1 }),
      L.marker(route.pts[route.pts.length - 1], { icon: L.divIcon({ className: '',
        html: '<div class="dest-pin">⚑</div>', iconSize: [30, 30], iconAnchor: [15, 28] }) }),
    ]).addTo(map);
    map.fitBounds(L.latLngBounds(route.pts), { padding: [50, 50] });
    const t = timeRange(route.mi, mode);
    const hazards = records.filter(r => r.layerId === 'closures' && r.props.access_status === 'blocked' &&
      route.pts.some(pt => haversineMi(pt, r.center) < 0.1));
    const hazardHtml = hazards.length
      ? `<p class="dir-warn">⚠ Reported blocked on this route: ${hazards.map(h =>
          `<strong>${esc(h.name)}</strong> (${esc(h.props.verified_date || 'date unknown')})`).join(', ')}.
          Do not ride through until it's reported clear.</p>` : '';
    box.innerHTML = `
      <div class="dir-summary">
        <strong>${fmtMin(t.typical)}</strong>
        <span>(${fmtMin(t.low)}–${fmtMin(t.high)}) · ${route.mi.toFixed(1)} mi via trails</span>
      </div>
      ${hazardHtml}
      <p class="dir-note">Estimate only — actual time depends on trail conditions,
        stops, and speed. Live navigation re-estimates arrival from your real GPS speed.
        ${route.startGapMi > 0.1 ? `Start point is ${route.startGapMi.toFixed(1)} mi from the nearest mapped trail. ` : ''}
        ${route.endGapMi > 0.1 ? `Destination is ${route.endGapMi.toFixed(1)} mi from the nearest mapped trail.` : ''}</p>
      <ol class="dir-steps">${route.steps.slice(0, 12).map((s, i) =>
        `<li>${i === 0 ? 'Start on' : 'Continue on'} <strong>${esc(s.name)}</strong>
         <span>${s.mi.toFixed(1)} mi</span></li>`).join('')}
        ${route.steps.length > 12 ? `<li class="muted">…and ${route.steps.length - 12} more segments</li>` : ''}
        <li>Arrive at <strong>${esc(dest.name)}</strong></li></ol>
      <div class="dir-actions">
        <button id="dir-start" class="primary">➤ Start</button>
        <button id="dir-preview">Preview drive</button>
      </div>`;
    $('dir-start').onclick = () => startNav(false);
    $('dir-preview').onclick = () => startNav(true);
  });
}

/* ---------------- turn-by-turn navigation ---------------- */
let nav = null;
function routePointAt(mi) {
  const pts = route.pts;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = haversineMi(pts[i - 1], pts[i]);
    if (acc + seg >= mi) {
      const f = seg ? (mi - acc) / seg : 0;
      return { lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * f,
               lng: pts[i - 1].lng + (pts[i].lng - pts[i - 1].lng) * f,
               bearing: bearing(pts[i - 1], pts[i]) };
    }
    acc += seg;
  }
  const last = pts[pts.length - 1];
  return { ...last, bearing: bearing(pts[pts.length - 2], last) };
}
function bearing(a, b) {
  const y = Math.sin((b.lng - a.lng) * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180);
  const x = Math.cos(a.lat * Math.PI / 180) * Math.sin(b.lat * Math.PI / 180) -
    Math.sin(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) *
    Math.cos((b.lng - a.lng) * Math.PI / 180);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function nearestProgress(latlng) {
  let best = { mi: 0, off: Infinity }, acc = 0;
  const pts = route.pts;
  for (let i = 1; i < pts.length; i++) {
    const seg = haversineMi(pts[i - 1], pts[i]);
    for (const f of [0, .25, .5, .75, 1]) {
      const p = { lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * f,
                  lng: pts[i - 1].lng + (pts[i].lng - pts[i - 1].lng) * f };
      const off = haversineMi(latlng, p);
      if (off < best.off) best = { mi: acc + seg * f, off };
    }
    acc += seg;
  }
  return best;
}
function speak(text) {
  if (!nav?.voice || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}
function startNav(preview) {
  if (!route || route.error) return;
  closePlannerKeepRoute();
  document.body.classList.add('navigating');
  $('nav-ui').hidden = false;
  nav = { preview, progressMi: 0, voice: true, stepIdx: -1, speedMph: null,
          lastFix: null, watchId: null, timer: null,
          marker: L.marker(route.pts[0], { icon: navIcon(0), zIndexOffset: 1000 }).addTo(map) };
  map.setView(route.pts[0], 15);
  updateNav(0);
  speak(`Start on ${route.steps[0].name}. ${route.mi.toFixed(1)} miles to ${dest.name}.`);
  if (preview) {
    nav.timer = setInterval(() => {
      nav.progressMi = Math.min(route.mi, nav.progressMi + route.mi / 140);
      nav.speedMph = SPEEDS[mode].typical;
      const p = routePointAt(nav.progressMi);
      nav.marker.setLatLng(p); nav.marker.setIcon(navIcon(p.bearing));
      map.panTo(p, { animate: true });
      updateNav(nav.progressMi);
      if (nav.progressMi >= route.mi) arrive();
    }, 500);
  } else if (navigator.geolocation) {
    nav.watchId = navigator.geolocation.watchPosition(pos => {
      const ll = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      window.ATV.setUserLatLng(ll);
      const now = Date.now();
      if (nav.lastFix) {
        const dtHr = (now - nav.lastFix.t) / 3600000;
        if (dtHr > 0.0005) {
          const mph = haversineMi(nav.lastFix.ll, ll) / dtHr;
          if (mph < 80) nav.speedMph = nav.speedMph == null ? mph
            : nav.speedMph * 0.6 + mph * 0.4;   // smoothed real speed
        }
      }
      nav.lastFix = { ll, t: now };
      const prog = nearestProgress(ll);
      nav.marker.setLatLng(ll);
      nav.marker.setIcon(navIcon(pos.coords.heading ?? routePointAt(prog.mi).bearing));
      map.panTo(ll, { animate: true });
      updateNav(prog.mi, prog.off);
      if (route.mi - prog.mi < 0.05) arrive();
    }, () => toast('GPS unavailable — navigation paused. Check location permission.'),
    { enableHighAccuracy: true });
  }
}
function closePlannerKeepRoute() {
  $('directions-card').hidden = true;
  document.body.classList.remove('directions-open');
}
function navIcon(deg) {
  return L.divIcon({ className: '', iconSize: [44, 44], iconAnchor: [22, 22],
    html: `<div class="nav-puck" style="transform:rotate(${deg}deg)">➤</div>` });
}
function updateNav(progressMi, offMi = 0) {
  const remaining = Math.max(0, route.mi - progressMi);
  const stepIdx = route.steps.findIndex(s => progressMi < s.endMi);
  const step = route.steps[stepIdx === -1 ? route.steps.length - 1 : stepIdx];
  const next = route.steps[(stepIdx === -1 ? route.steps.length : stepIdx) + 1];
  if (offMi > 0.15) {
    $('nav-instruction').textContent = 'Off route';
    $('nav-sub').textContent = `${offMi.toFixed(1)} mi from the mapped trail`;
  } else if (next) {
    const toTurn = step.endMi - progressMi;
    $('nav-instruction').textContent =
      (progressMi < 0.05 && stepIdx === 0 ? 'Start on ' : 'Continue on ') + step.name;
    $('nav-sub').textContent = `then ${next.name} in ${toTurn.toFixed(1)} mi`;
    $('nav-arrow').textContent = '➤';
  } else {
    $('nav-instruction').textContent = 'Continue on ' + step.name;
    $('nav-sub').textContent = `${remaining.toFixed(1)} mi to ${dest.name}`;
  }
  if (stepIdx !== nav.stepIdx && stepIdx > 0) speak(`Continue on ${step.name}`);
  nav.stepIdx = stepIdx;
  /* Arrival from real speed when moving; assumed typical speed otherwise. */
  const mph = nav.speedMph && nav.speedMph > 2 ? nav.speedMph : SPEEDS[mode].typical;
  const min = remaining / mph * 60;
  $('nav-eta').textContent = arrivalClock(min);
  $('nav-min').textContent = Math.max(1, Math.round(min));
  $('nav-mi').textContent = remaining.toFixed(1);
}
function arrive() {
  $('nav-instruction').textContent = `Arrived at ${dest.name}`;
  $('nav-sub').textContent = '';
  $('nav-min').textContent = '0'; $('nav-mi').textContent = '0.0';
  speak(`You have arrived at ${dest.name}`);
  stopNavMotion();
}
function stopNavMotion() {
  if (nav?.timer) clearInterval(nav.timer);
  if (nav?.watchId != null) navigator.geolocation.clearWatch(nav.watchId);
  if (nav) { nav.timer = null; nav.watchId = null; }
}
function endNav() {
  stopNavMotion();
  if (nav?.marker) map.removeLayer(nav.marker);
  if (routeLayer) { map.removeLayer(routeLayer); routeLayer = null; }
  nav = null; route = null;
  $('nav-ui').hidden = true;
  document.body.classList.remove('navigating');
  speechSynthesis?.cancel();
}
$('nav-end').onclick = endNav;
$('nav-overview').onclick = () => route &&
  map.fitBounds(L.latLngBounds(route.pts), { padding: [60, 60] });
$('nav-voice').onclick = e => {
  if (!nav) return;
  nav.voice = !nav.voice;
  e.currentTarget.textContent = nav.voice ? '🔊' : '🔇';
  e.currentTarget.setAttribute('aria-pressed', String(nav.voice));
  if (!nav.voice) speechSynthesis?.cancel();
};
window.ATVRoute = { findRoute, buildGraph };  // exposed for routing tests
$('nav-report').onclick = () => {
  const text = `ATV Maps trail report: ${dest?.name || 'route'} — ` +
    `${$('nav-instruction').textContent} (${new Date().toLocaleString()})`;
  navigator.clipboard?.writeText(text);
  toast('Report copied — paste it to the club or trail manager. ATV Maps has no live closure feed yet.');
};
})();
