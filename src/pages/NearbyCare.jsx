import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import Layout from '../components/Layout';
import { findCareWithExpansion, searchAreas } from '../utils/nearbyCare';

export default function NearbyCare() {
  const navigate = useNavigate();
  const [area, setArea] = useState('');
  const [choices, setChoices] = useState([]);
  const [radius, setRadius] = useState(5);
  const [places, setPlaces] = useState([]);
  const [center, setCenter] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searchDistance, setSearchDistance] = useState(null);
  const [searched, setSearched] = useState(false);
  const [notice, setNotice] = useState('');
  const requestId = useRef(0);
  const openTarget = Capacitor.isNativePlatform() ? '_self' : '_blank';

  const runSearch = async (point, selectedRadius) => {
    const id = ++requestId.current;
    setLoading(true); setNotice(''); setPlaces([]); setSearched(false); setCenter({ ...point, radius:selectedRadius }); setChoices([]);
    try {
      const result = await findCareWithExpansion(point.lat, point.lon, selectedRadius, distance => { if (id === requestId.current) setSearchDistance(distance); });
      if (id !== requestId.current) return;
      setPlaces(result.places); setCenter({ ...point, radius:result.radius, requestedRadius:selectedRadius, expanded:result.expanded }); setSearched(true);
      if (result.partial) setNotice('Some categories could not be loaded. Results may be incomplete.');
    } catch (error) { if (id === requestId.current) setNotice(error.message || 'Could not load nearby places.'); }
    finally { if (id === requestId.current) setLoading(false); }
  };

  const searchPlace = async event => {
    event.preventDefault();
    if (area.trim().length < 3) { setNotice('Enter at least 3 characters for your city or area.'); return; }
    const id=++requestId.current; setLoading(true); setSearchDistance(null); setNotice(''); setChoices([]); setPlaces([]); setCenter(null); setSearched(false);
    try { const list = await searchAreas(area.trim()); if (id === requestId.current) { setChoices(list); if (!list.length) setNotice('No matching area found. Try another area name.'); } }
    catch { if (id === requestId.current) setNotice('Location search is unavailable. Please try again.'); }
    finally { if (id === requestId.current) setLoading(false); }
  };

  const useLocation = () => {
    if (!navigator.geolocation) { setNotice('Location is unavailable. Search by area instead.'); return; }
    const id=++requestId.current; setLoading(true); setSearchDistance(null); setNotice(''); setChoices([]); setPlaces([]); setCenter(null); setSearched(false);
    navigator.geolocation.getCurrentPosition(
      position => { if (id === requestId.current) runSearch({ lat:position.coords.latitude, lon:position.coords.longitude, label:'Your current location' }, radius); },
      () => { if (id === requestId.current) { setLoading(false); setNotice('Location permission was denied or unavailable. Search by area instead.'); } },
      { enableHighAccuracy:false, timeout:15000, maximumAge:60000 }
    );
  };

  return <Layout title="Nearby care"><div className="health-page nearby-page">
    <button className="health-back" onClick={() => navigate('/dashboard')}>← Back to dashboard</button>
    <section className="nearby-intro"><span className="dashboard-eyebrow">FIND CARE NEAR YOU</span><h1>Nearby Doctors &amp; Hospitals</h1><p>Find hospitals, clinics and doctors listed around a location you choose.</p></section>
    <section className="nearby-panel"><label htmlFor="nearby-radius">Search radius</label><select id="nearby-radius" value={radius} onChange={event => setRadius(Number(event.target.value))}><option value={2}>Within 2 km</option><option value={5}>Within 5 km</option><option value={10}>Within 10 km</option></select>
      <button type="button" className="btn-primary nearby-location" onClick={useLocation} disabled={loading}>Use my location</button>
      <form onSubmit={searchPlace} className="nearby-form"><label htmlFor="nearby-area">Or search a city or area</label><div><input id="nearby-area" value={area} onChange={event => setArea(event.target.value)} placeholder="e.g. Bahria Town Phase 7" maxLength={120} /><button type="submit" className="btn-secondary" disabled={loading}>Search</button></div></form>
      <p className="nearby-note">Your selected location or area is sent to the map provider to find nearby places. Your chat and medical data are not sent.</p>
      {choices.length > 0 && <div className="nearby-choices"><strong>Choose the correct location</strong>{choices.map(choice => <button key={choice.id} type="button" onClick={() => runSearch(choice, radius)}>{choice.label}</button>)}</div>}
    </section>
    {loading && <p role="status">{searchDistance ? `Searching within ${searchDistance} km...` : "Searching locations..."}</p>}
    {notice && <p role="alert" className="nearby-notice">{notice}</p>}
    {center && searched && <section className="nearby-results"><h2>{center.expanded ? `Closest places found within ${center.radius} km` : `Within ${center.radius} km`}</h2>{center.expanded && <p>No listed places were found within {center.requestedRadius} km, so the search area was expanded.</p>}<p>Distances are straight-line estimates from {center.label}. Results may be incomplete or outdated.</p>{places.length === 0 ? <p>No listed hospitals, clinics or doctors were found within 100 km. Try another location or search using a map app.</p> : <div className="nearby-list">{places.map(place => <article className="nearby-place" key={place.id}><div><span className="nearby-category">{place.category}</span><h3>{place.name}</h3><p>{place.distance < 1 ? `${Math.round(place.distance * 1000)} m` : `${place.distance.toFixed(1)} km`} away{place.address ? ` · ${place.address}` : ''}</p></div><a className="btn-secondary" href={`https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}`} target={openTarget} rel="noopener noreferrer">Directions</a></article>)}</div>}</section>}
    <p className="nearby-note">Map data © <a href="https://www.openstreetmap.org/copyright" target={openTarget} rel="noopener noreferrer">OpenStreetMap contributors</a>; search provided by Photon. Confirm availability and address before visiting.</p>
  </div></Layout>;
}
