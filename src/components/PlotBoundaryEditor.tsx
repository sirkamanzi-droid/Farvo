import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, CheckCircle2, LocateFixed, MapPin, Play, RotateCcw, Save, StopCircle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  closePolygonRing,
  polygonAreaSquareMetres,
  polygonCentroid,
  haversineMetres,
  trackDistanceMetres,
  validatePlotRing,
  type GpsPoint,
} from '../utils/plotGeometry';

type Props = {
  plotId: string;
  farmId: string;
  userId: string;
  center: [number, number];
  initialBoundary: { type: 'Polygon'; coordinates: number[][][] } | null;
  validationStatus: 'unverified' | 'valid' | 'needs_review';
  onSaved: () => void;
};

type CaptureMode = 'walk' | 'point';

function formatArea(squareMetres: number): string {
  const acres = squareMetres / 4046.8564224;
  return acres < 1 ? acres.toFixed(3) + ' acres' : acres.toFixed(2) + ' acres';
}

function formatDistance(metres: number): string {
  return metres >= 1000 ? (metres / 1000).toFixed(2) + ' km' : Math.round(metres) + ' m';
}

export default function PlotBoundaryEditor({ plotId, farmId, userId, initialBoundary, validationStatus, onSaved }: Props) {
  const [mode, setMode] = useState<CaptureMode>('walk');
  const [points, setPoints] = useState<GpsPoint[]>([]);
  const pointsRef = useRef<GpsPoint[]>([]);
  const watchIdRef = useRef<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastAccuracy, setLastAccuracy] = useState<number | null>(null);
  const [approximateAcres, setApproximateAcres] = useState('');
  const [pointLocation, setPointLocation] = useState<GpsPoint | null>(null);
  const [locatingPoint, setLocatingPoint] = useState(false);
  const [interrupted, setInterrupted] = useState(false);

  const updatePoints = (next: GpsPoint[]) => {
    pointsRef.current = next;
    setPoints(next);
  };

  const stopWatch = () => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setRecording(false);
  };

  useEffect(() => () => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) navigator.geolocation.clearWatch(watchIdRef.current);
  }, []);

  useEffect(() => {
    if (!recording) return;
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (watchIdRef.current !== null) navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
        setRecording(false);
        setPaused(false);
        updatePoints([]);
        setInterrupted(true);
        setError('GPS capture stopped because Omulimi was no longer active. Start a fresh walk while keeping this screen open.');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [recording]);

  const distance = useMemo(() => trackDistanceMetres(points), [points]);
  const averageAccuracy = useMemo(() => points.length
    ? points.reduce((sum, point) => sum + point.accuracy, 0) / points.length
    : null, [points]);
  const ring = useMemo(() => closePolygonRing(points), [points]);
  const closureGap = points.length >= 2 ? haversineMetres(points[0], points[points.length - 1]) : 0;
  const maximumClosureGap = averageAccuracy === null ? 20 : Math.max(20, Math.min(40, averageAccuracy * 2));
  const ringError = points.length >= 3
    ? closureGap > maximumClosureGap
      ? 'Walk back near your starting point before stopping. The GPS track currently ends ' + Math.round(closureGap) + ' m from the start.'
      : validatePlotRing(ring)
    : null;
  const areaSquareMetres = points.length >= 3 && !ringError ? polygonAreaSquareMetres(ring) : null;
  const tracePath = useMemo(() => {
    if (!points.length) return '';
    const longitudes = points.map(point => point.longitude);
    const latitudes = points.map(point => point.latitude);
    const minLon = Math.min(...longitudes), maxLon = Math.max(...longitudes);
    const minLat = Math.min(...latitudes), maxLat = Math.max(...latitudes);
    const width = Math.max(0.000001, maxLon - minLon), height = Math.max(0.000001, maxLat - minLat);
    return points.map((point, index) => {
      const x = 15 + ((point.longitude - minLon) / width) * 270;
      const y = 125 - ((point.latitude - minLat) / height) * 110;
      return (index ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
  }, [points]);
  const isExistingBoundary = Boolean(initialBoundary);

  const startWalk = (resume = false) => {
    setError('');
    setNotice('');
    setInterrupted(false);
    setPaused(false);
    if (!resume) updatePoints([]);
    setLastAccuracy(null);
    if (!navigator.geolocation) {
      setError('This device or browser does not provide GPS location. You can try again in a supported browser.');
      return;
    }
    if (!navigator.onLine) {
      setError('Connect to the internet before recording a plot boundary.');
      return;
    }
    setRecording(true);
    watchIdRef.current = navigator.geolocation.watchPosition(position => {
      const accuracy = position.coords.accuracy;
      setLastAccuracy(accuracy);
      if (!Number.isFinite(accuracy) || accuracy > 50) return;
      const nextPoint: GpsPoint = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy,
        timestamp: position.timestamp || Date.now(),
      };
      const current = pointsRef.current;
      if (current.length) {
        const previous = current[current.length - 1];
        const elapsedSeconds = Math.max(0.1, (nextPoint.timestamp - previous.timestamp) / 1000);
        const moved = Math.hypot(
          (nextPoint.latitude - previous.latitude) * 111320,
          (nextPoint.longitude - previous.longitude) * 111320 * Math.cos(nextPoint.latitude * Math.PI / 180),
        );
        if (moved < Math.max(2, Math.min(8, accuracy * 0.25))) return;
        if (moved > Math.max(20, elapsedSeconds * 12)) return;
        if (current.length >= 1000) {
          stopWatch();
          setError('This walk has reached the maximum number of GPS points. Stop and save this boundary.');
          return;
        }
      }
      updatePoints([...current, nextPoint]);
    }, cause => {
      stopWatch();
      const message = cause.code === 1
        ? 'Location permission was denied. Allow location access for Omulimi and try again.'
        : cause.code === 2
          ? 'Your device could not get a GPS fix. Move to a more open area and try again.'
          : 'GPS is taking too long. Check location settings and try again.';
      setError(message);
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  };

  const pauseWalk = () => {
    stopWatch();
    setPaused(true);
    setNotice('Walk paused. Resume from the same place to avoid a gap in the boundary.');
  };

  const stopWalk = () => {
    stopWatch();
    setPaused(false);
    setNotice('Walk stopped. Review the GPS trace and save it when ready.');
  };

  const locatePointNow = () => {
    setError('');
    setNotice('');
    if (!navigator.geolocation) {
      setError('This device or browser does not provide GPS location.');
      return;
    }
    if (!navigator.onLine) {
      setError('Connect to the internet before saving a plot location.');
      return;
    }
    setLocatingPoint(true);
    navigator.geolocation.getCurrentPosition(position => {
      if (!Number.isFinite(position.coords.accuracy) || position.coords.accuracy > 50) {
        setError('GPS accuracy is too low right now. Move to a more open area and try again.');
        setLocatingPoint(false);
        return;
      }
      setPointLocation({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        timestamp: position.timestamp || Date.now(),
      });
      setLocatingPoint(false);
    }, cause => {
      setLocatingPoint(false);
      setError(cause.code === 1
        ? 'Allow location access to capture this plot location.'
        : 'Could not get a GPS location. Move to an open area and try again.');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  };

  const saveWalk = async () => {
    if (saving || recording || paused || points.length < 3 || ringError || !areaSquareMetres) return;
    if (!navigator.onLine) {
      setError('You are offline. Connect to the internet to save this boundary to Omulimi.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const centre = polygonCentroid(ring);
      const capturedAt = new Date().toISOString();
      const { error: updateError } = await supabase.from('farm_plots').update({
        boundary_geojson: { type: 'Polygon', coordinates: [ring] },
        boundary_status: 'mapped',
        mapping_method: 'gps_walk',
        centroid_latitude: centre.latitude,
        centroid_longitude: centre.longitude,
        centroid_source: 'gps_walk',
        centroid_accuracy_m: averageAccuracy,
        area_source: 'gps_polygon',
        boundary_captured_at: capturedAt,
        boundary_point_count: points.length,
        boundary_mean_accuracy_m: averageAccuracy,
      }).eq('id', plotId).eq('farm_id', farmId).eq('user_id', userId);
      if (updateError) throw updateError;
      setNotice('GPS boundary saved to this plot.');
      updatePoints([]);
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this GPS boundary. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const savePoint = async () => {
    const acres = Number(approximateAcres);
    if (saving || !pointLocation) return;
    if (!Number.isFinite(acres) || acres <= 0 || acres > 24710.5) {
      setError('Enter an approximate area greater than zero and within the supported range.');
      return;
    }
    if (!navigator.onLine) {
      setError('You are offline. Connect to the internet to save this plot to Omulimi.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { error: updateError } = await supabase.from('farm_plots').update({
        boundary_geojson: null,
        boundary_status: 'needs_boundary',
        mapping_method: 'point',
        centroid_latitude: pointLocation.latitude,
        centroid_longitude: pointLocation.longitude,
        centroid_source: 'phone_gps',
        centroid_accuracy_m: pointLocation.accuracy,
        area_acres: acres,
        area_hectares: acres * 0.40468564224,
        area_source: 'farmer_reported',
        boundary_captured_at: pointLocation.timestamp ? new Date(pointLocation.timestamp).toISOString() : new Date().toISOString(),
        boundary_point_count: 1,
        boundary_mean_accuracy_m: pointLocation.accuracy,
      }).eq('id', plotId).eq('farm_id', farmId).eq('user_id', userId);
      if (updateError) throw updateError;
      setNotice('Approximate plot location and area saved. You can record the full boundary later.');
      setPointLocation(null);
      setApproximateAcres('');
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this plot location. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-3 w-full min-w-0 overflow-hidden rounded-xl border border-[#dce5d7] bg-white p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#1d2d27]">{validationStatus === 'needs_review' ? 'Older boundary needs review' : isExistingBoundary ? 'GPS plot boundary saved' : 'Register this plot location'}</p>
          <p className="mt-1 text-[11px] leading-5 text-[#66746b]">
            {isExistingBoundary
              ? 'Your saved outline is preserved. You can record a fresh GPS walk to replace it.'
              : 'Walk around the field for a measured outline, or save a GPS point and approximate area.'}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-[#e7eddf] px-2 py-1 text-[10px] font-semibold text-[#285b40]">GPS only</span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-[#f4f7f1] p-1">
        <button type="button" onClick={() => { stopWatch(); setMode('walk'); setPaused(false); setError(''); }} className={mode === 'walk' ? 'rounded-lg bg-white px-2 py-2.5 text-xs font-semibold text-[#174432] shadow-sm' : 'rounded-lg px-2 py-2.5 text-xs font-medium text-[#66746b]'}>Walk boundary</button>
        <button type="button" onClick={() => { stopWatch(); setMode('point'); setPaused(false); setError(''); }} className={mode === 'point' ? 'rounded-lg bg-white px-2 py-2.5 text-xs font-semibold text-[#174432] shadow-sm' : 'rounded-lg px-2 py-2.5 text-xs font-medium text-[#66746b]'}>Approximate area</button>
      </div>

      {mode === 'walk' ? (
        <div className="mt-3 space-y-3">
          <div className="rounded-xl bg-[#f4f7f1] p-3">
            <p className="text-xs font-semibold text-[#174432]">Walk around your farm and return near where you started.</p>
            <p className="mt-1 text-[11px] leading-5 text-[#66746b]">Keep Omulimi open while walking. GPS recording stops if you leave this screen. Internet is needed to save.</p>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-[#e6dcc8] p-2">
              <p className="text-[10px] text-[#879188]">Distance</p>
              <p className="mt-1 text-sm font-semibold text-[#174432]">{formatDistance(distance)}</p>
            </div>
            <div className="rounded-lg border border-[#e6dcc8] p-2">
              <p className="text-[10px] text-[#879188]">GPS points</p>
              <p className="mt-1 text-sm font-semibold text-[#174432]">{points.length}</p>
            </div>
            <div className="rounded-lg border border-[#e6dcc8] p-2">
              <p className="text-[10px] text-[#879188]">Accuracy</p>
              <p className="mt-1 text-sm font-semibold text-[#174432]">{lastAccuracy === null ? '—' : '±' + Math.round(lastAccuracy) + ' m'}</p>
            </div>
          </div>
          <div className="rounded-xl border border-dashed border-[#b9cbb8] bg-[#fafcf8] p-3">
            {points.length ? (
              <>
                <div className="flex items-center gap-2 text-xs font-semibold text-[#174432]"><Activity className="h-4 w-4"/>GPS trace recorded</div>
                <svg viewBox="0 0 300 140" role="img" aria-label="GPS path trace" className="mt-2 h-32 w-full rounded-lg bg-white">
                  <path d={tracePath} fill="none" stroke="#27845b" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
                  
                </svg>
                <p className="mt-2 text-[10px] text-[#66746b]">GPS path from the positions recorded during this walk. No map or satellite imagery is used.</p>
              </>
            ) : (
              <div className="py-3 text-center">
                <LocateFixed className="mx-auto h-6 w-6 text-[#66856f]"/>
                <p className="mt-2 text-xs font-medium text-[#52645a]">{recording ? 'Waiting for accurate GPS positions…' : 'Your GPS trace will appear here.'}</p>
              </div>
            )}
          </div>
          {averageAccuracy !== null && <p className="text-[10px] text-[#66746b]">Average recorded GPS accuracy: approximately ±{Math.round(averageAccuracy)} m. This is a phone estimate, not survey-grade measurement.</p>}
          {ringError && points.length >= 3 && <p className="rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800">{ringError}</p>}
          {areaSquareMetres !== null && <div className="rounded-lg bg-[#e7eddf] p-3"><p className="text-[10px] font-semibold uppercase tracking-wide text-[#56715f]">Estimated plot area</p><p className="mt-1 text-lg font-semibold text-[#174432]">{formatArea(areaSquareMetres)}</p><p className="text-[10px] text-[#66746b]">{(areaSquareMetres / 10000).toFixed(3)} hectares · calculated from the GPS outline</p></div>}
          <div className="grid grid-cols-2 gap-2">
            {recording ? (
              <button type="button" onClick={pauseWalk} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#8b6531] px-3 py-3 text-xs font-semibold text-white">Pause walk</button>
            ) : paused ? (
              <button type="button" onClick={() => startWalk(true)} disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#174432] px-3 py-3 text-xs font-semibold text-white disabled:opacity-50"><Play className="h-4 w-4"/>Resume walk</button>
            ) : (
              <button type="button" onClick={() => startWalk(false)} disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#174432] px-3 py-3 text-xs font-semibold text-white disabled:opacity-50"><Play className="h-4 w-4"/>{points.length ? 'Start new walk' : 'Start walking'}</button>
            )}
            {(recording || paused) ? (
              <button type="button" onClick={stopWalk} className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#dce5d7] px-3 py-3 text-xs font-semibold text-[#52645a]"><StopCircle className="h-4 w-4"/>Stop walk</button>
            ) : (
              <button type="button" onClick={() => updatePoints(pointsRef.current.slice(0, -1))} disabled={saving || points.length === 0} className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#dce5d7] px-3 py-3 text-xs font-semibold text-[#52645a] disabled:opacity-50">Undo last point</button>
            )}
            <button type="button" onClick={() => { stopWatch(); setPaused(false); updatePoints([]); setError(''); setNotice(''); setInterrupted(false); }} disabled={saving || (!points.length && !recording && !paused)} className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#dce5d7] px-3 py-3 text-xs font-semibold text-[#52645a] disabled:opacity-50"><RotateCcw className="h-4 w-4"/>Start over</button>
          </div>
          {points.length >= 3 && !recording && !paused && !ringError && <button type="button" onClick={() => void saveWalk()} disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#174432] px-3 py-3 text-xs font-semibold text-white disabled:opacity-50"><Save className="h-4 w-4"/>{saving ? 'Saving boundary…' : 'Save GPS boundary'}</button>}
          {interrupted && <p className="text-[10px] text-[#8b6531]">The interrupted track was discarded to avoid saving a boundary with a missing section.</p>}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="rounded-xl bg-[#f4f7f1] p-3">
            <p className="text-xs font-semibold text-[#174432]">Save a location and approximate acreage</p>
            <p className="mt-1 text-[11px] leading-5 text-[#66746b]">Stand inside this plot and capture its GPS position. Enter the area you estimate. This does not create a boundary.</p>
          </div>
          <button type="button" onClick={locatePointNow} disabled={locatingPoint || saving} className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#c6d4c0] bg-white px-3 py-3 text-xs font-semibold text-[#285b40] disabled:opacity-50"><MapPin className="h-4 w-4"/>{locatingPoint ? 'Getting GPS location…' : pointLocation ? 'Refresh GPS location' : 'Get plot GPS location'}</button>
          {pointLocation && <div className="rounded-lg bg-[#f4f7f1] p-3"><p className="text-xs font-semibold text-[#174432]">GPS position captured</p><p className="mt-1 text-[11px] text-[#66746b]">Accuracy estimate ±{Math.round(pointLocation.accuracy)} m · {new Date(pointLocation.timestamp).toLocaleTimeString()}</p></div>}
          <label className="block text-xs font-semibold text-[#52645a]">Approximate plot area (acres)</label>
          <input inputMode="decimal" type="number" min="0.01" max="24710.5" step="0.01" value={approximateAcres} onChange={event => setApproximateAcres(event.target.value)} placeholder="e.g. 1.5" className="w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm text-[#1d2d27]"/>
          <button type="button" onClick={() => void savePoint()} disabled={saving || locatingPoint || !pointLocation || !approximateAcres.trim()} className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#174432] px-3 py-3 text-xs font-semibold text-white disabled:opacity-50"><CheckCircle2 className="h-4 w-4"/>{saving ? 'Saving…' : 'Save approximate plot'}</button>
          <p className="text-[10px] leading-4 text-[#879188]">The location comes from your phone. The acreage is your estimate and will be labelled approximate until a GPS boundary is recorded.</p>
        </div>
      )}

      {notice && <p role="status" className="mt-3 rounded-lg bg-[#e7eddf] p-2 text-[11px] text-[#285b40]">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2 text-[11px] text-rose-700">{error}</p>}
      {isExistingBoundary && <p className="mt-3 text-[10px] leading-4 text-[#879188]">Your previously saved boundary is kept until a new GPS boundary is successfully saved.</p>}
    </section>
  );
}
