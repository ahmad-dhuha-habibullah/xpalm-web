import React, { useState } from 'react';

export function BrandLogo({ size = 28, className = '', badge = false }) {
  const [imgFailed, setImgFailed] = useState(false);
  const wrapperClass = badge
    ? 'inline-flex items-center justify-center bg-white rounded-md p-1 shadow-sm border border-slate-200/80 shrink-0'
    : 'inline-flex items-center justify-center shrink-0';

  if (imgFailed) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 36 36"
        className={`shrink-0 ${className}`}
        aria-label="ClimSmart XPalm Studio"
      >
        <rect width="36" height="36" rx="5" fill="#1d5415" />
        <path d="M18 30V14" stroke="#bbf7d0" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M18 14C13 9 7 10 5 14" stroke="#4ade80" strokeWidth="2" strokeLinecap="round" fill="none" />
        <path d="M18 14C23 9 29 10 31 14" stroke="#4ade80" strokeWidth="2" strokeLinecap="round" fill="none" />
        <path d="M18 12C14 6 9 6 7 9" stroke="#86efac" strokeWidth="2" strokeLinecap="round" fill="none" />
        <path d="M18 12C22 6 27 6 29 9" stroke="#86efac" strokeWidth="2" strokeLinecap="round" fill="none" />
        <circle cx="15" cy="18" r="2.6" fill="#ea580c" />
        <circle cx="21" cy="18" r="2.6" fill="#ea580c" />
      </svg>
    );
  }

  return (
    <span className={`${wrapperClass} ${className}`}>
      <img
        src="/clim-smart-op-logo.png"
        alt="ClimSmart XPalm Studio"
        width={size}
        height={size}
        onError={() => setImgFailed(true)}
        className="object-contain shrink-0"
      />
    </span>
  );
}
