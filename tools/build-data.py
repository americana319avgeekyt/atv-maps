#!/usr/bin/env python3
"""Build ATV Maps GeoJSON from public statewide trail layers.

Sources (public ArcGIS FeatureServices hosted by Center for Community GIS):
  - atv_trails        Maine ATV club trail segments (Bureau of Parks & Lands
                      ATV program club data compilation)
  - snowmobile_trails Maine snowmobile club / ITS segments (BPL / Maine
                      Snowmobile Association club data compilation)
  - MTF_TrailsCompiled_master_2023_2009
                      Maine Trail Finder compiled trails with per-use flags
                      (used for verified shared ATV+snowmobile trails and
                      named motorized trails not in the club layers)

Everything is clipped to the whole-state Maine bbox, simplified to
~8 m, and stamped with source/access metadata. Nothing is invented: a
segment is only in the ATV layer if a source layer documents ATV use, and
snowmobile segments are never relabelled as ATV access.
"""
import json, math, urllib.parse, urllib.request, datetime, pathlib, re

ROOT = pathlib.Path(__file__).resolve().parent.parent
BBOX = (-71.10, 43.00, -66.90, 47.50)  # whole state of Maine: minLng, minLat, maxLng, maxLat
BASE = 'https://services6.arcgis.com/iTw6xOy3Bqmh62rs/arcgis/rest/services/'
TODAY = datetime.date.today().isoformat()

# ITS junction coordinates (WGS84) from the Northern Maine Snowmobile Trails
# 2026-2027 map (Association of Aroostook Chamber of Commerce Executives).
# AK-39 keeps the project-supplied photographed-sign coordinates.
JUNCTIONS_DMS = {
 'AK1':(45,52,18.51,-68,24,34.78),'AK2':(45,35,7.61,-68,21,33.42),
 'AK3':(46,16,14.98,-67,50,26.82),'AK4':(46,0,27.17,-67,58,39.36),
 'AK5':(46,14,25.08,-67,50,59.00),'AK6':(46,1,19.14,-68,17,24.72),
 'AK7':(46,37,29.57,-68,23,37.51),'AK8':(46,31,55.04,-68,11,23.09),
 'AK9':(46,31,58.58,-67,53,15.23),'AK10':(46,44,27.10,-68,8,59.57),
 'AK11':(46,32,3.15,-67,53,22.19),'AK12':(46,46,58.79,-68,9,27.71),
 'AK13':(46,39,26.32,-68,19,56.17),'AK14':(46,47,42.37,-68,9,3.96),
 'AK15':(46,45,36.21,-68,27,40.50),'AK16':(46,51,49.13,-68,13,41.79),
 'AK17':(46,41,45.42,-67,58,59.19),'AK18':(46,51,59.21,-68,13,58.12),
 'AK19':(46,44,8.08,-68,2,42.91),'AK20':(46,46,36.85,-67,50,25.75),
 'AK21':(46,51,56.11,-68,3,45.44),'AK22':(46,41,53.34,-67,58,20.13),
 'AK23':(46,53,57.22,-68,1,29.55),'AK24':(46,44,37.72,-67,52,2.29),
 'AK25':(46,52,43.71,-67,53,8.80),'AK26':(47,1,47.77,-68,10,8.72),
 'AK27':(46,58,8.39,-68,39,57.75),'AK29':(47,2,48.15,-68,8,48.73),
 'AK31':(47,1,26.53,-68,59,6.86),'AK33':(47,9,31.90,-67,57,23.13),
 'AK35':(47,13,53.77,-68,38,56.64),'AK37':(47,17,24.32,-68,18,59.77),
 'AK39':(47,19,48.63,-68,19,29.25),
 'PT11':(45,48,7.11,-68,42,45.25),'PT13':(45,51,39.94,-68,37,26.96),
 'PT14':(45,52,50.49,-68,36,13.78),'PT15':(45,53,49.59,-68,25,56.86),
 'PT16':(46,1,40.54,-68,39,56.78),'PT18':(46,8,30.38,-68,32,50.91),
 'PT21':(46,1,25.83,-68,28,3.79),'PT23':(46,21,48.85,-68,27,27.07),
}

def dms(d, m, s, sign=1):
    return sign * (abs(d) + m / 60 + s / 3600)

def fetch(service):
    feats, offset = [], 0
    while True:
        q = urllib.parse.urlencode({
            'where': '1=1',
            'geometry': ','.join(map(str, BBOX)),
            'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
            'spatialRel': 'esriSpatialRelIntersects',
            'outFields': '*', 'returnGeometry': 'true', 'outSR': 4326,
            'resultOffset': offset, 'resultRecordCount': 2000, 'f': 'geojson'})
        req = urllib.request.Request(f'{BASE}{service}/FeatureServer/0/query?{q}',
                                     headers={'User-Agent': 'ATV-Maps data build'})
        with urllib.request.urlopen(req, timeout=120) as r:
            data = json.load(r)
        batch = data.get('features', [])
        feats += batch
        if not data.get('properties', {}).get('exceededTransferLimit') or not batch:
            return feats
        offset += len(batch)

# --- geometry: clip to bbox + simplify (~8 m Douglas-Peucker) ---
def clip_segment(a, b):
    (x1, y1), (x2, y2) = a, b
    dx, dy = x2 - x1, y2 - y1
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x1 - BBOX[0]), (dx, BBOX[2] - x1),
                 (-dy, y1 - BBOX[1]), (dy, BBOX[3] - y1)):
        if p == 0:
            if q < 0: return None
        else:
            t = q / p
            if p < 0: t0 = max(t0, t)
            else: t1 = min(t1, t)
            if t0 > t1: return None
    return ([x1 + t0 * dx, y1 + t0 * dy], [x1 + t1 * dx, y1 + t1 * dy])

def clip_line(line):
    parts, cur = [], []
    for i in range(1, len(line)):
        seg = clip_segment(line[i - 1], line[i])
        if seg is None:
            if len(cur) > 1: parts.append(cur)
            cur = []
            continue
        if not cur or cur[-1] != seg[0]:
            if len(cur) > 1: parts.append(cur)
            cur = [seg[0], seg[1]]
        else:
            cur.append(seg[1])
    if len(cur) > 1: parts.append(cur)
    return parts

def simplify(line, tol_m=8):
    if len(line) < 3: return line
    kx = 111320 * math.cos(math.radians(46.5)); ky = 110540
    pts = [(x * kx, y * ky) for x, y in line]
    keep = [False] * len(line); keep[0] = keep[-1] = True
    stack = [(0, len(line) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1
        worst, wi = tol_m, -1
        for i in range(a + 1, b):
            d = abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / norm
            if d > worst: worst, wi = d, i
        if wi > 0:
            keep[wi] = True; stack += [(a, wi), (wi, b)]
    return [line[i] for i in range(len(line)) if keep[i]]

def clean_geometry(geom):
    if not geom: return None
    lines = ([geom['coordinates']] if geom['type'] == 'LineString'
             else geom['coordinates'] if geom['type'] == 'MultiLineString' else [])
    parts = []
    for line in lines:
        for part in clip_line([list(c[:2]) for c in line]):
            part = simplify(part)
            part = [[round(x, 6), round(y, 6)] for x, y in part]
            # drop consecutive duplicates after rounding
            part = [p for i, p in enumerate(part) if i == 0 or p != part[i - 1]]
            if len(part) > 1: parts.append(part)
    if not parts: return None
    if len(parts) == 1: return {'type': 'LineString', 'coordinates': parts[0]}
    return {'type': 'MultiLineString', 'coordinates': parts}

def miles(geom):
    if geom['type'] == 'Point': return 0.0
    lines = ([geom['coordinates']] if geom['type'] == 'LineString'
             else geom['coordinates'])
    total = 0.0
    for line in lines:
        for (x1, y1), (x2, y2) in zip(line, line[1:]):
            total += math.hypot((x2 - x1) * 69.17 * math.cos(math.radians(y1)),
                                (y2 - y1) * 69.0)
    return total

def clean(v):
    v = ('' if v is None else str(v)).strip()
    return v or None

def epoch_date(v):
    if isinstance(v, (int, float)) and v > 10**11:
        return datetime.datetime.fromtimestamp(v / 1000, datetime.timezone.utc).date().isoformat()
    return None

def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', (s or '').lower()).strip('-')[:60] or 'trail'

# Short per-record citations (full source description in README/DATA.md and
# each file's collection description) — repeated verbatim on ~5,000 records.
SRC_ATV = f'Maine statewide ATV club layer (BPL ATV program via Center for Community GIS), retrieved {TODAY}.'
SRC_SNOW = f'Maine statewide snowmobile/ITS club layer (BPL/MSA via Center for Community GIS), retrieved {TODAY}.'
SRC_MTF = f'Maine Trail Finder compiled trails (Center for Community GIS), retrieved {TODAY}.'

def club_feature(f, kind):
    p, geom = f['properties'], clean_geometry(f.get('geometry'))
    if not geom: return None
    club, name = clean(p.get('CLUB_NAME')), clean(p.get('NAME'))
    trail = clean(p.get('TRAIL_NAME'))
    comment = clean(p.get('COMMENT'))
    its = p.get('ITS') if kind == 'snow' else None
    if kind == 'snow' and its:
        display = f'ITS {int(its)}' + (f' — {name}' if name else '')
        route_id = f'ITS {int(its)}'
    elif trail and trail.lower() not in ('polyline', '0') and not trail.replace('.', '').isdigit():
        display = trail
        route_id = trail if re.search(r'[A-Za-z]', trail) and len(trail) <= 24 else None
    else:
        display = (f'{club} trails' if club else name or 'Club trail segment')
        if name and club and name.lower() not in club.lower():
            display = f'{name} — {club}'
        route_id = None
    props = {
        'id': f"{kind}-{p.get('FID')}",
        'name': display,
        'route_id': route_id,
        'route_refs': [route_id] if route_id else [],
        'destinations': [name] if name else [],
        'description': (f"{'ATV' if kind == 'atv' else 'Snowmobile'} trail segment"
                        + (f' maintained by {club}.' if club else '.')
                        + (f' Source note: {comment}.' if comment and kind == 'atv' else '')),
        'access_classification': 'atv-documented' if kind == 'atv' else 'snowmobile-reference',
        'access_status': 'unknown',
        'seasonal_restrictions': ('Seasonal — verify opening/closing with the club.'
                                  if kind == 'atv' else
                                  'Winter snowmobile route — ATV use not implied.'),
        'closure_info': None,
        'source': (SRC_ATV if kind == 'atv' else SRC_SNOW)
                  + (f" Recorded source: {clean(p.get('SOURCE'))}." if clean(p.get('SOURCE')) else ''),
        'verified_date': epoch_date(p.get('DATE')),
        'notes': 'Status can change (harvests, weather, landowners) — check with the local club.',
        'club': club,
        'comment': comment,
    }
    return {'type': 'Feature', 'geometry': geom, 'properties': props}

def mtf_feature(f, classification):
    p, geom = f['properties'], clean_geometry(f.get('geometry'))
    name = clean(p.get('NAME'))
    if not geom or not name or 'PLANNED' in name.upper():
        return None
    uses = [u for u, k in [('ATV', 'ATV'), ('snowmobile', 'Snowmobile'),
            ('hiking', 'Hiking'), ('biking', 'Biking'), ('horseback', 'Horseback')]
            if str(p.get(k, '')).strip().upper() == 'Y']
    props = {
        'id': f"mtf-{p.get('FID')}",
        'name': name, 'route_id': None, 'route_refs': [],
        'destinations': [clean(p.get('County')) + ' County'] if clean(p.get('County')) else [],
        'description': f"Named trail listed for {', '.join(uses)} use in Maine Trail Finder data.",
        'access_classification': classification,
        'access_status': 'unknown',
        'seasonal_restrictions': 'Verify current season/status with the trail manager or local club.',
        'closure_info': None,
        'source': SRC_MTF + (f" Reference: {clean(p.get('REFERENCE_'))}."
                             if clean(p.get('REFERENCE_')) else ''),
        'verified_date': None,
        'notes': clean(p.get('Trail_Note')) or clean(p.get('NOTES')) or
                 'Check current closures and seasons before riding.',
        'club': None, 'comment': None,
    }
    return {'type': 'Feature', 'geometry': geom, 'properties': props}

def write(name, title, desc, feats):
    feats = [f for f in feats if f]
    total = sum(miles(f['geometry']) for f in feats)
    data = {'type': 'FeatureCollection', 'name': title, 'description': desc,
            'generated': TODAY, 'segment_count': len(feats),
            'mapped_miles_in_coverage': round(total, 1), 'features': feats}
    path = ROOT / 'data' / name
    path.write_text(json.dumps(data, separators=(',', ':')))
    print(f'{name}: {len(feats)} segments, {total:.1f} mi, {path.stat().st_size/1024:.0f} KB')
    return feats

def main():
    atv_raw = fetch('atv_trails')
    snow_raw = fetch('snowmobile_trails')
    mtf_raw = fetch('MTF_TrailsCompiled_master_2023_2009')
    print(f'fetched atv={len(atv_raw)} snow={len(snow_raw)} mtf={len(mtf_raw)}')

    atv = [club_feature(f, 'atv') for f in atv_raw]
    snow = [club_feature(f, 'snow') for f in snow_raw]
    shared, mtf_atv, mtf_snow = [], [], []
    for f in mtf_raw:
        p = f['properties']
        a = str(p.get('ATV', '')).strip().upper() == 'Y'
        s = str(p.get('Snowmobile', '')).strip().upper() == 'Y'
        if a and s: shared.append(mtf_feature(f, 'shared-verified'))
        elif a: mtf_atv.append(mtf_feature(f, 'atv-documented'))
        elif s: mtf_snow.append(mtf_feature(f, 'snowmobile-reference'))
    atv += mtf_atv
    snow += mtf_snow

    write('atv-trails.geojson', 'ATV Maps — ATV trails',
          'Every ATV trail segment in the Maine statewide ATV club layer plus '
          'ATV-flagged Maine Trail Finder trails statewide in Maine. '
          'Documented ATV use only; status/season must be verified with clubs.', atv)
    # Split north/south (by segment centre) so each file stays pushable and
    # loads faster on phones; the app merges them into one layer.
    def centre_lat(f):
        g = f['geometry']
        lines = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
        lats = [c[1] for line in lines for c in line]
        return (min(lats) + max(lats)) / 2
    snow = [f for f in snow if f]
    write('snowmobile-trails-north.geojson', 'ATV Maps — snowmobile reference trails (north)',
          'Snowmobile segments centred at/above 45.3N from the Maine statewide '
          'snowmobile/ITS club layer plus snowmobile-flagged Maine Trail Finder '
          'trails. Reference only — never implies ATV access.',
          [f for f in snow if centre_lat(f) >= 45.3])
    write('snowmobile-trails-south.geojson', 'ATV Maps — snowmobile reference trails (south)',
          'Snowmobile segments centred below 45.3N from the Maine statewide '
          'snowmobile/ITS club layer plus snowmobile-flagged Maine Trail Finder '
          'trails. Reference only — never implies ATV access.',
          [f for f in snow if centre_lat(f) < 45.3])
    write('shared-trails.geojson', 'ATV Maps — verified shared trails',
          'Trails flagged for BOTH ATV and snowmobile use in Maine Trail Finder '
          'compiled data. Verify current dual-use status before riding.', shared)

    FIELD_SIGNS = [{'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [-68.29061, 47.28216]}, 'properties': {'id': 'SIGN-ITS81-MADAWASKA-SC', 'name': 'ITS 81 sign — Madawaska Snowmobile Club', 'route_id': 'ITS 81', 'route_refs': ['ITS 81'], 'destinations': ['Grand Isle (11 mi)', 'Van Buren (27 mi)', 'Madawaska (6 mi)'], 'description': 'Field-photographed Madawaska Snowmobile Club sign on ITS 81 (north/south), listing Grand Isle 11, Van Buren 27, and Madawaska 6 as read from the photo. Coordinates supplied with the photo. About 1.3 mi from AK37 junction and on the mapped Madawaska Snowmobile Club trail.', 'access_classification': 'snowmobile-reference', 'access_status': 'unknown', 'seasonal_restrictions': 'Winter snowmobile sign — ATV access not implied.', 'closure_info': None, 'source': 'Field photo and coordinates supplied by the ATV Maps owner, Dec 28, 2026.', 'verified_date': '2026-12-28', 'notes': 'Snowmobile-reference sign only — not an ATV-access confirmation. Distances transcribed from the sign photo.'}}]
    junctions = []
    for jid, (la_d, la_m, la_s, lo_d, lo_m, lo_s) in JUNCTIONS_DMS.items():
        lat, lng = dms(la_d, la_m, la_s), dms(lo_d, lo_m, lo_s, -1)
        if not (BBOX[0] <= lng <= BBOX[2] and BBOX[1] <= lat <= BBOX[3]):
            continue
        label = jid if jid.startswith('AK') else f'PT {jid[2:]}'
        props = {
            'id': jid, 'name': f'{label} junction', 'route_id': label,
            'route_refs': [], 'destinations': [],
            'description': 'ITS snowmobile junction from the Northern Maine '
                           'Snowmobile Trails 2026–2027 map junction table.',
            'access_classification': 'snowmobile-reference',
            'access_status': 'unknown',
            'seasonal_restrictions': 'Winter snowmobile junction — ATV access not implied.',
            'closure_info': None,
            'source': 'Northern Maine Snowmobile Trails 2026–2027 (Association '
                      'of Aroostook Chamber of Commerce Executives), ITS '
                      'Junction Coordinates table, WGS84.',
            'verified_date': None,
            'notes': 'Junctions may move during the season due to trail '
                     'relocations. Not an ATV-access confirmation.',
        }
        if jid == 'AK39':
            lat, lng = 47.33016, -68.32505
            props.update({
                'name': 'AK-39 junction', 'route_id': 'AK-39',
                'route_refs': ['ITS 81', 'ITS 83'],
                'destinations': ['Madawaska', 'Grand Isle', 'Van Buren',
                                 'St. Agatha', 'Fort Kent'],
                'description': 'Coordinates supplied for a photographed snowmobile '
                               'trail sign. Sign indicates ITS 81 straight and '
                               'ITS 83 right, with destinations including '
                               'Madawaska, Grand Isle, Van Buren, St. Agatha, '
                               'and Fort Kent. The 2026–2027 regional map lists '
                               'AK39 within about 70 ft of this point.',
                'source': 'Project record supplied by the ATV Maps owner '
                          '(photographed ITS 81 / ITS 83 sign), corroborated by '
                          'the Northern Maine Snowmobile Trails 2026–2027 '
                          'junction table.',
            })
        junctions.append({'type': 'Feature',
                          'geometry': {'type': 'Point',
                                       'coordinates': [round(lng, 6), round(lat, 6)]},
                          'properties': props})
    for _f in junctions:
        if _f['properties']['id']=='AK37':
            _f['properties'].update({'name':'AK-37 junction','route_id':'AK-37','route_refs':['ITS 85','ITS 83'],'destinations':['Madawaska (5 mi)','St. Agatha (5 mi)'],'description':'Field-photographed Dec 30, 2026 at Airport Ave, Madawaska. Sign reads: AK-37, ITS 85 ends, ITS 83 N, ITS 83 S, Madawaska 5, St. Agatha 5. Below it: Now Entering Madawaska Snowmobile Club Trail System.','source':'Northern Maine Snowmobile Trails 2026-2027 junction table; field photo Dec 30, 2026.','verified_date':'2026-12-30','notes':'Snowmobile-reference junction only - not an ATV-access confirmation.'})
    junctions.extend(FIELD_SIGNS)
    write('junctions.geojson', 'ATV Maps — trail junctions',
          'ITS snowmobile junctions (AK/PT) statewide in Maine. '
          'Snowmobile reference only — not ATV-access confirmation.', junctions)
    # Town/destination reference points: approximate town centres only,
    # never trailheads or proof of trail access. Existing northern points
    # keep their original coordinates.
    TOWNS = [
        ('fort-kent','Fort Kent',47.259,-68.589),('madawaska','Madawaska',47.343,-68.331),
        ('st-agatha','St. Agatha',47.239,-68.323),('grand-isle','Grand Isle',47.306,-68.155),
        ('van-buren','Van Buren',47.165,-67.941),('caribou','Caribou',46.866,-67.992),
        ('presque-isle','Presque Isle',46.688,-67.993),('ashland','Ashland',46.617,-68.393),
        ('houlton','Houlton',46.127,-67.830),('island-falls','Island Falls',46.011,-68.270),
        ('patten','Patten',45.996,-68.452),('millinocket','Millinocket',45.659,-68.698),
        ('macwahoc','Macwahoc',45.618,-68.263),
        ('calais','Calais',45.189,-67.279),('machias','Machias',44.715,-67.462),
        ('ellsworth','Ellsworth',44.543,-68.420),('bar-harbor','Bar Harbor',44.388,-68.204),
        ('bangor','Bangor',44.802,-68.771),('belfast','Belfast',44.426,-69.006),
        ('rockland','Rockland',44.104,-69.109),('augusta','Augusta',44.311,-69.780),
        ('waterville','Waterville',44.552,-69.632),('dover-foxcroft','Dover-Foxcroft',45.185,-69.227),
        ('greenville','Greenville',45.460,-69.590),('jackman','Jackman',45.632,-70.253),
        ('rangeley','Rangeley',44.965,-70.643),('farmington','Farmington',44.670,-70.150),
        ('rumford','Rumford',44.545,-70.546),('bethel','Bethel',44.405,-70.791),
        ('fryeburg','Fryeburg',44.017,-70.981),('lewiston','Lewiston',44.100,-70.215),
        ('auburn','Auburn',44.098,-70.232),('brunswick','Brunswick',43.915,-69.965),
        ('portland','Portland',43.659,-70.257),('biddeford','Biddeford',43.493,-70.453),
        ('sanford','Sanford',43.439,-70.775),
    ]
    towns = [{'type':'Feature','geometry':{'type':'Point','coordinates':[lng,lat]},
              'properties':{'id':tid,'name':name,'route_id':None,'route_refs':[],
                'destinations':[],'description':f'{name}, Maine — town reference point.',
                'access_classification':'town-reference','access_status':'unknown',
                'seasonal_restrictions':None,'closure_info':None,
                'source':'Approximate town centre from public place coordinates.',
                'verified_date':None,
                'notes':'Reference point only — not a trailhead or confirmed ATV access point.'}}
             for tid,name,lat,lng in TOWNS]
    write('towns.geojson','ATV Maps — towns and destinations',
          'Approximate Maine town centres for orientation and search. '
          'Not trailheads, parking, or proof of trail access.', towns)


if __name__ == '__main__':
    main()
