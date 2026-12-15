const PHOTON = 'https://photon.komoot.io/api/';
const ASIA_OVERPASS = 'https://ovp.dresel.systems/api-as/interpreter';
const OPEN_GEOCODER = 'https://opengeocoder.net/api/v1/geocode';

async function photon(params) {
  const response = await fetch(`${PHOTON}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Search service is temporarily unavailable.');
  const data = await response.json();
  if (!Array.isArray(data.features)) throw new Error('Search service returned an invalid response.');
  return data.features;
}

async function searchAreasBackup(query) {
  const input = query.trim().replace(/\s+/g, ' ');
  if (input.length < 3 || input.length > 120) return [];
  const titleCase = input.replace(/\b[a-z]/g, letter => letter.toUpperCase());
  const names = [...new Set([input, titleCase])];
  // Exact matches keep fallback queries narrow; do not scan the full map with a regex.
  const predicates = names.flatMap(name => ['name', 'name:en'].map(key => `nwr[${JSON.stringify(key)}=${JSON.stringify(name)}]["place"];`)).join('');
  const q = `[out:json][timeout:20];(${predicates});out center 8;`;
  const response = await fetch(`${ASIA_OVERPASS}?${new URLSearchParams({data:q})}`, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('Area search unavailable');
  const data = await response.json();
  if (!Array.isArray(data.elements) || data.remark) throw new Error('Area search unavailable');
  return data.elements.flatMap(item => {
    const point = item.type === 'node' ? item : item.center;
    const tags = item.tags || {};
    if (!Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)) return [];
    return [{ id:`${item.type}-${item.id}`, label:[tags['name:en'] || tags.name, tags['addr:city'], tags['addr:state']].filter(Boolean).join(', '), lat:point.lat, lon:point.lon }];
  }).filter(item => item.label);
}

function relevantArea(query, label) {
  const tokens = text => text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const terms = tokens(query).filter(term => term.length > 1 || /\d/.test(term));
  const labelWords = new Set(tokens(label));
  if (!terms.length) return false;
  return terms.filter(term => labelWords.has(term)).length >= Math.ceil(terms.length * 0.67);
}

export async function searchAreas(query) {
  const input = query.trim().replace(/\s+/g, ' ');
  if (input.length < 3 || input.length > 120) return [];
  let serviceResponded = false;
  try {
    const response = await fetch(`${OPEN_GEOCODER}?${new URLSearchParams({q:input, limit:'8'})}`, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error('Area search unavailable');
    const data = await response.json();
    if (!Array.isArray(data.results)) throw new Error('Invalid search response');
    serviceResponded = true;
    const matches = data.results.flatMap(item => {
      if (item.lat == null || item.lon == null) return [];
      const lat = Number(item.lat), lon = Number(item.lon);
      const label = item.display_name || item.name || '';
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !label || !relevantArea(input, label)) return [];
      return [{ id:`geocoder-${lat}-${lon}`, label, lat, lon }];
    });
    if (matches.length) return matches;
  } catch { /* Try the existing providers if this service fails. */ }
  try {
    const features = await photon({ q:input, limit:'8', lang:'en' });
    serviceResponded = true;
    const matches = features.filter(f => f.geometry?.type === 'Point' && f.geometry.coordinates?.length === 2).map(f => ({
      id:`${f.properties.osm_type}-${f.properties.osm_id}`,
      label:[...new Set([f.properties.name, f.properties.district, f.properties.city, f.properties.state, f.properties.country].filter(Boolean))].join(', '),
      lon:f.geometry.coordinates[0], lat:f.geometry.coordinates[1],
    })).filter(f => f.label && Number.isFinite(f.lat) && Number.isFinite(f.lon) && relevantArea(input, f.label));
    if (matches.length) return matches;
  } catch { /* Try the regional backup. */ }
  try { return await searchAreasBackup(input); }
  catch { if (serviceResponded) return []; throw new Error('Area search unavailable'); }
}

// A user can paste coordinates from a map when a village or business is not indexed.
export function parsePlaceCoordinates(value) {
  const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(value);
  if (!match) return null;
  const lat = Number(match[1]), lon = Number(match[2]);
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180) return null;
  return { lat, lon, label:`Selected coordinates (${lat}, ${lon})` };
}

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = n => n * Math.PI / 180;
  const a = Math.sin(rad(lat2-lat1)/2) ** 2 + Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(rad(lon2-lon1)/2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}


// Backup for the Asia OSM extract when the primary POI service cannot be reached.
export async function findNearbyCareBackup(lat, lon, radiusKm) {
  // Restrict this regional endpoint to the area it is intended to serve.
  if (lat < 5 || lat > 55 || lon < 60 || lon > 105) throw new Error('Nearby search is temporarily unavailable in this area.');
  const radiusMetres = Math.round(radiusKm * 1000);
  const query = `[out:json][timeout:20];(nwr["amenity"~"^(hospital|clinic|doctors)$"](around:${radiusMetres},${lat},${lon});nwr["healthcare"~"^(hospital|clinic|doctor|centre|health_centre)$"](around:${radiusMetres},${lat},${lon}););out center;`;
  const response = await fetch(`${ASIA_OVERPASS}?${new URLSearchParams({ data:query })}`, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('Nearby search is temporarily unavailable.');
  const data = await response.json();
  if (!Array.isArray(data.elements) || data.remark) throw new Error('Nearby search returned incomplete results.');
  const labels = { hospital:'Hospital', clinic:'Clinic', doctors:'Doctor', doctor:'Doctor', centre:'Health centre', health_centre:'Health centre' };
  const places = [];
  for (const element of data.elements) {
    const tags = element.tags || {};
    const point = element.type === 'node' ? element : element.center;
    const itemLat = point?.lat, itemLon = point?.lon;
    const category = labels[tags.amenity] || labels[tags.healthcare];
    if (!category || !Number.isFinite(itemLat) || !Number.isFinite(itemLon)) continue;
    const distance = distanceKm(lat, lon, itemLat, itemLon);
    if (distance > radiusKm || /\b(vet(?:erinary|erinarian)?|animal|pets?)\b/i.test(tags.name || '')) continue;
    places.push({ id:`${element.type}-${element.id}`, name:tags['name:en'] || tags.name || category, category, lat:itemLat, lon:itemLon, distance, address:[tags['addr:housenumber'],tags['addr:street'],tags['addr:suburb'],tags['addr:city']].filter(Boolean).join(', ') });
  }
  return { places:deduplicateCare(places), partial:false, provider:'overpass' };
}

// Government directory locations may be approximate; use the named-map search for directions.
const PUNJAB_DIRECTORY = [{
  id:'punjab-thq-kallurkot', name:'THQ Hospital Kallurkot', category:'Hospital',
  lat:32.15747, lon:71.2696, address:'Bhakkar Road, Kallurkot', approximate:true,
  directoryUrl:'https://pshealthpunjab.gov.pk/Upload/Tenders/24jttvro.4ur9287771.pdf',
  mapSearch:'THQ Hospital Kallurkot Bhakkar Pakistan',
}];

// Duplicate OSM nodes and building outlines often describe the same facility.
export function deduplicateCare(places) {
  const out = [];
  const normalizedName = name => String(name || '').toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  for (const place of [...places].sort((a,b) => a.distance-b.distance)) {
    const name = normalizedName(place.name);
    const isGeneric = !name || ['hospital','clinic','doctor','health centre'].includes(name);
    const duplicate = out.find(item => item.id === place.id || (!isGeneric && name === normalizedName(item.name) && distanceKm(item.lat,item.lon,place.lat,place.lon) <= 0.15));
    if (!duplicate) out.push({ ...place });
    else if (duplicate.approximate && !place.approximate) Object.assign(duplicate, place);
    else if (!duplicate.address && place.address) duplicate.address = place.address;
  }
  return out.sort((a,b) => a.distance-b.distance);
}

export async function findNearbyCare(lat, lon, radiusKm) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180 || ![2,5,10,25,50,100].includes(radiusKm)) throw new Error('Invalid search location.');
  const latDelta = radiusKm / 110.57;
  const lonDelta = radiusKm / (111.32 * Math.cos(lat * Math.PI / 180));
  const bbox = [Math.max(-180,lon-lonDelta),Math.max(-90,lat-latDelta),Math.min(180,lon+lonDelta),Math.min(90,lat+latDelta)].join(',');
  const kinds = [{ query:'hospital', type:'hospital', label:'Hospital' }, { query:'clinic', type:'clinic', label:'Clinic' }, { query:'doctor', type:'doctors', label:'Doctor' }];
  const tasks = kinds.map(kind => photon({ q:kind.query, lat:String(lat), lon:String(lon), bbox, osm_tag:`amenity:${kind.type}`, limit:'100', lang:'en' }));
  // Regional backup is queried alongside Photon: one successful category must not hide the others.
  const supportsBackup = lat >= 5 && lat <= 55 && lon >= 60 && lon <= 105;
  if (supportsBackup) tasks.push(findNearbyCareBackup(lat, lon, radiusKm));
  const searches = await Promise.allSettled(tasks);
  const primary = searches.slice(0, kinds.length);
  const backup = supportsBackup ? searches[kinds.length] : null;
  if (primary.every(item => item.status === 'rejected') && (!backup || backup.status === 'rejected')) throw new Error('Nearby search is temporarily unavailable. Try again or open a map.');
  const found = backup?.status === 'fulfilled' ? [...backup.value.places] : [];
  for (const place of PUNJAB_DIRECTORY) {
    const distance = distanceKm(lat, lon, place.lat, place.lon);
    if (distance <= radiusKm) found.push({ ...place, distance });
  }
  primary.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    result.value.forEach(feature => {
      const p=feature.properties || {};
      const coordinates=feature.geometry?.coordinates;
      if (feature.geometry?.type !== 'Point' || !coordinates || p.osm_key !== 'amenity' || p.osm_value !== kinds[index].type) return;
      const [itemLon,itemLat]=coordinates;
      if (!Number.isFinite(itemLat) || !Number.isFinite(itemLon)) return;
      const distance=distanceKm(lat,lon,itemLat,itemLon);
      if (distance > radiusKm || /\b(vet(?:erinary|erinarian)?|animal|pets?)\b/i.test(p.name || '')) return;
      found.push({ id:`${p.osm_type}-${p.osm_id}`, name:p.name || kinds[index].label, category:kinds[index].label, lat:itemLat, lon:itemLon, distance, address:[p.housenumber,p.street,p.district,p.city].filter(Boolean).join(', ') });
    });
  });
  return { places:deduplicateCare(found), partial:backup?.status !== 'fulfilled' && primary.some(item => item.status === 'rejected') };
}

// Widen the search until the requested number of hospitals is found or the maximum is reached.
export async function findCareWithExpansion(lat, lon, initialRadius, onProgress = () => {}, targetHospitals = 5, firstRadius = initialRadius) {
  const radii = [firstRadius, ...[25, 50, 100].filter(value => value > firstRadius)];
  let latest = null;
  let incomplete = false;
  for (const radius of radii) {
    onProgress(radius);
    let result;
    try { result = await findNearbyCare(lat, lon, radius); }
    catch (error) { if (!latest) throw error; return { ...latest, partial:true }; }
    incomplete ||= result.partial;
    latest = { ...result, partial:incomplete, radius, expanded:radius !== initialRadius };
    if (result.places.filter(place => place.category === 'Hospital').length >= targetHospitals) return latest;
  }
  return latest;
}

// One matrix request per batch, shared by every result. OSRM's public server is best effort.
const ROUTING = 'https://routing.openstreetmap.de/routed-car/table/v1/driving/';
const MAX_ROUTING_SNAP_METRES = 500;
let lastRoutingRequest = 0;
let routingQueue = Promise.resolve();

async function routingRequest(url) {
  const queued = routingQueue.then(async () => {
    const delay = Math.max(0, 1200 - (Date.now() - lastRoutingRequest));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    lastRoutingRequest = Date.now();
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Routing service unavailable');
    return response.json();
  });
  routingQueue = queued.catch(() => {});
  return queued;
}

export async function findDrivingDistances(lat, lon, places) {
  const distances = {};
  const errors = [];
  for (let start = 0; start < places.length; start += 45) {
    const group = places.slice(start, start + 45);
    const coordinates = [[lon, lat], ...group.map(place => [place.lon, place.lat])].map(point => point.join(',')).join(';');
    const params = new URLSearchParams({ sources:'0', destinations:group.map((_, i) => i + 1).join(';'), annotations:'distance' });
    try {
      const data = await routingRequest(`${ROUTING}${coordinates}?${params}`);
      const row = data.distances?.[0];
      if (data.code !== 'Ok' || !Array.isArray(row) || row.length !== group.length || !Array.isArray(data.destinations) || data.destinations.length !== group.length || !Array.isArray(data.sources) || data.sources.length !== 1) throw new Error('Incomplete route data');
      const originSnap = data.sources[0]?.distance;
      group.forEach((place, index) => {
        const road = row[index];
        const destinationSnap = data.destinations[index]?.distance;
        if (Number.isFinite(road) && road >= 0 && Number.isFinite(originSnap) && originSnap <= MAX_ROUTING_SNAP_METRES && Number.isFinite(destinationSnap) && destinationSnap <= MAX_ROUTING_SNAP_METRES) distances[place.id] = road / 1000;
      });
    } catch { errors.push(true); }
  }
  return { distances, partial: errors.length > 0 || Object.keys(distances).length < places.length };
}
