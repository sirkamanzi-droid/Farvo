import React, { useEffect, useRef, useState } from 'react';
import { Layers, MapPin, Satellite } from 'lucide-react';
import type { BoundaryPoint } from '../utils/farmBoundary';

declare global {
  interface Window { L?: any }
}

type Props = {
  center: [number, number];
  selectedPoint: BoundaryPoint | null;
  points: BoundaryPoint[];
  drawing: boolean;
  onMapClick: (point: BoundaryPoint) => void;
};

const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const SATELLITE_2016_URL = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg';
const SATELLITE_2016_ATTRIBUTION = 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017)';
const TEST_LOCATIONS = {
  Rubaare: [-1.08389, 30.20167] as [number, number],
  Ntungamo: [-0.87944, 30.26417] as [number, number],
};

function loadLeaflet(): Promise<any> {
  if (window.L) return Promise.resolve(window.L);
  return new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-omulimi-leaflet]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = LEAFLET_CSS;
      link.dataset.omulimiLeaflet = 'true';
      document.head.appendChild(link);
    }
    const existing = document.querySelector<HTMLScriptElement>('script[data-omulimi-leaflet]');
    if (existing) {
      existing.addEventListener('load', () => window.L ? resolve(window.L) : reject(new Error('Map library did not load.')));
      existing.addEventListener('error', () => reject(new Error('Map library could not load.')));
      return;
    }
    const script = document.createElement('script');
    script.src = LEAFLET_JS;
    script.async = true;
    script.dataset.omulimiLeaflet = 'true';
    script.onload = () => window.L ? resolve(window.L) : reject(new Error('Map library did not load.'));
    script.onerror = () => reject(new Error('Map library could not load.'));
    document.head.appendChild(script);
  });
}

export default function FarmBoundaryMap({ center, selectedPoint, points, drawing, onMapClick }: Props) {
  const elementRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const drawingLayerRef = useRef<any>(null);
  const clickRef = useRef(onMapClick);
  const [mapError, setMapError] = useState('');
  const [ready, setReady] = useState(false);
  const [activeBaseLayer, setActiveBaseLayer] = useState('');
  const env = (import.meta as ImportMeta & { env: { VITE_SATELLITE_TILE_URL?: string; VITE_SATELLITE_ATTRIBUTION?: string; VITE_MAPTILER_API_KEY?: string; vite_maptiler_api_key?: string } }).env;
  const customSatelliteUrl = env.VITE_SATELLITE_TILE_URL;
  const customSatelliteAttribution = env.VITE_SATELLITE_ATTRIBUTION || 'Satellite imagery provider';
  const mapTilerKey = env.VITE_MAPTILER_API_KEY || env.vite_maptiler_api_key;

  useEffect(() => { clickRef.current = onMapClick; }, [onMapClick]);

  useEffect(() => {
    let disposed = false;
    let map: any;
    loadLeaflet().then(L => {
      if (disposed || !elementRef.current) return;
      map = L.map(elementRef.current, { zoomControl: false }).setView(center, 14);
      mapRef.current = map;
      L.control.zoom({ position: 'bottomright' }).addTo(map);

      const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      });
      const legacySatellite = L.tileLayer(customSatelliteUrl || SATELLITE_2016_URL, {
        maxZoom: 19,
        maxNativeZoom: customSatelliteUrl ? 18 : 14,
        attribution: customSatelliteUrl
          ? customSatelliteAttribution
          : '<a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH · modified Copernicus Sentinel data 2016 &amp; 2017',
      });
      const mapTilerSatellite = mapTilerKey
        ? L.tileLayer(`https://api.maptiler.com/tiles/satellite-v4/{z}/{x}/{y}.jpg?key=${encodeURIComponent(mapTilerKey)}`, {
            maxZoom: 20,
            maxNativeZoom: 19,
            attribution: '<a href="https://www.maptiler.com/">MapTiler</a> satellite imagery',
          })
        : null;

      const layers: Record<string, any> = {
        ...(mapTilerSatellite ? { 'MapTiler satellite (test)': mapTilerSatellite } : {}),
        'Older satellite imagery (2016–17)': legacySatellite,
        Streets: streets,
      };
      const initialSatellite = mapTilerSatellite || legacySatellite;
      initialSatellite.addTo(map);
      setActiveBaseLayer(mapTilerSatellite ? 'MapTiler satellite (test)' : 'Older satellite imagery (2016–17)');
      L.control.layers(layers, {}, { position: 'topright', collapsed: false }).addTo(map);
      map.on('baselayerchange', (event: any) => {
        const selected = Object.entries(layers).find(([, layer]) => layer === event.layer)?.[0] || 'Streets';
        setActiveBaseLayer(selected);
      });
      map.on('click', (event: any) => clickRef.current({
        latitude: event.latlng.lat,
        longitude: event.latlng.lng,
        accuracyM: -1,
        capturedAt: new Date().toISOString(),
      }));
      setReady(true);
      window.setTimeout(() => map.invalidateSize(), 100);
    }).catch(error => {
      if (!disposed) setMapError(error instanceof Error ? error.message : 'The map could not load.');
    });
    return () => {
      disposed = true;
      if (map) map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    mapRef.current.setView(center, mapRef.current.getZoom() < 10 ? 14 : mapRef.current.getZoom(), { animate: false });
  }, [center[0], center[1]]);

  useEffect(() => {
    const L = window.L;
    const map = mapRef.current;
    if (!L || !map) return;
    if (markerRef.current) markerRef.current.remove();
    if (selectedPoint) markerRef.current = L.marker([selectedPoint.latitude, selectedPoint.longitude]).addTo(map);
    if (drawingLayerRef.current) drawingLayerRef.current.remove();
    if (points.length >= 2) {
      const latlngs = points.map(point => [point.latitude, point.longitude]);
      drawingLayerRef.current = points.length >= 3
        ? L.polygon(latlngs, { color: '#d7a442', weight: 3, fillColor: '#719579', fillOpacity: 0.22 })
        : L.polyline(latlngs, { color: '#d7a442', weight: 3, dashArray: '6 6' });
      drawingLayerRef.current.addTo(map);
    }
  }, [selectedPoint, points]);

  const jumpToTestLocation = (name: keyof typeof TEST_LOCATIONS) => {
    mapRef.current?.setView(TEST_LOCATIONS[name], 16, { animate: true });
  };

  const isLegacyImagery = activeBaseLayer.includes('2016–17');
  const isSatelliteLayer = activeBaseLayer.toLowerCase().includes('satellite');

  return <section className="overflow-hidden rounded-2xl border border-[#e6dcc8] bg-white">
    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#faf7ef] px-3 py-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-[#1d2d27]">
        {isSatelliteLayer ? <Satellite className="h-4 w-4 text-[#285b40]"/> : <Layers className="h-4 w-4 text-[#285b40]"/>}
        Satellite imagery test
      </div>
      <span className="text-[10px] font-medium text-[#66746b]">{activeBaseLayer || 'Loading imagery…'}</span>
    </div>
    <div className="flex items-center gap-2 border-b border-[#eee6d8] bg-white px-3 py-2">
      <span className="mr-auto text-[10px] font-semibold uppercase tracking-wide text-[#879188]">Test area</span>
      <button type="button" onClick={() => jumpToTestLocation('Rubaare')} className="rounded-lg border border-[#d9e2d4] px-3 py-1.5 text-[11px] font-semibold text-[#285b40]">Rubaare</button>
      <button type="button" onClick={() => jumpToTestLocation('Ntungamo')} className="rounded-lg border border-[#d9e2d4] px-3 py-1.5 text-[11px] font-semibold text-[#285b40]">Ntungamo</button>
    </div>
    <div ref={elementRef} className="h-[300px] w-full bg-[#e7eddf]" aria-label="Interactive farm satellite imagery comparison map"/>
    {mapError && <p role="alert" className="px-3 py-2 text-xs text-rose-700">{mapError}</p>}
    {isLegacyImagery && <p className="px-3 py-2 text-[11px] leading-5 text-[#66746b]">This is the older 2016–17, approximately 10 m mosaic. Use it only as a comparison layer; it may not reflect current farm conditions.</p>}
    {!mapTilerKey && <p className="px-3 py-2 text-[11px] leading-5 text-[#8b6531]">MapTiler test layer is ready but needs a restricted API key. Add <code>VITE_MAPTILER_API_KEY</code> or <code>vite_maptiler_api_key</code> to the Vercel environment to enable it. The older imagery remains available meanwhile.</p>}
    {ready && <p className="flex items-center gap-1 px-3 pb-3 text-[11px] text-[#66746b]"><MapPin className="h-3 w-3"/> {drawing ? 'Tap the map to add boundary corners.' : 'Tap the map to set the plot location.'}</p>}
  </section>;
}
