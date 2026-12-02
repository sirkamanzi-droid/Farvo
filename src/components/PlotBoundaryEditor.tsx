import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { TerraDraw, TerraDrawPolygonMode, TerraDrawSelectMode } from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import area from '@turf/area';
import booleanValid from '@turf/boolean-valid';
import type { Feature, Polygon } from 'geojson';
import { MapPin, Pencil, Save, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Props = {
  plotId: string;
  farmId: string;
  userId: string;
  center: [number, number];
  initialBoundary: Polygon | null;
  onSaved: () => void;
};

const mapStyle: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '&copy; OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

function polygonFromSnapshot(snapshot: any[]): Feature<Polygon> | null {
  const feature = snapshot.find(item => item?.properties?.mode === 'polygon' && item?.geometry?.type === 'Polygon');
  if (!feature) return null;
  return feature as Feature<Polygon>;
}

export default function PlotBoundaryEditor({ plotId, farmId, userId, center, initialBoundary, onSaved }: Props) {
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<'polygon' | 'select'>('polygon');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [areaSqM, setAreaSqM] = useState<number | null>(null);

  useEffect(() => {
    if (!expanded || !mapElement.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: mapElement.current,
      style: mapStyle,
      center: [center[1], center[0]],
      zoom: 16,
      maxZoom: 21,
      attributionControl: true,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapRef.current = map;

    map.once('load', () => {
      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new TerraDrawPolygonMode(),
          new TerraDrawSelectMode({ flags: { polygon: { feature: { draggable: true, coordinates: { midpoints: true, draggable: true, deletable: true } } } } }),
        ],
      });
      draw.start();
      if (initialBoundary) {
        draw.addFeatures([{
          id: 'saved-plot-boundary',
          type: 'Feature',
          properties: { mode: 'polygon' },
          geometry: initialBoundary,
        } as any]);
        draw.setMode('select');
        setMode('select');
        try {
          const existing = { type: 'Feature', properties: {}, geometry: initialBoundary } as Feature<Polygon>;
          setAreaSqM(area(existing));
        } catch { setAreaSqM(null); }
      } else {
        draw.setMode('polygon');
      }
      drawRef.current = draw;
      setReady(true);
    });

    return () => {
      drawRef.current?.stop();
      drawRef.current = null;
      map.remove();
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
      const feature = polygonFromSnapshot(drawRef.current.getSnapshot() as any[]);
      if (!feature) throw new Error('Draw a plot boundary before saving.');
      const coordinates = feature.geometry.coordinates;
      if (coordinates.length !== 1 || coordinates[0].length < 4) {
        throw new Error('A plot boundary must be one closed polygon with at least three corners.');
      }
      const ring = coordinates[0];
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) {
        throw new Error('The boundary is not closed. Finish the polygon and try again.');
      }
      if (!booleanValid(feature)) {
        throw new Error('This boundary crosses itself or has invalid geometry. Edit the corners and try again.');
      }
      const squareMetres = area(feature);
      if (!Number.isFinite(squareMetres) || squareMetres <= 0) {
        throw new Error('We could not calculate this plot area. Adjust the boundary and try again.');
      }
      const longitudes = ring.slice(0, -1).map(point => point[0]);
      const latitudes = ring.slice(0, -1).map(point => point[1]);
      const centroidLongitude = longitudes.reduce((sum, value) => sum + value, 0) / longitudes.length;
      const centroidLatitude = latitudes.reduce((sum, value) => sum + value, 0) / latitudes.length;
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
    <section className="mt-3 rounded-xl border border-[#dce5d7] bg-white p-3">
      {!expanded ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#1d2d27]">{initialBoundary ? 'Plot boundary saved' : 'Map this plot'}</p>
            <p className="mt-0.5 text-[10px] text-[#66746b]">
              {initialBoundary
                ? areaSqM !== null ? `Area: ${(areaSqM / 10000).toFixed(2)} ha · edit boundary anytime` : 'Saved polygon · edit boundary anytime'
                : 'Draw around the plot on the map to calculate its area.'}
            </p>
          </div>
          <button type="button" onClick={() => setExpanded(true)} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#174432] px-3 py-2 text-[11px] font-semibold text-white">
            {initialBoundary ? <Pencil className="h-3.5 w-3.5"/> : <MapPin className="h-3.5 w-3.5"/>}
            {initialBoundary ? 'Edit boundary' : 'Map plot'}
          </button>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-[#1d2d27]">Draw your plot boundary</p>
              <p className="text-[10px] text-[#66746b]">Tap the map to add corners. Select a boundary to move its corners.</p>
            </div>
            <button type="button" onClick={() => setExpanded(false)} aria-label="Close map" className="rounded-lg p-2 text-[#66746b]"><X className="h-4 w-4"/></button>
          </div>
          <div ref={mapElement} className="h-[340px] w-full overflow-hidden rounded-xl bg-[#e7eddf]" />
          {!ready && <p className="mt-2 text-xs text-[#66746b]">Loading map…</p>}
          {ready && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => changeMode('polygon')} className={mode === 'polygon' ? 'rounded-lg bg-[#174432] px-3 py-2 text-[11px] font-semibold text-white' : 'rounded-lg border border-[#dce5d7] px-3 py-2 text-[11px] text-[#285b40]'}>Draw boundary</button>
              <button type="button" onClick={() => changeMode('select')} className={mode === 'select' ? 'rounded-lg bg-[#174432] px-3 py-2 text-[11px] font-semibold text-white' : 'rounded-lg border border-[#dce5d7] px-3 py-2 text-[11px] text-[#285b40]'}>Edit corners</button>
              <button type="button" onClick={() => { drawRef.current?.clear(); setAreaSqM(null); changeMode('polygon'); }} className="rounded-lg border border-[#dce5d7] px-3 py-2 text-[11px] text-[#66746b]">Clear and redraw</button>
            </div>
          )}
          {areaSqM !== null && <p className="mt-2 text-xs font-medium text-[#285b40]">Calculated area: {(areaSqM / 10000).toFixed(3)} hectares · {(areaSqM / 4046.8564224).toFixed(3)} acres</p>}
          <p className="mt-2 text-[10px] leading-4 text-[#879188]">Map-drawn boundaries are estimates. For more precise boundaries, walk the plot perimeter with GPS. Satellite pixels are 10m; they do not guarantee 10m boundary accuracy.</p>
          {error && <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setExpanded(false)} disabled={saving} className="flex-1 rounded-lg border border-[#dce5d7] px-3 py-2.5 text-xs font-semibold text-[#52645a]">Cancel</button>
            <button type="button" onClick={() => void saveBoundary()} disabled={!ready || saving} className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#174432] px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50">
              <Save className="h-3.5 w-3.5"/>{saving ? 'Saving…' : 'Save boundary'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
