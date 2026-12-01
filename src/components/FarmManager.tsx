import { ArrowLeft, CheckCircle2, MapPin, Pencil, Plus, Sprout } from 'lucide-react';
import type { Farm } from '../types';

type Props = {
  farms: Farm[];
  activeFarmId: string | null;
  savedNotice?: string;
  onAdd: () => void;
  onEdit: (farm: Farm) => void;
  onClose: () => void;
};

export default function FarmManager({ farms, activeFarmId, savedNotice, onAdd, onEdit, onClose }: Props) {
  return (
    <div className="fixed inset-0 z-40 overflow-y-auto bg-[#f1ebdc]">
      <div className="mx-auto min-h-full w-full max-w-2xl px-4 py-6 sm:px-6">
        <header className="mb-6 flex items-center gap-3">
          <button type="button" onClick={onClose} aria-label="Back" className="rounded-full border border-[#e6dcc8] bg-[#faf7ef] p-2 text-[#285b40]">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Omulimi · Farm profiles</p>
            <h1 className="text-2xl font-semibold text-[#1d2d27]">Manage Your Farms</h1>
            <p className="mt-1 text-sm text-[#66746b]">Your saved farms, each with its own details and plots.</p>
          </div>
        </header>

        {savedNotice && (
          <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-[#cbdcc8] bg-[#e7eddf] px-4 py-3 text-sm font-medium text-[#285b40]">
            <CheckCircle2 className="h-5 w-5 shrink-0" /> {savedNotice}
          </div>
        )}

        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#1d2d27]">Saved farms</h2>
            <p className="text-xs text-[#718074]">{farms.length} {farms.length === 1 ? 'farm' : 'farms'} registered</p>
          </div>
          <button type="button" onClick={onAdd} className="inline-flex items-center gap-2 rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white">
            <Plus className="h-4 w-4" /> Add Farm
          </button>
        </div>

        <div className="space-y-3">
          {farms.map((farm) => {
            const location = [farm.village, farm.parish, farm.subcounty, farm.district.name].filter(Boolean).join(' · ');
            const isActive = farm.id === activeFarmId;
            return (
              <button
                key={farm.id}
                type="button"
                onClick={() => onEdit(farm)}
                className={`block w-full rounded-2xl border p-4 text-left transition-colors ${isActive ? 'border-[#8da88e] bg-[#f7f7ed]' : 'border-[#e6dcc8] bg-[#faf7ef]'}`}
                aria-label={`Open ${farm.label} to edit`}
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]">
                    <Sprout className="h-5 w-5 text-[#285b40]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-base font-semibold text-[#1d2d27]">{farm.label}</span>
                      {isActive && <span className="rounded-full bg-[#e7eddf] px-2 py-0.5 text-[10px] font-semibold text-[#285b40]">Selected</span>}
                    </span>
                    <span className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-[#66746b]">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {location || 'Location not recorded'}
                    </span>
                    <span className="mt-2 block text-xs text-[#52645a]">Main crop: {farm.crop}</span>
                  </span>
                  <span className="mt-1 flex shrink-0 items-center gap-1 text-xs font-semibold text-[#285b40]">
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <p className="mt-5 rounded-xl bg-[#eae4d7] px-4 py-3 text-xs leading-5 text-[#66746b]">
          Open a saved farm to review or edit its details. Its plots and crop records stay connected to that farm.
        </p>
      </div>
    </div>
  );
}
