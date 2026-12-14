import React from 'react';
import { motion } from 'motion/react';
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
  return <nav aria-label="Main navigation" className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/[0.08] bg-[#0B1A13]/95 px-3 pt-2.5 pb-[max(env(safe-area-inset-bottom),10px)] text-white backdrop-blur-md">
    <div className="mx-auto grid max-w-[430px] grid-cols-4 items-center">
      {TABS.map(tab => {
        const selected = active === tab.id;
        const Icon = tab.icon;
        return <motion.button whileTap={{scale:0.96}} key={tab.id} type="button" onClick={()=>onChange(tab.id)} aria-current={selected?'page':undefined} className={'flex min-w-0 flex-col items-center justify-center gap-1 py-0.5 '+(selected?'text-[#34A853]':'text-[#A3B899]')}>
          <Icon className="h-5 w-5" strokeWidth={selected?2.2:1.75}/>
          <span className={'text-[11px] font-medium '+(selected?'text-[#34A853]':'text-[#A3B899]')}>{tab.label}</span>
          {selected && <motion.span layoutId="nav-active-dot" className="h-1 w-1 rounded-full bg-[#34A853]" transition={{type:'spring',stiffness:400,damping:32}} />}
        </motion.button>;
      })}
    </div>
  </nav>;
}
