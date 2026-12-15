import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import Layout from '../components/Layout';
import { deduplicateCare, findCareWithExpansion, findDrivingDistances, parsePlaceCoordinates, searchAreas } from '../utils/nearbyCare';

export default function NearbyCare() {
  const navigate = useNavigate();
  const [area, setArea] = useState('');
  const [choices, setChoices] = useState([]);
  const [radius, setRadius] = useState(5);
  const [places, setPlaces] = useState([]);
  const [visibleCount, setVisibleCount] = useState(5);
  const [roadDistances, setRoadDistances] = useState({});
  const [roadState, setRoadState] = useState('idle');
  const [center, setCenter] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searchDistance, setSearchDistance] = useState(null);
  const [searched, setSearched] = useState(false);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);
  const openTarget = Capacitor.isNativePlatform() ? '_self' : '_blank';

  const orderedPlaces = items => [...items].sort((a,b) => Number(b.category === 'Hospital') - Number(a.category === 'Hospital') || a.distance-b.distance);
  const loadRoutes = (point, items, id) => {
    if (!items.length) { setRoadState('idle'); return; }
    setRoadState('loading');
    findDrivingDistances(point.lat, point.lon, items.filter(item => !item.approximate)).then(routes => {
      if (id !== requestId.current) return;
      setRoadDistances(previous => ({ ...previous, ...routes.distances }));
      setRoadState(routes.partial ? 'partial' : 'ready');
    }).catch(() => { if (id === requestId.current) setRoadState('partial'); });
  };

  const runSearch = async (point, selectedRadius, options = {}) => {
    const { append = false, startRadius = selectedRadius, count = 5 } = options;
    const previous = append ? places : [];
    const id = ++requestId.current;
    setLoading(true); setNotice(''); setChoices([]);
    if (!append) { setPlaces([]); setRoadDistances({}); setRoadState('idle'); setSearched(false); setVisibleCount(5); setCenter({ ...point, radius:selectedRadius }); }
    try {
      const result = await findCareWithExpansion(point.lat, point.lon, selectedRadius, distance => { if (id === requestId.current) setSearchDistance(distance); }, count, startRadius);
      if (id !== requestId.current) return;
      const combined = orderedPlaces(deduplicateCare([...previous, ...result.places]));
      setPlaces(combined); setVisibleCount(count);
      setCenter({ ...point, radius:result.radius, requestedRadius:selectedRadius, expanded:result.expanded }); setSearched(true);
      if (result.partial) setNotice('Some searches could not be completed. Results may be incomplete; try Show more again.');
      loadRoutes(point, combined.slice(0, count), id);
    } catch (error) { if (id === requestId.current) setNotice(error.message || 'Could not load nearby places.'); }
    finally { if (id === requestId.current) setLoading(false); }
  };

  const showMore = () => {
    if (!center || loading) return;
    const count = visibleCount + 7;
    const nextRadius = [25, 50, 100].find(value => value > center.radius);
    if (nextRadius) { runSearch(center, center.requestedRadius, { append:true, startRadius:nextRadius, count }); return; }
    if (places.length > visibleCount) { setVisibleCount(count); loadRoutes(center, places.slice(0, count), requestId.current); }
  };

  const searchPlace = async event => {
    event.preventDefault();
    const coordinates = parsePlaceCoordinates(area);
    if (coordinates) { runSearch(coordinates, radius); return; }
    if (area.trim().length < 3) { setNotice('Enter at least 3 characters for your city or area.'); return; }
    const id=++requestId.current; setLoading(true); setSearchDistance(null); setNotice(''); setChoices([]); setPlaces([]); setRoadDistances({}); setRoadState('idle'); setCenter(null); setSearched(false);
    try { const list = await searchAreas(area.trim()); if (id === requestId.current) { setChoices(list); if (!list.length) setNotice('No matching place found. Try the village or area name with its city, or use your location.'); } }
    catch { if (id === requestId.current) setNotice('Area search is unavailable. Try Use my location or search on Google Maps.'); }
    finally { if (id === requestId.current) setLoading(false); }
  };

  const useLocation = () => {
    if (!navigator.geolocation) { setNotice('Location is unavailable. Search by area instead.'); return; }
    const id=++requestId.current; setLoading(true); setSearchDistance(null); setNotice(''); setChoices([]); setPlaces([]); setRoadDistances({}); setRoadState('idle'); setCenter(null); setSearched(false);
    navigator.geolocation.getCurrentPosition(
      position => { if (id === requestId.current) runSearch({ lat:position.coords.latitude, lon:position.coords.longitude, label:'Your current location' }, radius); },
      () => { if (id === requestId.current) { setLoading(false); setNotice('Location permission was denied or unavailable. Search by area instead.'); } },
      { enableHighAccuracy:true, timeout:20000, maximumAge:0 }
    );
  };

  return <Layout title="Nearby care"><div className="health-page nearby-page">
    <button className="health-back" onClick={() => navigate('/dashboard')}>← Back to dashboard</button>
    <section className="nearby-intro"><span className="dashboard-eyebrow">FIND CARE NEAR YOU</span><h1>Nearby Doctors &amp; Hospitals</h1><p>Find hospitals, clinics and doctors listed around a location you choose.</p></section>
    <section className="nearby-panel"><label htmlFor="nearby-radius">Search radius</label><select id="nearby-radius" value={radius} onChange={event => setRadius(Number(event.target.value))}><option value={2}>Within 2 km (straight line)</option><option value={5}>Within 5 km (straight line)</option><option value={10}>Within 10 km (straight line)</option></select>
      <button type="button" className="btn-primary nearby-location" onClick={useLocation} disabled={loading}>Use my location</button>
      <form onSubmit={searchPlace} className="nearby-form"><label htmlFor="nearby-area">Or search a village, city or landmark</label><div><input id="nearby-area" value={area} onChange={event => setArea(event.target.value)} placeholder="e.g. Bahria Town Phase 7, Rawalpindi" maxLength={120} /><button type="submit" className="btn-secondary" disabled={loading}>Search</button></div></form>
      <p className="nearby-note">Can’t find a place? Paste its coordinates from a map, for example 33.5308, 73.1180.</p>
      <p className="nearby-note">Your selected location and destination coordinates are sent to map and routing providers. Your chat and medical data are not sent.</p>
      {choices.length > 0 && <div className="nearby-choices"><strong>Choose the correct location</strong>{choices.map(choice => <div className="nearby-choice" key={choice.id}><button type="button" onClick={() => runSearch(choice, radius)}>{choice.label}</button><a href={`https://www.openstreetmap.org/?mlat=${choice.lat}&mlon=${choice.lon}#map=16/${choice.lat}/${choice.lon}`} target={openTarget} rel="noopener noreferrer" aria-label={`View ${choice.label} on map`}>View on map</a></div>)}</div>}
    </section>
    {loading && <p role="status">{searchDistance ? `Searching within ${searchDistance} km...` : "Searching locations..."}</p>}
    {notice && <div role="alert" className="nearby-notice"><p>{notice}</p>{!searched && (center || area.trim()) && <a className="btn-secondary" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(center ? `hospitals near ${center.lat},${center.lon}` : `hospitals near ${area.trim()}`)}`} target={openTarget} rel="noopener noreferrer">Search hospitals on Google Maps</a>}</div>}
    {center && searched && <section className="nearby-results"><h2>{center.expanded ? `Closest places found within ${center.radius} km straight line` : `Within ${center.radius} km straight line`}</h2>{center.expanded && <p>The search area was expanded to find more hospitals.</p>}<p>Hospitals are shown first; each group is sorted by straight-line distance from {center.label}. Car distances are estimated and may differ from Google Maps. Some facilities may not be listed or may be outdated.</p>{places.length === 0 ? <p>No listed hospitals, clinics or doctors were found within {center.radius} km. Try another location or search using a map app.</p> : <div className="nearby-list">{places.slice(0, visibleCount).map(place => <article className="nearby-place" key={place.id}><div><span className="nearby-category">{place.category}</span><h3>{place.name}</h3><p>{place.approximate ? 'Government directory location is approximate — confirm before visiting' : Number.isFinite(roadDistances[place.id]) ? `Driving: ${roadDistances[place.id] < 1 ? `${Math.round(roadDistances[place.id] * 1000)} m` : `${roadDistances[place.id].toFixed(1)} km`}` : roadState === 'loading' ? 'Calculating driving distance...' : 'Driving distance unavailable'} · {place.approximate ? 'Approximate straight line' : 'Straight line'}: {place.distance < 1 ? `${Math.round(place.distance * 1000)} m` : `${place.distance.toFixed(1)} km`}{place.address ? ` · ${place.address}` : ''}</p>{place.directoryUrl && <p><a href={place.directoryUrl} target={openTarget} rel="noopener noreferrer">Punjab government directory</a></p>}</div><a className="btn-secondary" href={place.approximate ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.mapSearch)}` : `https://www.google.com/maps/dir/?api=1&origin=${center.lat},${center.lon}&destination=${place.lat},${place.lon}&travelmode=driving`} target={openTarget} rel="noopener noreferrer">{place.approximate ? 'Find on map' : 'Directions'}</a></article>)}</div>}{places.length > 0 && <p className="nearby-note">Showing {Math.min(visibleCount, places.length)} of {places.length} places found within {center.radius} km.</p>}{(center.radius < 100 || places.length > visibleCount) && <button type="button" className="btn-secondary nearby-more" disabled={loading} onClick={showMore}>{loading ? 'Searching wider area...' : 'Show more nearby places'}</button>}{center.radius >= 100 && places.length <= visibleCount && <p className="nearby-note">No more listed places found within 100 km.</p>}<p className="nearby-note"><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`hospitals near ${center.lat},${center.lon}`)}`} target={openTarget} rel="noopener noreferrer">Search additional hospitals on Google Maps</a></p></section>}
    <p className="nearby-note">Map data © <a href="https://www.openstreetmap.org/copyright" target={openTarget} rel="noopener noreferrer">OpenStreetMap contributors</a>; place search by <a href="https://opengeocoder.net/" target={openTarget} rel="noopener noreferrer">OpenGeocoder</a>, <a href="https://www.geoapify.com/" target={openTarget} rel="noopener noreferrer">Powered by Geoapify</a>, Photon or Overpass; driving routes by OSRM / FOSSGIS. <a href="https://www.openstreetmap.org/fixthemap" target={openTarget} rel="noopener noreferrer">Fix the map</a>. Confirm availability and address before visiting.</p>
  </div></Layout>;
}
