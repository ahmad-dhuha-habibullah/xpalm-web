import React, { useState } from 'react';
import { SegoeIcon } from './SegoeIcon';

export function ErrorToastDrawer({ error, onClose, onJumpToLocation, onAutoFix }) {
  const [copied, setCopied] = useState(false);

  if (!error) return null;

  const handleCopy = () => {
    const report = JSON.stringify(error, null, 2);
    navigator.clipboard?.writeText(report);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed bottom-10 right-4 z-50 w-full max-w-md bg-[#fff8f6] border border-red-600 shadow-2xl rounded-md overflow-hidden">
      <div className="bg-red-700 text-white px-3.5 py-2.5 flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <SegoeIcon name="AlertTriangle" className="text-base text-amber-300" />
          <span>{error.title || 'Diagnostic Error'}</span>
          {error.code && (
            <span className="font-mono text-[13px] bg-red-900/70 px-1.5 py-0.5 rounded">
              {error.code}
            </span>
          )}
        </div>
        <button onClick={onClose} className="hover:bg-red-800 rounded p-1" title="Dismiss">
          <SegoeIcon name="X" className="text-sm" />
        </button>
      </div>

      <div className="p-3.5 space-y-2.5 text-[13px]">
        <p className="text-slate-900 font-medium leading-snug">{error.message}</p>
        {error.hint && (
          <p className="text-slate-700 bg-red-50 border border-red-200 rounded px-2.5 py-2">
            <span className="font-semibold text-red-800">Hint: </span>
            {error.hint}
          </p>
        )}

        {error.location && (
          <div className="text-[13px] font-mono text-slate-600 flex flex-wrap gap-2">
            {error.location.tab && <span className="bg-slate-200 px-2 py-0.5 rounded">Tab: {error.location.tab}</span>}
            {error.location.field && <span className="bg-slate-200 px-2 py-0.5 rounded">Col/Field: {error.location.field}</span>}
            {error.location.row_index !== undefined && (
              <span className="bg-slate-200 px-2 py-0.5 rounded">Row: {error.location.row_index + 1}</span>
            )}
            {error.location.date && <span className="bg-slate-200 px-2 py-0.5 rounded">Date: {error.location.date}</span>}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {error.location && (
            <button
              onClick={() => onJumpToLocation?.(error.location)}
              className="ws-btn px-3 py-1.5 text-[13px] font-semibold text-red-800 flex items-center gap-1.5"
            >
              <SegoeIcon name="Crosshair" className="text-sm" />
              Jump to Error Location
            </button>
          )}
          {error.auto_fix && (
            <button
              onClick={() => onAutoFix?.(error.auto_fix, error.location)}
              className="ws-btn-orange px-3 py-1.5 text-[13px] font-semibold flex items-center gap-1.5"
            >
              <SegoeIcon name="Wrench" className="text-sm" />
              {error.auto_fix.label || '1-Click Auto-Fix'}
            </button>
          )}
          <button
            onClick={handleCopy}
            className="ws-btn px-2.5 py-1.5 text-[13px] text-slate-700 flex items-center gap-1.5 ml-auto"
          >
            <SegoeIcon name={copied ? 'Check' : 'Copy'} className={`text-sm ${copied ? 'text-green-700' : ''}`} />
            {copied ? 'Copied' : 'Copy Report'}
          </button>
        </div>
      </div>
    </div>
  );
}
