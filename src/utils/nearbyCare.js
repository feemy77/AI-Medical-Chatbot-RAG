const PHOTON = 'https://photon.komoot.io/api/';

async function photon(params) {
  const response = await fetch(`${PHOTON}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Search service is temporarily unavailable.');
  const data = await response.json();
  if (!Array.isArray(data.features)) throw new Error('Search service returned an invalid response.');
  return data.features;
}

export async function searchAreas(query) {
  const features = await photon({ q: query, limit: '8', lang: 'en' });
  return features.filter(f => f.geometry?.type === 'Point' && f.geometry.coordinates?.length === 2).map(f => ({
    id: `${f.properties.osm_type}-${f.properties.osm_id}`,
    label: [...new Set([f.properties.name, f.properties.district, f.properties.city, f.properties.state, f.properties.country].filter(Boolean))].join(', '),
    lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1],
  })).filter(f => f.label);
}

export function distanceKm(lat1, lon1, lat2, lon2) {
  const rad = n => n * Math.PI / 180;
  const a = Math.sin(rad(lat2-lat1)/2) ** 2 + Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(rad(lon2-lon1)/2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export async function findNearbyCare(lat, lon, radiusKm) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180 || ![2,5,10,25,50,100].includes(radiusKm)) throw new Error('Invalid search location.');
  const latDelta = radiusKm / 110.57;
  const lonDelta = radiusKm / (111.32 * Math.cos(lat * Math.PI / 180));
  const bbox = [Math.max(-180,lon-lonDelta),Math.max(-90,lat-latDelta),Math.min(180,lon+lonDelta),Math.min(90,lat+latDelta)].join(',');
  const kinds = [{ query:'hospital', type:'hospital', label:'Hospital' }, { query:'clinic', type:'clinic', label:'Clinic' }, { query:'doctor', type:'doctors', label:'Doctor' }];
  const searches = await Promise.allSettled(kinds.map(kind => photon({ q:kind.query, lat:String(lat), lon:String(lon), bbox, osm_tag:`amenity:${kind.type}`, limit:'100', lang:'en' })));
  if (searches.every(item => item.status === 'rejected')) throw new Error('The free location service is unavailable. Please try again later.');
  const found = new Map();
  searches.forEach((result, index) => {
    if (result.status !== 'fulfilled') return;
    result.value.forEach(feature => {
      const p=feature.properties || {};
      const coordinates=feature.geometry?.coordinates;
      if (feature.geometry?.type !== 'Point' || !coordinates || p.osm_key !== 'amenity' || p.osm_value !== kinds[index].type) return;
      const [itemLon,itemLat]=coordinates;
      if (!Number.isFinite(itemLat) || !Number.isFinite(itemLon)) return;
      const distance=distanceKm(lat,lon,itemLat,itemLon);
      if (distance > radiusKm || /\b(vet(?:erinary|erinarian)?|animal|pets?)\b/i.test(p.name || '')) return;
      const id=`${p.osm_type}-${p.osm_id}`;
      found.set(id,{ id, name:p.name || kinds[index].label, category:kinds[index].label, lat:itemLat, lon:itemLon, distance, address:[p.housenumber,p.street,p.district,p.city].filter(Boolean).join(', ') });
    });
  });
  return { places:[...found.values()].sort((a,b)=>a.distance-b.distance), partial:searches.some(item => item.status === 'rejected') };
}

// Expand only when the chosen radius contains no results; preserve the actual radius used.
export async function findCareWithExpansion(lat, lon, initialRadius, onProgress = () => {}) {
  const radii = [initialRadius, ...[25, 50, 100].filter(value => value > initialRadius)];
  let incomplete = false;
  for (const radius of radii) {
    onProgress(radius);
    const result = await findNearbyCare(lat, lon, radius);
    incomplete ||= result.partial;
    if (result.places.length) return { ...result, partial: incomplete, radius, expanded: radius !== initialRadius };
  }
  return { places: [], partial: incomplete, radius: radii[radii.length - 1], expanded: true };
}
