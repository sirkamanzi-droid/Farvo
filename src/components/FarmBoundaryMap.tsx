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
  const env = (import.meta as ImportMeta & { env: { VITE_SATELLITE_TILE_URL?: string; VITE_SATELLITE_ATTRIBUTION?: string } }).env;
  const satelliteUrl = env.VITE_SATELLITE_TILE_URL;
  const satelliteAttribution = env.VITE_SATELLITE_ATTRIBUTION || 'Satellite imagery provider';

  useEffect(() => { clickRef.current = onMapClick; }, [onMapClick]);

  useEffect(() => {
    let disposed = false;
    let map: any;
    loadLeaflet().then(L => {
      if (disposed || !elementRef.current) return;
      map = L.map(elementRef.current, { zoomControl: false }).setView(center, 17);
      mapRef.current = map;
      L.control.zoom({ position: 'bottomright' }).addTo(map);
      const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      });
      const layers: Record<string, any> = { Streets: streets };
      if (satelliteUrl) {
        const satellite = L.tileLayer(satelliteUrl, { maxZoom: 20, attribution: satelliteAttribution }).addTo(map);
        layers['Satellite imagery'] = satellite;
      } else {
        streets.addTo(map);
      }
      L.control.layers(layers, {}, { position: 'topright', collapsed: true }).addTo(map);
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
    mapRef.current.setView(center, mapRef.current.getZoom() < 14 ? 17 : mapRef.current.getZoom(), { animate: false });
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

  return <section className="overflow-hidden rounded-2xl border border-[#e6dcc8] bg-white">
    <div className="flex items-center justify-between gap-3 bg-[#faf7ef] px-3 py-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-[#1d2d27]">
        {satelliteUrl ? <Satellite className="h-4 w-4 text-[#285b40]"/> : <Layers className="h-4 w-4 text-[#285b40]"/>}
        Farm map
      </div>
      <span className="text-[10px] font-medium text-[#66746b]">{satelliteUrl ? 'Satellite available' : 'Street map'}</span>
    </div>
    <div ref={elementRef} className="h-[300px] w-full bg-[#e7eddf]" aria-label="Interactive farm map"/>
    {mapError && <p role="alert" className="px-3 py-2 text-xs text-rose-700">{mapError}</p>}
    {!satelliteUrl && <p className="px-3 py-2 text-[11px] leading-5 text-[#66746b]">Satellite imagery needs a licensed imagery provider. The map is ready for boundary drawing; no unlicensed imagery is used.</p>}
    {ready && <p className="flex items-center gap-1 px-3 pb-3 text-[11px] text-[#66746b]"><MapPin className="h-3 w-3"/> {drawing ? 'Tap the map to add boundary corners.' : 'Tap the map to set the plot location.'}</p>}
  </section>;
}
