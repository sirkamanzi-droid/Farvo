import React, { useState } from 'react';
import { supabase } from '../lib/supabase';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

type NdviPoint = {
  from: string | null;
  to: string | null;
  meanNdvi: number | null;
  standardDeviation: number | null;
  sampleCount: number | null;
  noDataCount: number | null;
  validPixelPercent: number | null;
};

type NdviResult = {
  plotId: string;
  plotName: string;
  source: string;
  index: string;
  spatialResolutionMetres: number;
  aggregationDays: number;
  cloudFilterPercent: number;
  cloudMaskResolutionMetres?: number;
  projection?: string;
  cached?: boolean;
  lastCheckedAt?: string;
  lastClearObservation?: { date: string; meanNdvi: number | null; validPixelPercent: number } | null;
  period: { from: string; to: string };
  series: NdviPoint[];
  interpretationNote: string;
};

function dateLabel(value: string | null) {
  if (!value) return 'Unknown';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Unknown'
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export default function PlotVegetationHistory({ plotId }: { plotId: string }) {
  const [result, setResult] = useState<NdviResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);

  const analyse = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    setExpanded(true);
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (sessionError || !token) throw new Error('Please sign in again to analyse this plot.');
      const response = await fetch('/api/sentinel-tile?mode=ndvi', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ plotId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Satellite analysis could not be completed.');
      setResult(payload as NdviResult);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Satellite analysis could not be completed.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const chartData = (result?.series || [])
    .filter(point => typeof point.meanNdvi === 'number' && Number.isFinite(point.meanNdvi))
    .map(point => ({
      date: dateLabel(point.from),
      meanNdvi: point.meanNdvi as number,
      observations: point.sampleCount,
      validPixelPercent: point.validPixelPercent,
    }));

  return (
    <section className="mt-3 rounded-xl border border-[#dce5d7] bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#1d2d27]">Satellite vegetation history</p>
          <p className="mt-0.5 text-[10px] text-[#66746b]">Sentinel-2 · plot-level NDVI trend</p>
        </div>
        <button
          type="button"
          onClick={() => void analyse()}
          disabled={loading}
          className="rounded-lg bg-[#174432] px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-60"
        >
          {loading ? 'Analysing…' : result ? 'Refresh analysis' : 'Analyse vegetation'}
        </button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{error}</p>}

      {loading && <p className="mt-3 text-xs text-[#66746b]">Checking available satellite observations for this mapped plot…</p>}

      {expanded && result && !loading && (
        <div className="mt-3">
          <div className="mb-2 rounded-lg bg-[#f5f7f1] p-3">
            <p className="text-[10px] text-[#66746b]">Last clear observation (at least 70% valid pixels)</p>
            <p className="mt-1 text-sm font-semibold text-[#1d2d27]">{result.lastClearObservation ? dateLabel(result.lastClearObservation.date) : 'No sufficiently clear observation yet'}</p>
            {result.lastClearObservation && <p className="mt-0.5 text-[10px] text-[#66746b]">Mean NDVI {typeof result.lastClearObservation.meanNdvi === 'number' ? result.lastClearObservation.meanNdvi.toFixed(3) : 'unavailable'} · {result.lastClearObservation.validPixelPercent.toFixed(1)}% valid pixels</p>}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-lg bg-[#f5f7f1] p-2">
              <p className="text-[10px] text-[#66746b]">Observations</p>
              <p className="mt-1 text-sm font-semibold text-[#1d2d27]">{chartData.length} periods</p>
            </div>
            <div className="rounded-lg bg-[#f5f7f1] p-2">
              <p className="text-[10px] text-[#66746b]">Resolution</p>
              <p className="mt-1 text-sm font-semibold text-[#1d2d27]">{result.spatialResolutionMetres} m</p>
            </div>
            <div className="rounded-lg bg-[#f5f7f1] p-2">
              <p className="text-[10px] text-[#66746b]">Cloud filter</p>
              <p className="mt-1 text-sm font-semibold text-[#1d2d27]">≤{result.cloudFilterPercent}%</p>
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="mt-3 h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e6dcc8" />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#66746b' }} />
                  <YAxis domain={[-1, 1]} tick={{ fontSize: 10, fill: '#66746b' }} width={36} />
                  <Tooltip
                    formatter={(value) => [typeof value === 'number' ? value.toFixed(3) : value, 'Mean NDVI']}
                    contentStyle={{ borderRadius: 10, borderColor: '#e6dcc8', fontSize: 11 }}
                  />
                  <Line type="monotone" dataKey="meanNdvi" stroke="#285b40" strokeWidth={2.5} dot={{ r: 3, fill: '#285b40' }} connectNulls={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="mt-3 rounded-lg bg-[#f5f7f1] p-3 text-xs text-[#66746b]">No usable vegetation observations were returned for this period. Cloud cover or missing satellite data may be responsible.</p>
          )}

          <p className="mt-2 text-[10px] leading-4 text-[#66746b]">{result.interpretationNote}</p>
          <p className="mt-1 text-[10px] text-[#879188]">Source: {result.source}. Values are 30-day averages. {result.projection || 'Projected UTM grid'} · cloud mask {result.cloudMaskResolutionMetres || 20}m. {result.cached ? 'Loaded from the 24-hour cache.' : 'Freshly checked.'}</p>
        </div>
      )}
    </section>
  );
}
