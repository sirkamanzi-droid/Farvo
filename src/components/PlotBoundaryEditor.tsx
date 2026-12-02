import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Pencil, Save, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

declare global {
  interface Window {
    maplibregl?: any;
    terraDraw?: any;
    terraDrawMaplibreGlAdapter?: any;
  }
}

type PolygonGeometry = { type: 'Polygon'; coordinates: number[][][] };
type Props = {
  plotId: string;
  farmId: string;
  userId: string;
  center: [number, number];
  initialBoundary: PolygonGeometry | null;
  validationStatus: 'unverified' | 'valid' | 'needs_review';
  onSaved: () => void;
};

const LIBRARIES = [
  { key: 'maplibre', url: 'https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.js' },
  { key: 'terra-draw', url: 'https://unpkg.com/terra-draw@1.31.1/dist/terra-draw.umd.js' },
  { key: 'terra-draw-adapter', url: 'https://unpkg.com/terra-draw-maplibre-gl-adapter@1.3.0/dist/terra-draw-maplibre-gl-adapter.umd.js' },
];

let librariesPromise: Promise<void> | null = null;
function loadMapLibraries(): Promise<void> {
  if (window.maplibregl && window.terraDraw && window.terraDrawMaplibreGlAdapter) return Promise.resolve();
  if (librariesPromise) return librariesPromise;
  librariesPromise = new Promise<void>((resolve, reject) => {
    if (!document.querySelector('link[data-omulimi-maplibre]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/maplibre-gl@5.6.0/dist/maplibre-gl.css';
      link.dataset.omulimiMaplibre = 'true';
      document.head.appendChild(link);
    }
    const loadAt = (index: number) => {
      if (index >= LIBRARIES.length) {
        if (window.maplibregl && window.terraDraw && window.terraDrawMaplibreGlAdapter) resolve();
        else reject(new Error('The mapping tools did not initialise correctly.'));
        return;
      }
      const item = LIBRARIES[index];
      const existing = document.querySelector<HTMLScriptElement>(`script[data-omulimi-${item.key}]`);
      if (existing?.dataset.loaded === 'true') return loadAt(index + 1);
      const script = existing || document.createElement('script');
      script.src = item.url;
      script.async = true;
      script.dataset[`omulimi${item.key.replace(/(^|-)([a-z])/g, (_m, _h, letter) => letter.toUpperCase())}`] = 'true';
      script.dataset.loaded = 'false';
      script.onload = () => { script.dataset.loaded = 'true'; loadAt(index + 1); };
      script.onerror = () => { script.remove(); reject(new Error('The mapping tools could not load. Check your internet connection and try again.')); };
      if (!existing) document.head.appendChild(script);
      else if (existing.dataset.loaded !== 'true') {
        existing.addEventListener('load', () => { existing.dataset.loaded = 'true'; loadAt(index + 1); }, { once: true });
        existing.addEventListener('error', () => reject(new Error('The mapping tools could not load.')), { once: true });
      }
    };
    loadAt(0);
  }).catch(error => {
    librariesPromise = null;
    throw error;
  });
  return librariesPromise;
}

const arcgisApiKey = import.meta.env.VITE_ARCGIS_API_KEY;

function buildSatelliteStyle() {
  if (!arcgisApiKey) {
    throw new Error('Satellite imagery is not configured yet. Add the ArcGIS API key to the production environment.');
  }
  return {
    version: 8,
    sources: {
      satellite: {
        type: 'raster',
        tiles: [
          `https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/beta/arcgis/imagery/static/tile/{z}/{y}/{x}?token=${encodeURIComponent(arcgisApiKey)}`,
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: '<a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Powered by Esri</a> · Esri World Imagery and data providers',
      },
    },
    layers: [{ id: 'satellite', type: 'raster', source: 'satellite' }],
  };
}

function isSelfIntersecting(ring: number[][]): boolean {
  const points = ring.slice(0, -1);
  const orient = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const intersects = (a: number[], b: number[], c: number[], d: number[]) => {
    const o1 = orient(a, b, c), o2 = orient(a, b, d);
    const o3 = orient(c, d, a), o4 = orient(c, d, b);
    return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
      ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
  };
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    for (let j = i + 1; j < points.length; j++) {
      if (j === i || j === (i + 1) % points.length || (j + 1) % points.length === i) continue;
      if (intersects(a, b, points[j], points[(j + 1) % points.length])) return true;
    }
  }
  return false;
}

function polygonAreaSquareMetres(ring: number[][]): number {
  const radians = Math.PI / 180;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[i + 1];
    sum += (lon2 - lon1) * radians * (2 + Math.sin(lat1 * radians) + Math.sin(lat2 * radians));
  }
  return Math.abs(sum * 6371008.8 * 6371008.8 / 2);
}

function polygonFeature(snapshot: any[]): any | null {
  return snapshot.find(item => item?.properties?.mode === 'polygon' && item?.geometry?.type === 'Polygon') || null;
}

export default function PlotBoundaryEditor({ plotId, farmId, userId, center, initialBoundary, validationStatus, onSaved }: Props) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const drawRef = useRef<any>(null);
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<'polygon' | 'select'>('polygon');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [areaSqM, setAreaSqM] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let map: any;
    if (!expanded || !mapElement.current) return;
    loadMapLibraries().then(() => {
      if (disposed || !mapElement.current) return;
      const maplibregl = window.maplibregl;
      map = new maplibregl.Map({
        container: mapElement.current,
        style: buildSatelliteStyle(),
        center: [center[1], center[0]],
        zoom: 16,
        maxZoom: 21,
        attributionControl: true,
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      mapRef.current = map;
      map.once('load', () => {
        if (disposed) return;
        const { TerraDraw, TerraDrawPolygonMode, TerraDrawSelectMode } = window.terraDraw;
        const { TerraDrawMapLibreGLAdapter } = window.terraDrawMaplibreGlAdapter;
        const editable = { feature: { draggable: true, coordinates: { midpoints: true, draggable: true, deletable: true } } };
        const draw = new TerraDraw({
          adapter: new TerraDrawMapLibreGLAdapter({ map }),
          modes: [
            new TerraDrawPolygonMode(),
            new TerraDrawSelectMode({ flags: { polygon: editable } }),
          ],
        });
        draw.start();
        if (initialBoundary) {
          draw.addFeatures([{
            id: 'saved-plot-boundary',
            type: 'Feature',
            properties: { mode: 'polygon' },
            geometry: initialBoundary,
          }]);
          draw.setMode('select');
          setMode('select');
          setAreaSqM(polygonAreaSquareMetres(initialBoundary.coordinates[0]));
          const ring = initialBoundary.coordinates[0];
          if (ring.length > 1) {
            const bounds = new maplibregl.LngLatBounds();
            ring.forEach(([longitude, latitude]) => bounds.extend([longitude, latitude]));
            map.fitBounds(bounds, { padding: 48, maxZoom: 18, duration: 0 });
          }
        } else {
          draw.setMode('polygon');
          setMode('polygon');
        }
        drawRef.current = draw;
        setReady(true);
      });
    }).catch(cause => {
      if (!disposed) setError(cause instanceof Error ? cause.message : 'The map could not load.');
    });
    return () => {
      disposed = true;
      drawRef.current?.stop();
      drawRef.current = null;
      if (map) map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [expanded, center[0], center[1], initialBoundary]);

  useEffect(() => {
    if (!expanded || !mapRef.current) return;
    const timer = window.setTimeout(() => mapRef.current?.resize(), 120);
    return () => window.clearTimeout(timer);
  }, [expanded]);

  const changeMode = (next: 'polygon' | 'select') => {
    drawRef.current?.setMode(next);
    setMode(next);
    setError('');
  };

  const saveBoundary = async () => {
    if (saving || !drawRef.current) return;
    setSaving(true);
    setError('');
    try {
      const feature = polygonFeature(drawRef.current.getSnapshot());
      if (!feature) throw new Error('Draw a plot boundary before saving.');
      const coordinates = feature.geometry.coordinates;
      if (coordinates.length !== 1 || !Array.isArray(coordinates[0]) || coordinates[0].length < 4) {
        throw new Error('A plot boundary must be one polygon with at least three corners.');
      }
      const ring = coordinates[0] as number[][];
      if (!ring.every(point => Array.isArray(point) && point.length >= 2 &&
        Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
        point[0] >= -180 && point[0] <= 180 && point[1] >= -90 && point[1] <= 90)) {
        throw new Error('The boundary contains an invalid map coordinate.');
      }
      const first = ring[0], last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new Error('The boundary is not closed. Finish the polygon and try again.');
      }
      if (isSelfIntersecting(ring)) throw new Error('This boundary crosses itself. Edit the corners and try again.');
      const squareMetres = polygonAreaSquareMetres(ring);
      if (!Number.isFinite(squareMetres) || squareMetres < 25 || squareMetres > 100000000) {
        throw new Error('This plot area is outside the supported range. Check the boundary corners.');
      }
      const points = ring.slice(0, -1);
      const centroidLongitude = points.reduce((sum, point) => sum + point[0], 0) / points.length;
      const centroidLatitude = points.reduce((sum, point) => sum + point[1], 0) / points.length;
      const { error: updateError } = await supabase.from('farm_plots').update({
        boundary_geojson: feature.geometry,
        boundary_status: 'mapped',
        mapping_method: 'manual_draw',
        centroid_latitude: centroidLatitude,
        centroid_longitude: centroidLongitude,
        centroid_source: 'manual_draw',
        centroid_accuracy_m: null,
        area_acres: squareMetres / 4046.8564224,
        area_hectares: squareMetres / 10000,
      }).eq('id', plotId).eq('farm_id', farmId).eq('user_id', userId);
      if (updateError) throw updateError;
      setAreaSqM(squareMetres);
      setExpanded(false);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this plot boundary.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-3 w-full min-w-0 max-w-full overflow-hidden rounded-xl border border-[#dce5d7] bg-white p-3">
      {!expanded ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#1d2d27]">{validationStatus === 'needs_review' ? 'Plot boundary needs review' : initialBoundary ? 'Plot boundary saved' : 'Map this plot'}</p>
            <p className="mt-0.5 text-[10px] text-[#66746b]">
              {initialBoundary
                ? validationStatus === 'needs_review' ? 'This older outline crosses itself. Adjust the corners or redraw it to validate.' : areaSqM !== null ? `Area: ${(areaSqM / 10000).toFixed(2)} ha · edit boundary anytime` : 'Saved polygon · edit boundary anytime'
                : 'Draw around the plot on the map to calculate its area.'}
            </p>
          </div>
          <button type="button" onClick={() => setExpanded(true)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#174432] px-3 py-2 text-[11px] font-semibold text-white">
            {initialBoundary ? <Pencil className="h-3.5 w-3.5"/> : <MapPin className="h-3.5 w-3.5"/>}
            {validationStatus === 'needs_review' ? 'Review boundary' : initialBoundary ? 'Edit boundary' : 'Map plot'}
          </button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[#1d2d27]">{validationStatus === 'needs_review' ? 'Fix your plot outline' : initialBoundary ? 'Edit your plot outline' : 'Mark your plot on the map'}</p>
              <p className="text-xs text-[#66746b]">Move the map until your field is visible, then mark its edges.</p>
            </div>
            <button type="button" onClick={() => setExpanded(false)} aria-label="Close map" className="rounded-lg p-2 text-[#66746b]"><X className="h-4 w-4"/></button>
          </div>
          <div ref={mapElement} className="h-[clamp(260px,42svh,420px)] min-h-[260px] w-full max-w-full overflow-hidden rounded-xl bg-[#e7eddf]" />
          {!ready && !error && <p className="mt-2 rounded-lg bg-[#f4f7f1] p-3 text-xs text-[#66746b]">Getting your map ready…</p>}
          {ready && (
            <div className="mt-3 rounded-xl bg-[#f4f7f1] p-3">
              <p className="text-xs font-semibold text-[#174432]">{mode === 'polygon' ? 'Step 1 · Mark the field edges' : 'Step 2 · Adjust the outline'}</p>
              <p className="mt-1 text-xs leading-5 text-[#52645a]">{mode === 'polygon' ? 'Tap once at each corner of your field, moving around the edge in order. Finish by tapping your starting point.' : 'Tap the outline, then drag its corner points to the right places. You can move the map with one finger.'}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => changeMode('polygon')} className={mode === 'polygon' ? 'rounded-lg bg-[#174432] px-3 py-2.5 text-xs font-semibold text-white' : 'rounded-lg border border-[#cbd8ca] bg-white px-3 py-2.5 text-xs font-semibold text-[#285b40]'}>Mark edges</button>
                <button type="button" onClick={() => changeMode('select')} className={mode === 'select' ? 'rounded-lg bg-[#174432] px-3 py-2.5 text-xs font-semibold text-white' : 'rounded-lg border border-[#cbd8ca] bg-white px-3 py-2.5 text-xs font-semibold text-[#285b40]'}>Adjust corners</button>
                <button type="button" onClick={() => { drawRef.current?.clear(); setAreaSqM(null); changeMode('polygon'); }} className="rounded-lg px-3 py-2.5 text-xs font-medium text-[#8a5141]">Start over</button>
              </div>
            </div>
          )}
          {areaSqM !== null && <div className="mt-3 rounded-xl border border-[#dce5d7] p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-[#66746b]">Estimated plot size</p><p className="mt-1 text-lg font-semibold text-[#174432]">{(areaSqM / 10000).toFixed(3)} hectares</p><p className="text-xs text-[#66746b]">{(areaSqM / 4046.8564224).toFixed(3)} acres</p></div>}
          <p className="mt-2 text-[10px] leading-4 text-[#879188]">This is an estimate from the outline you draw. For greater accuracy, record the field edge with GPS.</p>
          {error && <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{error}</p>}
          <div className="mt-3 flex min-w-0 gap-2">
            <button type="button" onClick={() => setExpanded(false)} disabled={saving} className="flex-1 rounded-lg border border-[#dce5d7] px-3 py-2.5 text-xs font-semibold text-[#52645a]">Cancel</button>
            <button type="button" onClick={() => void saveBoundary()} disabled={!ready || saving} className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#174432] px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50">
              <Save className="h-3.5 w-3.5"/>{saving ? 'Saving…' : 'Save plot outline'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
