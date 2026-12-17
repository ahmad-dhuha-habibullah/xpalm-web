import { API_BASE } from '../api';
import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  ScatterChart,
  Scatter,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine
} from 'recharts';
import { SegoeIcon } from './SegoeIcon';
import { inferParamMeta } from '../data/parameterCatalog';

export function ValidationCalibrationStudio({
  activeBlock,
  parameters,
  weather,
  results,
  observedRows = [],
  onSaveObserved,
  onApplyCalibratedParams,
  onCommitSnapshot,
  onApiError,
  queuedCalibParams = [],
  availableVars = {}
}) {
  const [subTab, setSubTab] = useState('calibration'); // 'calibration' | 'validation' | 'sensitivity' | 'factorial'

  // Calibration state
  const [targets, setTargets] = useState([{ scale: 'Scene', variable: 'lai' }]);
  const [objective, setObjective] = useState('nrmse');
  const [popSize, setPopSize] = useState(10);
  const [generations, setGenerations] = useState(8);
  const [paramSpecs, setParamSpecs] = useState(() => [
    { path: 'radiation.RUE', min: 2.5, max: 6.5 },
    { path: 'radiation.k', min: 0.35, max: 0.7 },
    { path: 'dimensions.leaf.leaf_area_mature_leaf', min: 7.0, max: 15.0 }
  ]);
  const [calibRunning, setCalibRunning] = useState(false);
  const [calibResult, setCalibResult] = useState(null);
  const [calibParityTarget, setCalibParityTarget] = useState('');
  const [addParamPath, setAddParamPath] = useState('');

  // Sensitivity state
  const [sensTargetScale, setSensTargetScale] = useState('Plant');
  const [sensTargetVar, setSensTargetVar] = useState('biomass_bunch_harvested');
  const [sensStat, setSensStat] = useState('last');
  const [sensSamples, setSensSamples] = useState(16);
  const [sensRunning, setSensRunning] = useState(false);
  const [sensResult, setSensResult] = useState(null);

  // Observed CSV import state
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');

  // Factorial state
  const [factScale, setFactScale] = useState('Plant');
  const [factVar, setFactVar] = useState('biomass_bunch_harvested');
  const [factPath, setFactPath] = useState('radiation.RUE');
  const [factVals, setFactVals] = useState('3.5, 4.8, 6.0');
  const [factRunning, setFactRunning] = useState(false);
  const [factResult, setFactResult] = useState(null);

  // Observed manual entry
  const [obsDate, setObsDate] = useState(activeBlock?.sim_start || '2012-06-01');
  const [obsScale, setObsScale] = useState('Scene');
  const [obsVar, setObsVar] = useState('lai');
  const [obsVal, setObsVal] = useState('3.5');

  // Flatten all numeric parameters for inline picker & current-value lookup
  const allParamOptions = useMemo(() => {
    const out = [];
    const walk = (obj, prefix = '') => {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        const p = prefix ? `${prefix}.${k}` : k;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
          walk(v, p);
        } else if (typeof v === 'number' && Number.isFinite(v)) {
          const meta = inferParamMeta(p, v);
          out.push({ path: p, value: v, meta });
        }
      }
    };
    walk(parameters);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }, [parameters]);

  const paramValueMap = useMemo(() => {
    const m = {};
    for (const o of allParamOptions) m[o.path] = o.value;
    return m;
  }, [allParamOptions]);

  const addParamSpec = (pathToAdd) => {
    const p = pathToAdd || addParamPath;
    if (!p) return;
    if (paramSpecs.some((s) => s.path === p)) return;
    const found = allParamOptions.find((o) => o.path === p);
    const val = found ? found.value : 1.0;
    const meta = found ? found.meta : inferParamMeta(p, val);
    let min = meta.min;
    let max = meta.max;
    if (!(Number.isFinite(min) && Number.isFinite(max) && min < max)) {
      const span = Math.max(Math.abs(val) * 0.35, 0.1);
      min = Number((val - span).toFixed(4));
      max = Number((val + span).toFixed(4));
    }
    setParamSpecs((prev) => [...prev, { path: p, min, max }]);
    setAddParamPath('');
  };

  const applyParamPreset = (presetKey) => {
    const candidates = {
      canopy: ['radiation.RUE', 'radiation.k', 'dimensions.leaf.leaf_area_mature_leaf', 'phyllochron'],
      water: ['water.field_capacity', 'water.wilting_point', 'water.soil_depth', 'water.k_c', 'ftsw'],
      yield: ['radiation.RUE', 'sex_ratio', 'abortion', 'bunch', 'respiration']
    }[presetKey] || [];
    const matched = [];
    for (const pat of candidates) {
      const hit = allParamOptions.find((o) => o.path === pat || o.path.toLowerCase().includes(pat.toLowerCase()));
      if (hit && !matched.some((m) => m.path === hit.path)) {
        const span = Math.max(Math.abs(hit.value) * 0.3, 0.05);
        const min = Number(Math.max(hit.meta.min, hit.value - span).toFixed(4));
        const max = Number(Math.min(hit.meta.max, hit.value + span).toFixed(4));
        matched.push({
          path: hit.path,
          min: min < max ? min : hit.meta.min,
          max: min < max ? max : hit.meta.max
        });
      }
    }
    if (matched.length >= 2) setParamSpecs(matched);
  };

  const autoSetBounds30 = (idx) => {
    setParamSpecs((prev) =>
      prev.map((sp, i) => {
        if (i !== idx) return sp;
        const cur = paramValueMap[sp.path];
        if (!Number.isFinite(cur)) return sp;
        const span = Math.max(Math.abs(cur) * 0.3, 0.05);
        return {
          ...sp,
          min: Number((cur - span).toFixed(4)),
          max: Number((cur + span).toFixed(4))
        };
      })
    );
  };

  const boundsValid = useMemo(
    () => paramSpecs.length > 0 && paramSpecs.every((s) => Number.isFinite(s.min) && Number.isFinite(s.max) && s.min < s.max),
    [paramSpecs]
  );

  // Merge queued parameters from Parameter Designer
  React.useEffect(() => {
    if (!queuedCalibParams.length) return;
    const latest = queuedCalibParams[queuedCalibParams.length - 1];
    setParamSpecs((prev) => {
      if (prev.some((p) => p.path === latest.path)) return prev;
      return [...prev, { path: latest.path, min: latest.min, max: latest.max }];
    });
  }, [queuedCalibParams]);

  const addObsRow = () => {
    const v = parseFloat(obsVal);
    if (!obsDate || !Number.isFinite(v)) return;
    const next = [...observedRows, { date: obsDate, scale: obsScale, variable: obsVar, value: v }];
    onSaveObserved?.(next);
  };

  const generateSampleObs = () => {
    const simRows = results?.[obsScale] || [];
    if (!simRows.length) return;
    const step = Math.max(1, Math.floor(simRows.length / 8));
    const synth = [];
    for (let i = step; i < simRows.length; i += step) {
      const r = simRows[i];
      const v = Number(r[obsVar]);
      if (Number.isFinite(v)) {
        const jitter = 1 + (Math.sin(i) * 0.06);
        synth.push({
          date: r.date,
          scale: obsScale,
          variable: obsVar,
          value: Number((v * jitter).toFixed(3))
        });
      }
    }
    if (synth.length) onSaveObserved?.([...observedRows, ...synth]);
  };

  const runCalibration = async () => {
    setCalibRunning(true);
    try {
      const res = await fetch(`${API_BASE}/api/calibrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parameters,
          weather,
          sim_start: activeBlock?.sim_start || '',
          sim_end: activeBlock?.sim_end || '',
          targets,
          target_scale: targets[0]?.scale || 'Scene',
          target_variable: targets[0]?.variable || 'lai',
          objective,
          pop_size: popSize,
          generations,
          param_specs: paramSpecs,
          observed: observedRows
        })
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        onApiError?.(data);
        return;
      }
      setCalibResult(data);
    } catch (e) {
      onApiError?.({ status: 'error', title: 'Calibration Failed', message: e.message });
    } finally {
      setCalibRunning(false);
    }
  };

  const runSensitivity = async () => {
    setSensRunning(true);
    try {
      const res = await fetch(`${API_BASE}/api/sensitivity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parameters,
          weather,
          sim_start: activeBlock?.sim_start || '',
          sim_end: activeBlock?.sim_end || '',
          target_scale: sensTargetScale,
          target_variable: sensTargetVar,
          target_stat: sensStat,
          n_samples: sensSamples,
          param_specs: paramSpecs
        })
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        onApiError?.(data);
        return;
      }
      setSensResult(data);
    } catch (e) {
      onApiError?.({ status: 'error', title: 'Sensitivity Analysis Failed', message: e.message });
    } finally {
      setSensRunning(false);
    }
  };

  const runFactorial = async () => {
    setFactRunning(true);
    try {
      const vals = factVals.split(',').map((s) => parseFloat(s.trim())).filter(Number.isFinite);
      const res = await fetch(`${API_BASE}/api/factorial`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parameters,
          weather,
          sim_start: activeBlock?.sim_start || '',
          sim_end: activeBlock?.sim_end || '',
          target_scale: factScale,
          target_variable: factVar,
          axes: [{ path: factPath, values: vals }],
          climates: [
            { name: 'Baseline', rain_mult: 1.0, temp_delta: 0.0 },
            { name: 'El Niño (-35% Rain, +1.5°C)', rain_mult: 0.65, temp_delta: 1.5 },
            { name: 'La Niña (+25% Rain, -0.5°C)', rain_mult: 1.25, temp_delta: -0.5 }
          ]
        })
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        onApiError?.(data);
        return;
      }
      setFactResult(data);
    } catch (e) {
      onApiError?.({ status: 'error', title: 'Factorial Sweep Failed', message: e.message });
    } finally {
      setFactRunning(false);
    }
  };

  const importCsvObservations = () => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    const parsed = [];
    for (const line of lines) {
      const parts = line.split(/[,\t;]+/).map((s) => s.trim());
      if (parts.length >= 4) {
        const val = parseFloat(parts[3]);
        if (/^\d{4}-\d{2}-\d{2}/.test(parts[0]) && Number.isFinite(val)) {
          parsed.push({ date: parts[0].slice(0, 10), scale: parts[1], variable: parts[2], value: val });
        }
      } else if (parts.length >= 2) {
        const val = parseFloat(parts[1]);
        if (/^\d{4}-\d{2}-\d{2}/.test(parts[0]) && Number.isFinite(val)) {
          parsed.push({ date: parts[0].slice(0, 10), scale: obsScale, variable: obsVar, value: val });
        }
      }
    }
    if (parsed.length) {
      onSaveObserved?.([...observedRows, ...parsed]);
      setCsvText('');
      setCsvImportOpen(false);
    }
  };

  // Pre-flight readiness for calibration
  const calibReadiness = useMemo(() => {
    const hasWeather = Array.isArray(weather) && weather.length > 0;
    const simStart = activeBlock?.sim_start || (hasWeather ? String(weather[0]?.date || '').slice(0, 10) : '');
    const simEnd = activeBlock?.sim_end || (hasWeather ? String(weather[weather.length - 1]?.date || '').slice(0, 10) : '');
    const targetCounts = targets.map((t) => {
      const matching = observedRows.filter((r) => r.scale === t.scale && r.variable === t.variable);
      const inWindow = matching.filter((r) => {
        const d = String(r.date).slice(0, 10);
        return (!simStart || d >= simStart) && (!simEnd || d <= simEnd);
      });
      return { key: `${t.scale}.${t.variable}`, total: matching.length, inWindow: inWindow.length };
    });
    const obsReady = targetCounts.length > 0 && targetCounts.every((c) => c.inWindow >= 2);
    const ready = hasWeather && obsReady && boundsValid;
    return { hasWeather, simStart, simEnd, targetCounts, obsReady, ready };
  }, [weather, activeBlock, targets, observedRows, boundsValid]);

  // Parity plot points from active simulation vs observed
  const liveParityPoints = useMemo(() => {
    const scRows = results?.[obsScale] || [];
    const simByDate = {};
    for (const r of scRows) {
      const v = Number(r[obsVar]);
      if (r.date && Number.isFinite(v)) simByDate[r.date] = v;
    }
    const pts = [];
    for (const o of observedRows) {
      if (o.scale === obsScale && o.variable === obsVar) {
        const d = String(o.date).slice(0, 10);
        if (simByDate[d] !== undefined) {
          pts.push({ date: d, obs: Number(o.value), pred: Number(simByDate[d].toFixed(4)) });
        }
      }
    }
    return pts;
  }, [results, observedRows, obsScale, obsVar]);

  const liveSkillMetrics = useMemo(() => {
    const pts = liveParityPoints;
    if (pts.length < 2) return null;
    const n = pts.length;
    const obs = pts.map((p) => p.obs);
    const pred = pts.map((p) => p.pred);
    const obsMean = obs.reduce((a, b) => a + b, 0) / n;
    const predMean = pred.reduce((a, b) => a + b, 0) / n;
    const err = pred.map((p, i) => p - obs[i]);
    const rmse = Math.sqrt(err.reduce((a, e) => a + e * e, 0) / n);
    const nrmse = obsMean !== 0 ? (rmse / Math.abs(obsMean)) * 100 : null;
    const bias = err.reduce((a, e) => a + e, 0) / n;
    const ssRes = err.reduce((a, e) => a + e * e, 0);
    const ssTot = obs.reduce((a, o) => a + (o - obsMean) ** 2, 0);
    const nse = ssTot > 0 ? 1 - ssRes / ssTot : null;
    const obsStd = Math.sqrt(ssTot / (n - 1));
    const predStd = Math.sqrt(pred.reduce((a, p) => a + (p - predMean) ** 2, 0) / (n - 1));
    const cov = obs.reduce((a, o, i) => a + (o - obsMean) * (pred[i] - predMean), 0) / (n - 1);
    const r = obsStd > 0 && predStd > 0 ? cov / (obsStd * predStd) : 0;
    const r2 = r * r;
    const alpha = obsStd > 0 ? predStd / obsStd : 1;
    const beta = obsMean !== 0 ? predMean / obsMean : 1;
    const kge = 1 - Math.sqrt((r - 1) ** 2 + (alpha - 1) ** 2 + (beta - 1) ** 2);
    return { n, rmse, nrmse, bias, nse, r2, kge };
  }, [liveParityPoints]);

  const calibTargetKeys = useMemo(() => Object.keys(calibResult?.best_parity || {}), [calibResult]);
  const activeCalibKey = calibParityTarget && calibTargetKeys.includes(calibParityTarget) ? calibParityTarget : calibTargetKeys[0] || '';

  const calibTimeSeriesData = useMemo(() => {
    if (!calibResult || !activeCalibKey) return [];
    const initPts = calibResult.initial_parity?.[activeCalibKey] || [];
    const bestPts = calibResult.best_parity?.[activeCalibKey] || [];
    const byDate = {};
    for (const p of initPts) {
      byDate[p.date] = { date: p.date, obs: p.obs, initial: p.pred };
    }
    for (const p of bestPts) {
      if (!byDate[p.date]) byDate[p.date] = { date: p.date, obs: p.obs };
      byDate[p.date].calibrated = p.pred;
    }
    return Object.values(byDate).sort((a, b) => a.date.localeCompare(b.date));
  }, [calibResult, activeCalibKey]);

  const renderParamBoundsEditor = (minRequired = 1) => (
    <div className="bg-white border border-[#d5ddd3] rounded-md p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-slate-800">
          Parameters &amp; Bounds ({paramSpecs.length})
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => applyParamPreset('canopy')} className="ws-btn px-2 py-0.5 text-[12px]">
            Canopy Preset
          </button>
          <button type="button" onClick={() => applyParamPreset('water')} className="ws-btn px-2 py-0.5 text-[12px]">
            Water Preset
          </button>
          <button type="button" onClick={() => applyParamPreset('yield')} className="ws-btn px-2 py-0.5 text-[12px]">
            Yield Preset
          </button>
        </div>
      </div>

      {/* Inline Add Parameter Selector */}
      <div className="flex items-center gap-1.5 text-[13px]">
        <select
          value={addParamPath}
          onChange={(e) => setAddParamPath(e.target.value)}
          className="flex-1 bg-[#fbfcfa] border border-[#b5bfb1] rounded px-2 py-1 font-mono text-[12px]"
        >
          <option value="">+ Select parameter to add...</option>
          {allParamOptions
            .filter((o) => !paramSpecs.some((s) => s.path === o.path))
            .map((o) => (
              <option key={o.path} value={o.path}>
                {o.meta.label} - {o.path} ({o.value})
              </option>
            ))}
        </select>
        <button
          type="button"
          onClick={() => addParamSpec()}
          disabled={!addParamPath}
          className="ws-btn px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50"
        >
          Add
        </button>
      </div>

      <div className="space-y-1.5 max-h-44 overflow-y-auto">
        {paramSpecs.map((sp, idx) => {
          const curVal = paramValueMap[sp.path];
          const invalid = !(Number.isFinite(sp.min) && Number.isFinite(sp.max) && sp.min < sp.max);
          return (
            <div
              key={sp.path}
              className={`flex flex-wrap items-center gap-1.5 text-[13px] px-2 py-1 rounded border ${
                invalid ? 'border-red-300 bg-red-50/40' : 'border-slate-200 bg-slate-50/50'
              }`}
            >
              <div className="flex-1 min-w-[140px] truncate">
                <span className="font-semibold text-slate-800">{inferParamMeta(sp.path, 1).label}</span>{' '}
                <span className="font-mono text-[11px] text-slate-500" title={sp.path}>
                  ({sp.path.split('.').slice(-1)[0]}
                  {Number.isFinite(curVal) ? ` = ${curVal}` : ''})
                </span>
              </div>
              <input
                type="number"
                step="any"
                value={sp.min}
                onChange={(e) =>
                  setParamSpecs((prev) => prev.map((p, i) => (i === idx ? { ...p, min: Number(e.target.value) } : p)))
                }
                className="w-20 px-1.5 py-0.5 border border-[#cbd5cb] rounded font-mono text-right bg-white"
              />
              <span className="text-slate-400">..</span>
              <input
                type="number"
                step="any"
                value={sp.max}
                onChange={(e) =>
                  setParamSpecs((prev) => prev.map((p, i) => (i === idx ? { ...p, max: Number(e.target.value) } : p)))
                }
                className="w-20 px-1.5 py-0.5 border border-[#cbd5cb] rounded font-mono text-right bg-white"
              />
              <button
                type="button"
                onClick={() => autoSetBounds30(idx)}
                className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-mono text-slate-600 hover:text-[#1B5E20]"
                title="Auto-set bounds to ±30% around current value"
              >
                ±30%
              </button>
              <button
                type="button"
                onClick={() => setParamSpecs((prev) => prev.filter((_, i) => i !== idx))}
                className="text-red-600 hover:bg-red-50 p-1 rounded"
                title="Remove parameter"
              >
                <SegoeIcon name="Trash2" className="text-sm" />
              </button>
            </div>
          );
        })}
      </div>
      {paramSpecs.length < minRequired && (
        <div className="text-[12px] text-red-600 font-medium">
          Select at least {minRequired} parameter{minRequired > 1 ? 's' : ''} with valid min &lt; max bounds.
        </div>
      )}
    </div>
  );

  const exportCalibratedJson = () => {
    if (!calibResult?.best_parameters) return;
    const blob = new Blob([JSON.stringify(calibResult.best_parameters, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xpalm_calibrated_${activeBlock?.code || 'params'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const parityDomain = useMemo(() => {
    const pts = calibResult?.best_parity
      ? Object.values(calibResult.best_parity).flat()
      : liveParityPoints;
    if (!pts.length) return [0, 10];
    const all = pts.flatMap((p) => [p.obs, p.pred]).filter(Number.isFinite);
    const min = Math.min(...all);
    const max = Math.max(...all);
    return [Number((min * 0.9).toFixed(2)), Number((max * 1.1).toFixed(2))];
  }, [calibResult, liveParityPoints]);

  const factChartData = useMemo(() => {
    if (!factResult?.series?.length) return [];
    const map = {};
    for (const s of factResult.series) {
      for (const [d, v] of s.data) {
        if (!map[d]) map[d] = { date: d };
        map[d][s.name] = v;
      }
    }
    return Object.values(map).sort((a, b) => a.date.localeCompare(b.date));
  }, [factResult]);

  const colors = ['#2d7a22', '#ea580c', '#0284c7', '#7c3aed', '#d97706', '#059669', '#dc2626', '#4f46e5', '#0d9488'];

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
          <SegoeIcon name="Target" className="text-base text-[#ea580c]" />
          <span>Calibration, Validation &amp; Sensitivity Studio</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'calibration', label: '3-Stage Auto-Calibrator', icon: 'Sparkles' },
            { id: 'validation', label: 'Field Obs & 1:1 Parity', icon: 'Target' },
            { id: 'sensitivity', label: 'Sobol Sensitivity', icon: 'SlidersHorizontal' },
            { id: 'factorial', label: 'G×E×M Factorial', icon: 'FlaskConical' }
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 text-[13px] font-medium flex items-center gap-1.5 ${
                subTab === t.id ? 'ws-btn-primary' : 'ws-btn text-slate-700'
              }`}
            >
              <SegoeIcon name={t.icon} className="text-sm" />
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {subTab === 'calibration' && (
          <div className="space-y-4">
            {/* Pre-flight Readiness Checklist */}
            <div className="bg-white border border-[#d5ddd3] rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <div className="flex flex-wrap items-center gap-3">
                <span className={`flex items-center gap-1 font-medium ${calibReadiness.hasWeather ? 'text-[#1B5E20]' : 'text-red-600'}`}>
                  <SegoeIcon name={calibReadiness.hasWeather ? 'CheckCircle2' : 'AlertCircle'} className="text-sm" />
                  Weather ({weather.length}d)
                </span>
                <span className="text-slate-300">|</span>
                <span className="font-mono text-[12px] text-slate-600">
                  Window: {calibReadiness.simStart || '-'} → {calibReadiness.simEnd || '-'}
                </span>
                <span className="text-slate-300">|</span>
                {calibReadiness.targetCounts.map((tc) => (
                  <span key={tc.key} className={`flex items-center gap-1 font-mono text-[12px] ${tc.inWindow >= 2 ? 'text-[#1B5E20]' : 'text-amber-700 font-semibold'}`}>
                    <SegoeIcon name={tc.inWindow >= 2 ? 'CheckCircle2' : 'AlertTriangle'} className="text-sm" />
                    {tc.key}: {tc.inWindow}/{tc.total} obs in window
                  </span>
                ))}
                <span className="text-slate-300">|</span>
                <span className={`flex items-center gap-1 font-medium ${boundsValid ? 'text-[#1B5E20]' : 'text-red-600'}`}>
                  <SegoeIcon name={boundsValid ? 'CheckCircle2' : 'AlertCircle'} className="text-sm" />
                  {paramSpecs.length} Param Bounds
                </span>
              </div>
              <div className="flex items-center gap-2">
                {!calibReadiness.obsReady && (
                  <>
                    <button onClick={generateSampleObs} className="ws-btn px-2.5 py-1 text-[12px] font-semibold">
                      + Sample Trial Data
                    </button>
                    <button onClick={() => setSubTab('validation')} className="ws-btn px-2.5 py-1 text-[12px] font-semibold">
                      Import Obs
                    </button>
                  </>
                )}
                <button
                  onClick={runCalibration}
                  disabled={calibRunning || !calibReadiness.ready}
                  className="ws-btn-orange px-3.5 py-1.5 text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-50"
                  title={!calibReadiness.ready ? 'Ensure weather, >=2 in-window observations per target, and valid bounds' : 'Run 3-Stage Calibration'}
                >
                  <SegoeIcon name={calibRunning ? 'Loader2' : 'Play'} className={`text-sm ${calibRunning ? 'animate-spin' : ''}`} />
                  {calibRunning ? 'Calibrating (LHS → DE → Polish)...' : 'Run 3-Stage Hybrid Calibration'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Targets */}
              <div className="bg-white border border-[#d5ddd3] rounded-md p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-slate-800">Multi-Target Joint Calibration</span>
                  <button
                    onClick={() => setTargets((t) => [...t, { scale: 'Soil', variable: 'ftsw' }])}
                    className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1"
                  >
                    <SegoeIcon name="Plus" className="text-[13px]" /> Add Target
                  </button>
                </div>
                <div className="space-y-1.5">
                  {targets.map((t, idx) => (
                    <div key={idx} className="flex items-center gap-1.5 text-[13px]">
                      <select
                        value={t.scale}
                        onChange={(e) => {
                          const sc = e.target.value;
                          const vars = availableVars[sc] || [];
                          setTargets((prev) =>
                            prev.map((item, i) => (i === idx ? { scale: sc, variable: vars[0] || item.variable } : item))
                          );
                        }}
                        className="bg-[#fbfcfa] border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                      >
                        {Object.keys(availableVars).sort().map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                      <select
                        value={t.variable}
                        onChange={(e) =>
                          setTargets((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, variable: e.target.value } : item))
                          )
                        }
                        className="flex-1 bg-[#fbfcfa] border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                      >
                        {(availableVars[t.scale] || [t.variable]).map((v) => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                      {targets.length > 1 && (
                        <button
                          onClick={() => setTargets((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-red-600 hover:bg-red-50 p-1 rounded"
                        >
                          <SegoeIcon name="Trash2" className="text-sm" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#e5e9e2] text-[13px]">
                  <label className="space-y-0.5">
                    <span className="text-[13px] text-slate-600">Objective</span>
                    <select
                      value={objective}
                      onChange={(e) => setObjective(e.target.value)}
                      className="w-full bg-[#fbfcfa] border border-[#b5bfb1] rounded px-1.5 py-1"
                    >
                      <option value="nrmse">nRMSE (%)</option>
                      <option value="rmse">RMSE</option>
                      <option value="nse">NSE (1 - NSE)</option>
                      <option value="kge">KGE (1 - KGE)</option>
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[13px] text-slate-600">Pop Size</span>
                    <input
                      type="number"
                      min={6}
                      max={30}
                      value={popSize}
                      onChange={(e) => setPopSize(Number(e.target.value))}
                      className="w-full bg-[#fbfcfa] border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[13px] text-slate-600">DE Generations</span>
                    <input
                      type="number"
                      min={2}
                      max={30}
                      value={generations}
                      onChange={(e) => setGenerations(Number(e.target.value))}
                      className="w-full bg-[#fbfcfa] border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                    />
                  </label>
                </div>
              </div>

              {/* Parameter Bounds */}
              {renderParamBoundsEditor(1)}
            </div>

            {calibResult && (
              <div className="space-y-3">
                <div className="bg-[#f1f8ef] border border-[#2d7a22] rounded-md p-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px] space-y-1">
                    <div className="font-semibold text-[#1d5415] flex items-center gap-2">
                      <SegoeIcon name="CheckCircle2" className="text-base" />
                      3-Stage Calibration Complete ({calibResult.elapsed_sec}s, {calibResult.total_evaluations} runs)
                    </div>
                    <div className="font-mono text-[13px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                      <span>nRMSE: {calibResult.initial_metrics?.nrmse?.toFixed?.(2) ?? '-'}% → <b className="text-[#1B5E20]">{calibResult.best_metrics?.nrmse?.toFixed?.(2) ?? '-'}%</b></span>
                      <span>RMSE: {calibResult.initial_metrics?.rmse?.toFixed?.(3) ?? '-'} → <b>{calibResult.best_metrics?.rmse?.toFixed?.(3) ?? '-'}</b></span>
                      <span>NSE: {calibResult.initial_metrics?.nse?.toFixed?.(3) ?? '-'} → <b>{calibResult.best_metrics?.nse?.toFixed?.(3) ?? '-'}</b></span>
                      <span>KGE: {calibResult.initial_metrics?.kge?.toFixed?.(3) ?? '-'} → <b>{calibResult.best_metrics?.kge?.toFixed?.(3) ?? '-'}</b></span>
                      <span>R²: <b>{calibResult.best_metrics?.r2?.toFixed?.(3) ?? '-'}</b></span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={exportCalibratedJson}
                      className="ws-btn px-3 py-2 text-[13px] font-semibold flex items-center gap-1.5"
                    >
                      <SegoeIcon name="Download" className="text-sm" />
                      Export JSON
                    </button>
                    <button
                      onClick={() => {
                        onApplyCalibratedParams?.(calibResult.best_parameters);
                        onCommitSnapshot?.(calibResult.best_parameters, 'Calibrated (3-Stage Hybrid)');
                      }}
                      className="ws-btn-primary px-3.5 py-2 text-[13px] font-semibold flex items-center gap-1.5"
                    >
                      <SegoeIcon name="CheckCircle2" className="text-sm" />
                      Apply &amp; Commit Snapshot
                    </button>
                  </div>
                </div>

                {/* Time-Series Fit + Convergence + 1:1 Parity */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                  <div className="bg-white border border-[#c5cec1] rounded p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[13px] font-bold text-slate-800">
                        Observed vs Initial vs Calibrated
                      </span>
                      {calibTargetKeys.length > 1 && (
                        <select
                          value={activeCalibKey}
                          onChange={(e) => setCalibParityTarget(e.target.value)}
                          className="border border-slate-300 rounded px-1.5 py-0.5 text-[12px] font-mono"
                        >
                          {calibTargetKeys.map((k) => (
                            <option key={k} value={k}>{k}</option>
                          ))}
                        </select>
                      )}
                    </div>
                    <ResponsiveContainer width="100%" height={240}>
                      <LineChart data={calibTimeSeriesData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={25} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip contentStyle={{ fontSize: 12 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Line type="monotone" dataKey="initial" name="Initial" stroke="#94a3b8" strokeDasharray="4 4" strokeWidth={1.6} dot={false} />
                        <Line type="monotone" dataKey="calibrated" name="Calibrated" stroke="#2d7a22" strokeWidth={2.2} dot={{ r: 2.5 }} />
                        <Line type="monotone" dataKey="obs" name="Observed" stroke="#ea580c" strokeWidth={0} dot={{ r: 4, fill: '#ea580c' }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="bg-white border border-[#c5cec1] rounded p-3">
                    <div className="text-[13px] font-bold text-slate-800 mb-2">
                      Convergence (LHS &rarr; DE &rarr; Polish)
                    </div>
                    <ResponsiveContainer width="100%" height={240}>
                      <LineChart data={calibResult.convergence_history || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                        <XAxis dataKey="gen" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip contentStyle={{ fontSize: 12 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Line type="monotone" dataKey="loss" name="Objective Loss" stroke="#ea580c" strokeWidth={2.2} dot={{ r: 3 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="bg-white border border-[#c5cec1] rounded p-3">
                    <div className="text-[13px] font-bold text-slate-800 mb-2">
                      1:1 Parity (Initial vs Calibrated)
                    </div>
                    <ResponsiveContainer width="100%" height={240}>
                      <ScatterChart>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                        <XAxis type="number" dataKey="obs" name="Observed" domain={parityDomain} tick={{ fontSize: 11 }} />
                        <YAxis type="number" dataKey="pred" name="Predicted" domain={parityDomain} tick={{ fontSize: 11 }} />
                        <Tooltip contentStyle={{ fontSize: 12 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <ReferenceLine
                          segment={[
                            { x: parityDomain[0], y: parityDomain[0] },
                            { x: parityDomain[1], y: parityDomain[1] }
                          ]}
                          stroke="#64748b"
                          strokeDasharray="4 4"
                        />
                        {activeCalibKey && calibResult.initial_parity?.[activeCalibKey] && (
                          <Scatter name="Initial" data={calibResult.initial_parity[activeCalibKey]} fill="#94a3b8" />
                        )}
                        {activeCalibKey && calibResult.best_parity?.[activeCalibKey] && (
                          <Scatter name="Calibrated" data={calibResult.best_parity[activeCalibKey]} fill="#2d7a22" />
                        )}
                      </ScatterChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Fitted Parameters & Identifiability Table */}
                <div className="bg-white border border-[#c5cec1] rounded overflow-hidden">
                  <table className="w-full text-[13px]">
                    <thead className="bg-[#dce1d9] border-b border-[#aeb8aa]">
                      <tr>
                        <th className="px-3 py-1.5 text-left">Parameter Path</th>
                        <th className="px-3 py-1.5 text-right">Initial</th>
                        <th className="px-3 py-1.5 text-right">Calibrated</th>
                        <th className="px-3 py-1.5 text-right">Change</th>
                        <th className="px-3 py-1.5 text-right">Bounds</th>
                        <th className="px-3 py-1.5 text-right">Identifiability</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(calibResult.fitted || []).map((f) => {
                        const pct = f.initial !== 0 ? ((f.calibrated - f.initial) / Math.abs(f.initial)) * 100 : 0;
                        const identPct = Math.round(f.identifiability * 100);
                        const identClass =
                          identPct >= 70
                            ? 'bg-emerald-100 text-emerald-800'
                            : identPct >= 40
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-800';
                        return (
                          <tr key={f.path} className="border-b border-[#e5e9e2] font-mono">
                            <td className="px-3 py-1.5">{f.path}</td>
                            <td className="px-3 py-1.5 text-right text-slate-500">{f.initial}</td>
                            <td className="px-3 py-1.5 text-right font-bold text-[#2d7a22]">{f.calibrated}</td>
                            <td className="px-3 py-1.5 text-right text-slate-600">
                              {pct >= 0 ? '+' : ''}
                              {pct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-1.5 text-right text-slate-500">[{f.min}, {f.max}]</td>
                            <td className="px-3 py-1.5 text-right">
                              <span className={`px-1.5 py-0.5 rounded text-[12px] font-semibold ${identClass}`}>
                                {identPct}%
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === 'validation' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="bg-white border border-[#c5cec1] rounded p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-slate-800">
                  Field Observations ({observedRows.length} points)
                </span>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => setCsvImportOpen((o) => !o)} className="ws-btn px-2 py-1 rounded text-[12px]">
                    {csvImportOpen ? 'Close CSV' : 'Paste CSV'}
                  </button>
                  <button onClick={generateSampleObs} className="ws-btn px-2 py-1 rounded text-[12px]">
                    + Sample Trial Data
                  </button>
                  {observedRows.length > 0 && (
                    <button
                      onClick={() => onSaveObserved?.([])}
                      className="ws-btn px-2 py-1 rounded text-[12px] text-red-600"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              {csvImportOpen && (
                <div className="bg-slate-50 border border-slate-200 rounded p-2.5 space-y-2 text-[12px]">
                  <div className="text-slate-600">
                    Paste lines as <code>YYYY-MM-DD,value</code> (uses selected <b>{obsScale}.{obsVar}</b>) or{' '}
                    <code>YYYY-MM-DD,Scale,variable,value</code>:
                  </div>
                  <textarea
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    placeholder={`2012-06-01,3.4\n2012-09-01,3.9\n2013-01-01,4.2`}
                    className="w-full font-mono text-[12px] border border-slate-300 rounded p-1.5 bg-white"
                  />
                  <button onClick={importCsvObservations} className="ws-btn-primary px-3 py-1 rounded font-semibold">
                    Import Rows
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                <input
                  type="date"
                  value={obsDate}
                  onChange={(e) => setObsDate(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                />
                <select
                  value={obsScale}
                  onChange={(e) => setObsScale(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                >
                  {Object.keys(availableVars).sort().map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <select
                  value={obsVar}
                  onChange={(e) => setObsVar(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                >
                  {(availableVars[obsScale] || [obsVar]).map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  value={obsVal}
                  onChange={(e) => setObsVal(e.target.value)}
                  className="w-20 border border-[#b5bfb1] rounded px-1.5 py-1 font-mono text-right"
                />
                <button onClick={addObsRow} className="ws-btn-primary px-2.5 py-1 rounded font-semibold">
                  Add
                </button>
              </div>
              <div className="max-h-52 overflow-y-auto border border-slate-200 rounded">
                <table className="w-full text-[13px] font-mono">
                  <thead className="bg-slate-100 sticky top-0">
                    <tr>
                      <th className="px-2 py-1 text-left">Date</th>
                      <th className="px-2 py-1 text-left">Scale.Var</th>
                      <th className="px-2 py-1 text-right">Observed</th>
                      <th className="px-2 py-1"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {observedRows.map((r, i) => (
                      <tr key={i} className="border-t border-slate-100">
                        <td className="px-2 py-1">{r.date}</td>
                        <td className="px-2 py-1">{r.scale}.{r.variable}</td>
                        <td className="px-2 py-1 text-right">{r.value}</td>
                        <td className="px-2 py-1 text-right">
                          <button
                            onClick={() => onSaveObserved?.(observedRows.filter((_, idx) => idx !== i))}
                            className="text-red-600 hover:underline"
                          >
                            Del
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {observedRows.length > 0 && (
                <div className="border-t border-slate-200 pt-2">
                  <div className="text-[13px] font-semibold text-slate-700 mb-1">
                    Observed Time-Series ({obsScale}.{obsVar})
                  </div>
                  <ResponsiveContainer width="100%" height={150}>
                    <LineChart
                      data={observedRows
                        .filter((r) => r.scale === obsScale && r.variable === obsVar)
                        .slice()
                        .sort((a, b) => String(a.date).localeCompare(String(b.date)))}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} />
                      <Tooltip contentStyle={{ fontSize: 12 }} />
                      <Line type="monotone" dataKey="value" name={`${obsScale}.${obsVar}`} stroke="#E05A11" strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white border border-[#c5cec1] rounded p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-slate-800">
                  1:1 Parity Plot ({obsScale}.{obsVar})
                </span>
                {liveSkillMetrics && (
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] text-slate-700">
                    <span>n={liveSkillMetrics.n}</span>
                    <span>nRMSE=<b>{liveSkillMetrics.nrmse?.toFixed(1) ?? '-'}%</b></span>
                    <span>R²=<b>{liveSkillMetrics.r2.toFixed(3)}</b></span>
                    <span>NSE=<b>{liveSkillMetrics.nse?.toFixed(3) ?? '-'}</b></span>
                    <span>KGE=<b>{liveSkillMetrics.kge.toFixed(3)}</b></span>
                  </div>
                )}
              </div>
              <ResponsiveContainer width="100%" height={300}>
                <ScatterChart>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                  <XAxis type="number" dataKey="obs" name="Observed" domain={parityDomain} tick={{ fontSize: 12 }} />
                  <YAxis type="number" dataKey="pred" name="Simulated" domain={parityDomain} tick={{ fontSize: 12 }} />
                  <Tooltip contentStyle={{ fontSize: 12 }} />
                  <ReferenceLine
                    segment={[
                      { x: parityDomain[0], y: parityDomain[0] },
                      { x: parityDomain[1], y: parityDomain[1] }
                    ]}
                    stroke="#ea580c"
                    strokeDasharray="4 4"
                  />
                  <Scatter name="Field Trial vs XPalm" data={liveParityPoints} fill="#2d7a22" />
                </ScatterChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {subTab === 'sensitivity' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div className="bg-white border border-[#c5cec1] rounded p-3.5 space-y-3 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Sobol &amp; Morris Sensitivity Target</span>
                  <span className="font-mono text-[12px] text-slate-500">
                    {sensSamples * (paramSpecs.length + 2)} total model runs
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-0.5">
                    <span className="text-[12px] text-slate-600">Scale</span>
                    <select
                      value={sensTargetScale}
                      onChange={(e) => {
                        const sc = e.target.value;
                        setSensTargetScale(sc);
                        const vars = availableVars[sc] || [];
                        if (vars.length && !vars.includes(sensTargetVar)) setSensTargetVar(vars[0]);
                      }}
                      className="w-full border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                    >
                      {Object.keys(availableVars).sort().map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[12px] text-slate-600">Variable</span>
                    <select
                      value={sensTargetVar}
                      onChange={(e) => setSensTargetVar(e.target.value)}
                      className="w-full border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                    >
                      {(availableVars[sensTargetScale] || [sensTargetVar]).map((v) => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[12px] text-slate-600">Aggregation Stat</span>
                    <select
                      value={sensStat}
                      onChange={(e) => setSensStat(e.target.value)}
                      className="w-full border border-[#b5bfb1] rounded px-1.5 py-1"
                    >
                      <option value="last">Final Value</option>
                      <option value="mean">Mean</option>
                      <option value="max">Max</option>
                      <option value="min">Min</option>
                      <option value="sum">Cumulative Sum</option>
                    </select>
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[12px] text-slate-600">Base Samples (N)</span>
                    <input
                      type="number"
                      min={8}
                      max={64}
                      value={sensSamples}
                      onChange={(e) => setSensSamples(Number(e.target.value))}
                      className="w-full border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                    />
                  </label>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                  <span className="text-[12px] text-slate-500">
                    Saltelli A/B design: S1 (main), ST (total), μ* (Morris).
                  </span>
                  <button
                    onClick={runSensitivity}
                    disabled={sensRunning || paramSpecs.length < 2 || !boundsValid}
                    className="ws-btn-primary px-3.5 py-1.5 rounded font-bold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <SegoeIcon name={sensRunning ? 'Loader2' : 'Play'} className={`text-sm ${sensRunning ? 'animate-spin' : ''}`} />
                    {sensRunning ? 'Running Sobol...' : 'Run Sobol S1 / ST'}
                  </button>
                </div>
              </div>

              {renderParamBoundsEditor(2)}
            </div>

            {sensResult && (
              <div className="space-y-3">
                {sensResult.output_stats?.zero_variance && (
                  <div className="bg-amber-50 border border-amber-300 rounded px-3.5 py-2 text-[13px] text-amber-900 flex items-center gap-2">
                    <SegoeIcon name="AlertTriangle" className="text-base text-amber-600" />
                    <span>
                      Output <b>{sensTargetScale}.{sensTargetVar} ({sensStat})</b> had zero variance across all {sensResult.total_runs} runs.
                      Try a different target variable, aggregation stat, or wider parameter bounds.
                    </span>
                  </div>
                )}

                <div className="bg-white border border-[#c5cec1] rounded p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-slate-800">
                      Sobol Global Sensitivity Indices ({sensResult.total_runs} runs in {sensResult.elapsed_sec}s)
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono text-slate-600">
                      {sensResult.output_stats && !sensResult.output_stats.zero_variance && (
                        <span>
                          Output: min={sensResult.output_stats.min} | mean={sensResult.output_stats.mean} | max={sensResult.output_stats.max}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const topPaths = new Set((sensResult.indices || []).filter((r) => r.ST >= 0.05).map((r) => r.path));
                          if (topPaths.size > 0) {
                            setParamSpecs((prev) => prev.filter((p) => topPaths.has(p.path)));
                          }
                          setSubTab('calibration');
                        }}
                        className="ws-btn-orange px-2.5 py-1 rounded text-[12px] font-sans font-semibold flex items-center gap-1"
                      >
                        <SegoeIcon name="Target" className="text-[12px]" />
                        Promote Influential (ST ≥ 0.05) to Calibrator
                      </button>
                    </div>
                  </div>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={sensResult.indices || []} layout="vertical" margin={{ left: 40, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                      <XAxis type="number" domain={[0, 1]} tick={{ fontSize: 12 }} />
                      <YAxis type="category" dataKey="parameter" width={150} tick={{ fontSize: 12 }} />
                      <Tooltip contentStyle={{ fontSize: 12 }} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="S1" stackId="sobol" name="S1 (Direct Effect)" fill="#2d7a22" />
                      <Bar dataKey="interaction" stackId="sobol" name="ST - S1 (Interaction)" fill="#ea580c" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Ranking Table */}
                <div className="bg-white border border-[#c5cec1] rounded overflow-hidden">
                  <table className="w-full text-[13px]">
                    <thead className="bg-[#dce1d9] border-b border-[#aeb8aa]">
                      <tr>
                        <th className="px-3 py-1.5 text-left">Rank</th>
                        <th className="px-3 py-1.5 text-left">Parameter</th>
                        <th className="px-3 py-1.5 text-right">S1 (Main)</th>
                        <th className="px-3 py-1.5 text-right">ST (Total)</th>
                        <th className="px-3 py-1.5 text-right">Interaction</th>
                        <th className="px-3 py-1.5 text-right">Morris μ*</th>
                        <th className="px-3 py-1.5 text-right">Classification</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(sensResult.indices || []).map((row, idx) => {
                        const role =
                          row.ST >= 0.25
                            ? { label: 'Dominant', cls: 'bg-emerald-100 text-emerald-800' }
                            : row.ST >= 0.05
                            ? { label: 'Interactive / Moderate', cls: 'bg-amber-100 text-amber-800' }
                            : { label: 'Negligible', cls: 'bg-slate-100 text-slate-600' };
                        return (
                          <tr key={row.path} className="border-b border-[#e5e9e2] font-mono">
                            <td className="px-3 py-1.5 font-bold">#{idx + 1}</td>
                            <td className="px-3 py-1.5" title={row.path}>{row.path}</td>
                            <td className="px-3 py-1.5 text-right">{row.S1.toFixed(3)}</td>
                            <td className="px-3 py-1.5 text-right font-bold text-[#1B5E20]">{row.ST.toFixed(3)}</td>
                            <td className="px-3 py-1.5 text-right text-[#ea580c]">{row.interaction.toFixed(3)}</td>
                            <td className="px-3 py-1.5 text-right">{row.mu_star.toFixed(3)}</td>
                            <td className="px-3 py-1.5 text-right">
                              <span className={`px-1.5 py-0.5 rounded text-[12px] font-sans font-semibold ${role.cls}`}>
                                {role.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {subTab === 'factorial' && (
          <div className="space-y-3">
            <div className="bg-white border border-[#c5cec1] rounded p-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">Axis:</span>
                <input
                  type="text"
                  value={factPath}
                  onChange={(e) => setFactPath(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-2 py-1 font-mono w-48"
                />
                <span>Values:</span>
                <input
                  type="text"
                  value={factVals}
                  onChange={(e) => setFactVals(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-2 py-1 font-mono w-36"
                />
                <span>Target:</span>
                <select
                  value={factScale}
                  onChange={(e) => setFactScale(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                >
                  {Object.keys(availableVars).sort().map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <select
                  value={factVar}
                  onChange={(e) => setFactVar(e.target.value)}
                  className="border border-[#b5bfb1] rounded px-1.5 py-1 font-mono"
                >
                  {(availableVars[factScale] || [factVar]).map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={runFactorial}
                disabled={factRunning}
                className="ws-btn-primary px-3 py-1.5 rounded font-bold flex items-center gap-1.5"
              >
                <SegoeIcon name={factRunning ? 'Loader2' : 'Play'} className={`text-sm ${factRunning ? 'animate-spin' : ''}`} />
                Run G&times;E&times;M Sweep
              </button>
            </div>

            {factResult && (
              <div className="bg-white border border-[#c5cec1] rounded p-3">
                <div className="text-[13px] font-bold text-slate-800 mb-2">
                  G&times;E&times;M Factorial Trajectories ({factResult.elapsed_sec}s on {factResult.threads_used} threads)
                </div>
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={factChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={35} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip contentStyle={{ fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {(factResult.series || []).map((s, idx) => (
                      <Line
                        key={s.name}
                        type="monotone"
                        dataKey={s.name}
                        stroke={colors[idx % colors.length]}
                        strokeWidth={1.8}
                        dot={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
