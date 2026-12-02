import { useState } from 'react';
import { ArrowLeft, CheckCircle2, MapPin, Pencil, Plus, Sprout } from 'lucide-react';
import type { Farm } from '../types';

type Props = {
  farms: Farm[]; activeFarmId: string | null; savedNotice?: string;
  onAdd: () => void; onEdit: (farm: Farm) => void; onSelectFarm: (farm: Farm) => void; onClose: () => void;
};

export default function FarmManager({ farms, activeFarmId, savedNotice, onAdd, onEdit, onSelectFarm, onClose }: Props) {
  const [openedFarmId, setOpenedFarmId] = useState<string | null>(null);
  const openedFarm = farms.find(farm => farm.id === openedFarmId) ?? null;
  const locationFor = (farm: Farm) => [farm.subcounty, farm.district.name].filter(Boolean).join(' · ');
  return <div className="fixed inset-0 z-40 overflow-y-auto bg-[#f1ebdc]">
    <div className="mx-auto min-h-full w-full max-w-2xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex items-center gap-3">
        <button type="button" onClick={openedFarm ? () => setOpenedFarmId(null) : onClose} aria-label={openedFarm ? 'Back to farms' : 'Close farm management'} className="rounded-full border border-[#e6dcc8] bg-[#faf7ef] p-2 text-[#285b40]"><ArrowLeft className="h-5 w-5"/></button>
        <div className="min-w-0"><p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Omulimi · Farm management</p><h1 className="text-2xl font-semibold text-[#1d2d27]">{openedFarm ? openedFarm.label : 'Manage Your Farms'}</h1><p className="mt-1 text-sm text-[#66746b]">{openedFarm ? 'Farm details and crops.' : 'Manage each farm and its information.'}</p></div>
      </header>
      {savedNotice && !openedFarm && <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-[#cbdcc8] bg-[#e7eddf] px-4 py-3 text-sm font-medium text-[#285b40]"><CheckCircle2 className="h-5 w-5 shrink-0"/>{savedNotice}</div>}
      {!openedFarm ? <>
        <div className="mb-4 flex items-center justify-between"><div><h2 className="text-base font-semibold text-[#1d2d27]">Saved farms</h2><p className="text-xs text-[#718074]">{farms.length} {farms.length === 1 ? 'farm' : 'farms'} registered</p></div><button type="button" onClick={onAdd} className="inline-flex items-center gap-2 rounded-xl bg-[#174432] px-4 py-3 text-sm font-semibold text-white"><Plus className="h-4 w-4"/>Add Farm</button></div>
        <div className="space-y-3">{farms.map(farm => <button key={farm.id} type="button" onClick={() => { setOpenedFarmId(farm.id); onSelectFarm(farm); }} className={`block w-full rounded-2xl border p-4 text-left transition-colors ${farm.id === activeFarmId ? 'border-[#8da88e] bg-[#f7f7ed]' : 'border-[#e6dcc8] bg-[#faf7ef]'}`}>
          <span className="flex items-start gap-3"><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]"><Sprout className="h-5 w-5 text-[#285b40]"/></span><span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="truncate text-base font-semibold text-[#1d2d27]">{farm.label}</span>{farm.id === activeFarmId && <span className="rounded-full bg-[#e7eddf] px-2 py-0.5 text-[10px] font-semibold text-[#285b40]">Selected</span>}</span><span className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-[#66746b]"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0"/>{locationFor(farm) || 'Location not recorded'}</span><span className="mt-2 block text-xs text-[#52645a]">Main crop: {farm.crop}{farm.farmSizeAcres ? ` · ${farm.farmSizeAcres} acres` : ''}</span>{farm.locationVerificationStatus === 'location_unverified' && <span className="mt-2 inline-flex rounded-full bg-[#f5ebd2] px-2.5 py-1 text-[10px] font-semibold text-[#8a6a35]">Location needs confirmation</span>}<span className="mt-2 block text-xs font-semibold text-[#285b40]">Open farm · Manage details</span></span></span>
        </button>)}{farms.length === 0 && <p className="rounded-xl bg-[#faf7ef] p-4 text-sm text-[#66746b]">No farms saved yet. Add your first farm to get started.</p>}</div>
      </> : <section className="mb-5 rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4"><div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#e7eddf]"><MapPin className="h-5 w-5 text-[#285b40]"/></span><div className="min-w-0 flex-1"><p className="text-[10px] font-semibold uppercase tracking-wide text-[#879188]">Farm information</p><p className="mt-1 text-sm font-semibold text-[#1d2d27]">{locationFor(openedFarm) || 'Location not recorded'}</p><p className="mt-1 text-xs text-[#66746b]">Main crop: {openedFarm.crop}{openedFarm.farmSizeAcres ? ` · ${openedFarm.farmSizeAcres} acres` : ''}</p>{openedFarm.locationVerificationStatus === 'location_unverified' && <p className="mt-2 rounded-lg bg-[#f5ebd2] px-3 py-2 text-xs text-[#8a6a35]">This location still needs confirmation by your cooperative. Weather currently uses the district centre.</p>}</div><button type="button" onClick={() => onEdit(openedFarm)} className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#c6d4c0] bg-white px-3 py-2 text-xs font-semibold text-[#285b40]"><Pencil className="h-3.5 w-3.5"/>Edit farm</button></div></section>}
    </div>
  </div>;
}
