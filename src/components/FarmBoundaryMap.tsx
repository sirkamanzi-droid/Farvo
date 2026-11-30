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
  const [activeBaseLayer, setActiveBaseLayer] = useState('Streets');
  const [sentinelStatus, setSentinelStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');

  useEffect(() => { clickRef.current = onMapClick; }, [onMapClick]);

  useEffect(() => {
    let disposed = false;
    let map: any;
    let sentinelLayer: any;
    loadLeaflet().then(L => {
      if (disposed || !elementRef.current) return;
      map = L.map(elementRef.current, { zoomControl: false, maxZoom: 19 }).setView(center, 14);
      mapRef.current = map;
      L.control.zoom({ position: 'bottomright' }).addTo(map);

      const streets = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      });
      sentinelLayer = L.tileLayer('/api/sentinel-tile?z={z}&x={x}&y={y}', {
        minZoom: 6,
        maxZoom: 19,
        maxNativeZoom: 12,
        tileSize: 256,
        attribution: '<a href="https://dataspace.copernicus.eu/">Copernicus Sentinel-2</a> · Contains modified Copernicus Sentinel data',
        crossOrigin: true,
      });
      const layers: Record<string, any> = {
        'Sentinel-2 satellite · 10 m': sentinelLayer,
        Streets: streets,
      };
      streets.addTo(map);
      L.control.layers(layers, {}, { position: 'topright', collapsed: false }).addTo(map);
      map.on('baselayerchange', (event: any) => {
        const selected = Object.entries(layers).find(([, layer]) => layer === event.layer)?.[0] || 'Streets';
        setActiveBaseLayer(selected);
        if (event.layer === sentinelLayer) {
          setSentinelStatus('loading');
          setMapError('');
        } else {
          setSentinelStatus('idle');
          setMapError('');
        }
      });
      sentinelLayer.on('tileload', () => {
        setSentinelStatus('ready');
        setMapError('');
      });
      sentinelLayer.on('tileerror', async () => {
        setSentinelStatus('error');
        setMapError('Sentinel-2 imagery is not configured or could not be loaded. Check the Copernicus credentials and try again.');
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

  const isSatelliteLayer = activeBaseLayer.toLowerCase().includes('satellite');

  return <section className="overflow-hidden rounded-2xl border border-[#e6dcc8] bg-white">
    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#faf7ef] px-3 py-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-[#1d2d27]">
        {isSatelliteLayer ? <Satellite className="h-4 w-4 text-[#285b40]"/> : <Layers className="h-4 w-4 text-[#285b40]"/>}
        National farm map
      </div>
      <span className="text-[10px] font-medium text-[#66746b]">{activeBaseLayer}</span>
    </div>
    <div ref={elementRef} className="h-[300px] w-full bg-[#e7eddf]" aria-label="Interactive farm mapping with national satellite imagery"/>
    {mapError && <p role="alert" className="px-3 py-2 text-xs text-amber-800">{mapError}</p>}
    {isSatelliteLayer && sentinelStatus === 'loading' && <p className="px-3 py-2 text-[11px] text-[#66746b]">Loading Sentinel-2 imagery…</p>}
    {isSatelliteLayer && sentinelStatus === 'ready' && <p className="px-3 py-2 text-[11px] text-[#66746b]">Sentinel-2 true-colour imagery · 10 m native resolution · imagery availability and cloud cover vary by date.</p>}
    {ready && <p className="flex items-center gap-1 px-3 pb-3 text-[11px] text-[#66746b]"><MapPin className="h-3 w-3"/> {drawing ? 'Tap the map to add boundary corners.' : 'Tap the map to set the plot location.'}</p>}
  </section>;
}
