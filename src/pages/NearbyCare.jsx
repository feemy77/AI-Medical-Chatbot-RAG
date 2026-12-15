import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import Layout from '../components/Layout';
import { findCareWithExpansion, findDrivingDistances, parsePlaceCoordinates, searchAreas } from '../utils/nearbyCare';

export default function NearbyCare() {
  const navigate = useNavigate();
  const [area, setArea] = useState('');
  const [choices, setChoices] = useState([]);
  const [radius, setRadius] = useState(5);
  const [places, setPlaces] = useState([]);
  const [roadDistances, setRoadDistances] = useState({});
  const [roadState, setRoadState] = useState('idle');
  const [center, setCenter] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searchDistance, setSearchDistance] = useState(null);
  const [searched, setSearched] = useState(false);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);
  const openTarget = Capacitor.isNativePlatform() ? '_self' : '_blank';

  const runSearch = async (point, selectedRadius) => {
    const id = ++requestId.current;
    setLoading(true); setNotice(''); setPlaces([]); setRoadDistances({}); setRoadState('idle'); setSearched(false); setCenter({ ...point, radius:selectedRadius }); setChoices([]);
    try {
      const result = await findCareWithExpansion(point.lat, point.lon, selectedRadius, distance => { if (id === requestId.current) setSearchDistance(distance); });
      if (id !== requestId.current) return;
      setPlaces(result.places); setCenter({ ...point, radius:result.radius, requestedRadius:selectedRadius, expanded:result.expanded }); setSearched(true);
      if (result.partial) setNotice('Some categories could not be loaded. Results may be incomplete.');
      if (result.places.length) {
        setRoadState('loading');
        findDrivingDistances(point.lat, point.lon, result.places).then(routes => {
          if (id !== requestId.current) return;
          setRoadDistances(routes.distances);
          setRoadState(routes.partial ? 'partial' : 'ready');
        }).catch(() => { if (id === requestId.current) setRoadState('partial'); });
      }
    } catch (error) { if (id === requestId.current) setNotice(error.message || 'Could not load nearby places.'); }
    finally { if (id === requestId.current) setLoading(false); }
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
    {center && searched && <section className="nearby-results"><h2>{center.expanded ? `Closest places found within ${center.radius} km straight line` : `Within ${center.radius} km straight line`}</h2>{center.expanded && <p>No listed places were found within {center.requestedRadius} km, so the search area was expanded.</p>}<p>Search radius is measured straight line from {center.label}. Car distances follow estimated road routes and may differ from Google Maps. Results may be incomplete or outdated.</p>{places.length === 0 ? <p>No listed hospitals, clinics or doctors were found within 100 km. Try another location or search using a map app.</p> : <div className="nearby-list">{places.map(place => <article className="nearby-place" key={place.id}><div><span className="nearby-category">{place.category}</span><h3>{place.name}</h3><p>{Number.isFinite(roadDistances[place.id]) ? `Driving: ${roadDistances[place.id] < 1 ? `${Math.round(roadDistances[place.id] * 1000)} m` : `${roadDistances[place.id].toFixed(1)} km`}` : roadState === 'loading' ? 'Calculating driving distance...' : 'Driving distance unavailable'} · Straight line: {place.distance < 1 ? `${Math.round(place.distance * 1000)} m` : `${place.distance.toFixed(1)} km`}{place.address ? ` · ${place.address}` : ''}</p></div><a className="btn-secondary" href={`https://www.google.com/maps/dir/?api=1&origin=${center.lat},${center.lon}&destination=${place.lat},${place.lon}&travelmode=driving`} target={openTarget} rel="noopener noreferrer">Directions</a></article>)}</div>}</section>}
    <p className="nearby-note">Map data © <a href="https://www.openstreetmap.org/copyright" target={openTarget} rel="noopener noreferrer">OpenStreetMap contributors</a>; place search by <a href="https://opengeocoder.net/" target={openTarget} rel="noopener noreferrer">OpenGeocoder</a>, <a href="https://www.geoapify.com/" target={openTarget} rel="noopener noreferrer">Powered by Geoapify</a>, Photon or Overpass; driving routes by OSRM / FOSSGIS. <a href="https://www.openstreetmap.org/fixthemap" target={openTarget} rel="noopener noreferrer">Fix the map</a>. Confirm availability and address before visiting.</p>
  </div></Layout>;
}
