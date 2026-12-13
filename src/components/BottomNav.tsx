import React from 'react';
import { Home, Sprout, BrainCircuit, Bell } from 'lucide-react';

export type Tab = 'home' | 'farm' | 'intelligence' | 'updates' | 'weather' | 'disease' | 'kato' | 'account';

interface BottomNavProps { active: Tab; onChange: (tab: Tab) => void; }

const TABS: {id: 'home' | 'farm' | 'intelligence' | 'updates'; label: string; icon: React.ElementType}[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'farm', label: 'My Farm', icon: Sprout },
  { id: 'intelligence', label: 'Intelligence', icon: BrainCircuit },
  { id: 'updates', label: 'Updates', icon: Bell },
];

export default function BottomNav({ active, onChange }: BottomNavProps) {
  return <nav aria-label="Main navigation" className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-[#091a13]/95 px-2 pt-2 pb-[max(env(safe-area-inset-bottom),10px)] text-white shadow-[0_-12px_36px_rgba(0,0,0,.28)] backdrop-blur-2xl">
    <div className="mx-auto flex max-w-3xl items-center justify-around">
      {TABS.map(tab => {
        const selected = active === tab.id || (tab.id === 'intelligence' && (active === 'weather' || active === 'disease'));
        const Icon = tab.icon;
        return <button key={tab.id} type="button" onClick={() => onChange(tab.id)} aria-current={selected ? 'page' : undefined} className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl px-1 py-1 transition ${selected ? 'text-[#b5e58c]' : 'text-[#81998b] hover:text-white'}`}>
          <span className={`flex h-8 w-11 items-center justify-center rounded-xl ${selected ? 'bg-[#244b32]' : 'bg-transparent'}`}><Icon className="h-[19px] w-[19px]" strokeWidth={selected ? 2.3 : 1.8}/></span>
          <span className={`text-[10px] font-semibold tracking-[0.01em] ${selected ? 'text-[#d8efc8]' : 'text-[#9aafa2]'}`}>{tab.label}</span>
        </button>;
      })}
    </div>
  </nav>;
}
