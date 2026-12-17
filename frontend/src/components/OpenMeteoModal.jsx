import React, { useState, useEffect } from 'react';
import { X, CloudDownload, KeyRound, Eye, EyeOff, MapPin, Calendar, Layers, CheckCircle2 } from 'lucide-react';

const STORAGE_KEY = 'climsmart_openmeteo_config_v1';

export default function OpenMeteoModal({
  isOpen,
  onClose,
  activeBlock,
  onFetchSubmit,
  isFetching = false,
}) {
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [elevation, setElevation] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [datasetModel, setDatasetModel] = useState('best_match');
  const [timezone, setTimezone] = useState('auto');
  const [fetchMode, setFetchMode] = useState('replace');
  const [normalizeRh, setNormalizeRh] = useState(true);
  const [apiKey, setApiKey] = useState('');
  const [rememberKey, setRememberKey] = useState(true);
  const [showKey, setShowKey] = useState(false);

  // Load saved API key and preferences on mount
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (saved.apiKey) setApiKey(saved.apiKey);
      if (saved.datasetModel) setDatasetModel(saved.datasetModel);
      if (saved.timezone) setTimezone(saved.timezone);
      if (typeof saved.normalizeRh === 'boolean') setNormalizeRh(saved.normalizeRh);
      if (typeof saved.rememberKey === 'boolean') setRememberKey(saved.rememberKey);
    } catch (_) {
      // Ignore localStorage parse errors
    }
  }, []);

  // Sync coordinates and date range from active block whenever modal opens
  useEffect(() => {
    if (!isOpen || !activeBlock) return;
    setLatitude(activeBlock.latitude ?? activeBlock.lat ?? '');
    setLongitude(activeBlock.longitude ?? activeBlock.lon ?? '');
    setElevation(activeBlock.altitude ?? activeBlock.elevation ?? '');
    setStartDate(activeBlock.sim_start || activeBlock.planting_date || '2012-01-01');
    setEndDate(activeBlock.sim_end || new Date().toISOString().slice(0, 10));
  }, [isOpen, activeBlock]);

  if (!isOpen) return null;

  const isCommercial = apiKey.trim().length > 0;

  const handleSubmit = (e) => {
    e.preventDefault();
    const cleanKey = apiKey.trim();
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          apiKey: rememberKey ? cleanKey : '',
          datasetModel,
          timezone,
          normalizeRh,
          rememberKey,
        })
      );
    } catch (_) {
      // Ignore storage quota errors
    }

    onFetchSubmit({
      block_id: activeBlock?.id || '',
      latitude: Number(latitude),
      longitude: Number(longitude),
      elevation: elevation !== '' ? Number(elevation) : null,
      start_date: startDate,
      end_date: endDate,
      model: datasetModel,
      timezone,
      mode: fetchMode,
      normalize_rh: normalizeRh,
      api_key: cleanKey,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
      <div className="w-full max-w-xl bg-white border border-slate-300 rounded-lg shadow-xl overflow-hidden text-slate-900">
        {/* Modal Header */}
        <div className="px-4 py-3 bg-[#f8faf8] border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded bg-orange-50 border border-orange-200 flex items-center justify-center text-[#E05A11]">
              <CloudDownload className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Open-Meteo Weather & Reanalysis Fetch</h2>
              <p className="text-[11px] text-slate-500">
                Configure historical archive / forecast parameters and optional commercial API credentials
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-800"
            title="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Configuration Form */}
        <form onSubmit={handleSubmit} className="p-4 space-y-4 text-xs">
          {/* Section 1: Site Coordinates */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#1B5E20]" />
                <span>Target Coordinates</span>
              </span>
              {activeBlock && (
                <span className="font-mono text-[11px] text-slate-500">
                  Block: {activeBlock.code || activeBlock.name}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Latitude (deg)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={latitude}
                  onChange={(e) => setLatitude(e.target.value)}
                  placeholder="e.g. 0.4521"
                  className="w-full px-2 py-1.5 font-mono bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Longitude (deg)</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={longitude}
                  onChange={(e) => setLongitude(e.target.value)}
                  placeholder="e.g. 101.8542"
                  className="w-full px-2 py-1.5 font-mono bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Elevation (m a.s.l.)</label>
                <input
                  type="number"
                  step="any"
                  value={elevation}
                  onChange={(e) => setElevation(e.target.value)}
                  placeholder="Auto DEM"
                  className="w-full px-2 py-1.5 font-mono bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Date Window & Dataset Model */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#1B5E20]" />
                <span>Start Date</span>
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-2 py-1.5 font-mono bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#1B5E20]" />
                <span>End Date</span>
              </label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-2 py-1.5 font-mono bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Layers className="w-3.5 h-3.5 text-[#1B5E20]" />
                <span>Reanalysis / NWP Model</span>
              </label>
              <select
                value={datasetModel}
                onChange={(e) => setDatasetModel(e.target.value)}
                className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
              >
                <option value="best_match">Best Match (Seamless Archive + Forecast)</option>
                <option value="era5_land">ERA5-Land (9 km Hourly Reanalysis)</option>
                <option value="era5">ERA5 (25 km Global Reanalysis)</option>
                <option value="ecmwf_ifs">ECMWF IFS HRES (9 km)</option>
                <option value="era5_seamless">ERA5 Seamless</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">Timezone & Table Mode</label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
                >
                  <option value="auto">Auto (Local)</option>
                  <option value="Asia/Jakarta">Asia/Jakarta (WIB)</option>
                  <option value="UTC">UTC</option>
                </select>
                <select
                  value={fetchMode}
                  onChange={(e) => setFetchMode(e.target.value)}
                  className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded focus:border-[#1B5E20] focus:outline-none"
                >
                  <option value="replace">Replace Table</option>
                  <option value="merge">Merge / Append</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 3: Paid Commercial API Key (Optional) */}
          <div className="bg-amber-50/60 border border-amber-200 rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-800 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[#E05A11]" />
                <span>Open-Meteo Paid API Key (Optional)</span>
              </label>
              <span
                className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                  isCommercial
                    ? 'bg-emerald-100 text-[#1B5E20] border-emerald-300 font-semibold'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                {isCommercial ? 'Commercial Endpoint (customer-api)' : 'Free Tier (api.open-meteo.com)'}
              </span>
            </div>

            <div className="relative flex items-center">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Leave blank for free non-commercial tier, or paste commercial apikey..."
                className="w-full pr-9 pl-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded focus:border-[#E05A11] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                className="absolute right-2 text-slate-400 hover:text-slate-700"
                title={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-600">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberKey}
                  onChange={(e) => setRememberKey(e.target.checked)}
                  className="rounded text-[#1B5E20]"
                />
                <span>Save key in this browser</span>
              </label>

              <label className="flex items-center gap-1.5 cursor-pointer font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={normalizeRh}
                  onChange={(e) => setNormalizeRh(e.target.checked)}
                  className="rounded text-[#1B5E20]"
                />
                <span className="flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-[#1B5E20]" />
                  <span>Scale Rh to [0, 1] for XPalm.jl</span>
                </span>
              </label>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isFetching}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isFetching}
              className="px-4 py-1.5 text-xs font-semibold bg-[#E05A11] hover:bg-orange-700 disabled:opacity-60 text-white rounded flex items-center gap-1.5"
            >
              <CloudDownload className="w-3.5 h-3.5" />
              <span>{isFetching ? 'Fetching Weather...' : 'Fetch Weather Data'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
