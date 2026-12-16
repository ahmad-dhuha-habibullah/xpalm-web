import React from 'react';
import { SegoeIcon } from './SegoeIcon';
import { BrandLogo } from './BrandLogo';

export function SplashOverlay({ stages, visible }) {
  if (!visible) return null;

  const doneCount = stages.filter((s) => s.status === 'done').length;
  const pct = Math.round((doneCount / stages.length) * 100);

  return (
    <div className="fixed inset-0 z-50 bg-[#1a2419]/75 backdrop-blur-[2px] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#f3f5f1] border-2 border-[#2d7a22] shadow-2xl rounded overflow-hidden">
        <div className="bg-gradient-to-r from-[#1d5415] via-[#2d7a22] to-[#1d5415] text-white px-4 py-3 flex items-center justify-between border-b border-[#164210]">
          <div className="flex items-center gap-3">
            <BrandLogo size={36} badge />
            <div className="font-semibold text-base tracking-tight">ClimSmart XPalm Studio</div>
          </div>
          <SegoeIcon name="Cpu" className="text-lg text-orange-300" />
        </div>

        <div className="p-5 space-y-3.5">
          <div className="text-[13px] font-semibold text-slate-600 uppercase tracking-wider">
            Workstation Initialization
          </div>

          <div className="space-y-2.5 bg-white border border-[#d5ddd3] rounded-md p-3.5">
            {stages.map((st, idx) => (
              <div key={st.id} className="flex items-center justify-between text-[13px]">
                <div className="flex items-center gap-2.5">
                  {st.status === 'done' ? (
                    <SegoeIcon name="CheckCircle2" className="text-base text-[#2d7a22]" />
                  ) : st.status === 'active' ? (
                    <SegoeIcon name="Loader2" className="text-base text-[#ea580c] animate-spin" />
                  ) : (
                    <SegoeIcon name="Circle" className="text-base text-slate-300" />
                  )}
                  <span className={st.status === 'pending' ? 'text-slate-400' : 'text-slate-800 font-medium'}>
                    {idx + 1}. {st.label}
                  </span>
                </div>
                <span className="font-mono text-[13px] text-slate-500">{st.detail || ''}</span>
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[13px] font-mono text-slate-600">
              <span>Boot Progress</span>
              <span>{pct}%</span>
            </div>
            <div className="w-full h-2.5 bg-[#d4d9d1] border border-[#aeb8aa] rounded-sm overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#2d7a22] to-[#ea580c] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
