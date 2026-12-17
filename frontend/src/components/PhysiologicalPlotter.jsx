import React, { useMemo, useState, useEffect } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  Bar,
  BarChart,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Brush
} from 'recharts';
import { SegoeIcon } from './SegoeIcon';
import { SkeletonChart } from './Skeleton';

function aggregateByDate(rows, variable) {
  if (!Array.isArray(rows) || !rows.length) return {};
  const map = {};
  for (const r of rows) {
    const d = r.date;
    const v = Number(r[variable]);
    if (!d || !Number.isFinite(v)) continue;
    if (!map[d]) map[d] = [];
    map[d].push(v);
  }
  const out = {};
  for (const [d, arr] of Object.entries(map)) {
    out[d] = arr.reduce((a, b) => a + b, 0) / arr.length;
  }
  return out;
}

function computeOLS(points) {
  const n = points.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    syy += p.y * p.y;
    sxy += p.x * p.y;
  }
  const mx = sx / n;
  const my = sy / n;
  const denom = sxx - n * mx * mx;
  if (Math.abs(denom) < 1e-12) return null;
  const slope = (sxy - n * mx * my) / denom;
  const intercept = my - slope * mx;
  const ssTot = syy - n * my * my;
  const ssRes = points.reduce((acc, p) => acc + Math.pow(p.y - (slope * p.x + intercept), 2), 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  return { slope, intercept, r2 };
}

export function PhysiologicalPlotter({
  results = {},
  compareResults = null,
  kpis = {},
  availableVars = {},
  selectedVars = {},
  onChangeSelectedVars,
  defaultSelectedVars = {},
  observedRows = [],
  loading = false,
  isUndocked = false,
  onUndock
}) {
  const [showVarPicker, setShowVarPicker] = useState(false);
  const [varSearch, setVarSearch] = useState('');
  const [activeVarScale, setActiveVarScale] = useState('Plant');

  const totalSelectedVars = useMemo(
    () => Object.values(selectedVars || {}).reduce((acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0), 0),
    [selectedVars]
  );

  const toggleOutputVar = (scale, varName) => {
    if (!onChangeSelectedVars) return;
    const current = Array.isArray(selectedVars?.[scale]) ? selectedVars[scale] : [];
    const exists = current.includes(varName);
    const nextList = exists ? current.filter((v) => v !== varName) : [...current, varName];
    onChangeSelectedVars({
      ...(selectedVars || {}),
      [scale]: nextList
    });
  };

  const resetOutputVars = () => {
    if (!onChangeSelectedVars) return;
    onChangeSelectedVars(defaultSelectedVars || {});
  };

  const [mode, setMode] = useState('timeseries'); // 'timeseries' | 'monthly' | 'scatter' | 'quad'
  const [primaryScale, setPrimaryScale] = useState('Scene');
  const [primaryVar, setPrimaryVar] = useState('lai');
  const [secondaryScale, setSecondaryScale] = useState('Soil');
  const [secondaryVar, setSecondaryVar] = useState('ftsw');
  const [chartStyle, setChartStyle] = useState('line'); // 'line' | 'area' | 'bar'
  const [showSecondary, setShowSecondary] = useState(true);
  const [showMeanRef, setShowMeanRef] = useState(true);

  const scales = useMemo(() => {
    const s = new Set(Object.keys(availableVars || {}));
    for (const k of Object.keys(results || {})) {
      if (Array.isArray(results[k]) && results[k].length > 0) s.add(k);
    }
    return Array.from(s).sort();
  }, [availableVars, results]);

  const recordedVarsByScale = useMemo(() => {
    const out = {};
    for (const [scale, rows] of Object.entries(results || {})) {
      if (Array.isArray(rows) && rows.length > 0 && rows[0] && typeof rows[0] === 'object') {
        out[scale] = Object.keys(rows[0])
          .filter((k) => k !== 'timestep' && k !== 'node' && k !== 'date')
          .sort();
      }
    }
    return out;
  }, [results]);

  const primaryVarOptions = useMemo(() => {
    const rec = recordedVarsByScale[primaryScale];
    if (rec && rec.length > 0) return rec;
    return availableVars[primaryScale] || (primaryVar ? [primaryVar] : []);
  }, [recordedVarsByScale, availableVars, primaryScale, primaryVar]);

  const secondaryVarOptions = useMemo(() => {
    const rec = recordedVarsByScale[secondaryScale];
    if (rec && rec.length > 0) return rec;
    return availableVars[secondaryScale] || (secondaryVar ? [secondaryVar] : []);
  }, [recordedVarsByScale, availableVars, secondaryScale, secondaryVar]);

  useEffect(() => {
    const rec = recordedVarsByScale[primaryScale];
    if (rec && rec.length > 0 && !rec.includes(primaryVar)) {
      setPrimaryVar(rec[0]);
    }
  }, [recordedVarsByScale, primaryScale, primaryVar]);

  useEffect(() => {
    const rec = recordedVarsByScale[secondaryScale];
    if (rec && rec.length > 0 && !rec.includes(secondaryVar)) {
      setSecondaryVar(rec[0]);
    }
  }, [recordedVarsByScale, secondaryScale, secondaryVar]);



  const seriesData = useMemo(() => {
    const pMap = aggregateByDate(results[primaryScale] || [], primaryVar);
    const sMap = showSecondary ? aggregateByDate(results[secondaryScale] || [], secondaryVar) : {};
    const cMap = compareResults ? aggregateByDate(compareResults[primaryScale] || [], primaryVar) : {};
    const obsMap = {};
    for (const r of observedRows) {
      if (r.scale === primaryScale && r.variable === primaryVar && r.date) {
        const v = Number(r.value);
        if (Number.isFinite(v)) obsMap[String(r.date).slice(0, 10)] = v;
      }
    }

    const dates = Array.from(new Set([...Object.keys(pMap), ...Object.keys(sMap)])).sort();
    return dates.map((d) => ({
      date: d,
      primary: pMap[d] !== undefined ? Number(pMap[d].toFixed(4)) : null,
      secondary: sMap[d] !== undefined ? Number(sMap[d].toFixed(4)) : null,
      compare: cMap[d] !== undefined ? Number(cMap[d].toFixed(4)) : null,
      observed: obsMap[d] !== undefined ? Number(obsMap[d].toFixed(4)) : null
    }));
  }, [results, compareResults, primaryScale, primaryVar, secondaryScale, secondaryVar, showSecondary, observedRows]);

  const isAdditiveVar = useMemo(() => {
    const lc = String(primaryVar || '').toLowerCase();
    return (
      !lc.includes('_cum') &&
      (lc.includes('yield') || lc.includes('harvest') || lc.includes('annualyield') || lc.startsWith('n_bunches'))
    );
  }, [primaryVar]);

  const monthlyData = useMemo(() => {
    const buckets = {};
    for (const row of seriesData) {
      if (row.primary === null) continue;
      const ym = row.date.slice(0, 7);
      if (!buckets[ym]) buckets[ym] = { month: ym, sum: 0, count: 0 };
      buckets[ym].sum += row.primary;
      buckets[ym].count += 1;
    }
    return Object.values(buckets)
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((b) => ({
        month: b.month,
        mean: Number((b.sum / b.count).toFixed(3)),
        sum: Number(b.sum.toFixed(2))
      }));
  }, [seriesData]);

  const scatterData = useMemo(() => {
    const pMap = aggregateByDate(results[primaryScale] || [], primaryVar);
    const sMap = aggregateByDate(results[secondaryScale] || [], secondaryVar);
    const pts = [];
    for (const d of Object.keys(pMap)) {
      if (sMap[d] !== undefined) {
        pts.push({ date: d, x: Number(sMap[d].toFixed(4)), y: Number(pMap[d].toFixed(4)) });
      }
    }
    return pts;
  }, [results, primaryScale, primaryVar, secondaryScale, secondaryVar]);

  const ols = useMemo(() => computeOLS(scatterData), [scatterData]);
  const regressionLine = useMemo(() => {
    if (!ols || !scatterData.length) return [];
    const xs = scatterData.map((p) => p.x);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    return [
      { x: minX, trend: Number((ols.slope * minX + ols.intercept).toFixed(4)) },
      { x: maxX, trend: Number((ols.slope * maxX + ols.intercept).toFixed(4)) }
    ];
  }, [ols, scatterData]);

  const quadData = useMemo(() => {
    const lai = aggregateByDate(results.Scene || [], 'lai');
    const ftsw = aggregateByDate(results.Soil || [], 'ftsw');
    const bunch = aggregateByDate(results.Plant || [], 'biomass_bunch_harvested');
    const appfd = aggregateByDate(results.Plant || [], 'aPPFD');
    const dates = Array.from(
      new Set([...Object.keys(lai), ...Object.keys(ftsw), ...Object.keys(bunch), ...Object.keys(appfd)])
    ).sort();
    return dates.map((d) => ({
      date: d,
      lai: lai[d] ?? null,
      ftsw: ftsw[d] ?? null,
      bunch: bunch[d] ?? null,
      appfd: appfd[d] ?? null
    }));
  }, [results]);

  const primaryKpi = kpis?.[primaryScale]?.[primaryVar] || null;

  if (loading) {
    return (
      <div className="space-y-3">
        <SkeletonChart />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="relative bg-[#F8FAFC] border-b border-slate-200 px-3 py-1.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowVarPicker((v) => !v)}
              className="ws-btn px-2.5 py-1 rounded text-[12px] font-semibold text-[#1B5E20] bg-white border border-slate-300 hover:bg-emerald-50 flex items-center gap-1.5"
            >
              <SegoeIcon name="SlidersHorizontal" className="text-[13px]" />
              Output Variables ({totalSelectedVars})
            </button>
            <span className="text-[11px] text-slate-500">
              Select variables, then click Run Simulation.
            </span>
          </div>
          {onChangeSelectedVars && (
            <button
              type="button"
              onClick={resetOutputVars}
              className="text-[11px] font-medium text-slate-600 hover:text-[#E05A11]"
            >
              Reset defaults
            </button>
          )}
        </div>

        {showVarPicker && (
          <div className="absolute left-3 right-3 top-full mt-1 z-40 bg-white border border-slate-300 rounded-md shadow-lg p-3 max-w-4xl">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-1">
                {Object.keys(availableVars || {}).sort().map((scale) => {
                  const total = Array.isArray(availableVars[scale]) ? availableVars[scale].length : 0;
                  const count = Array.isArray(selectedVars?.[scale]) ? selectedVars[scale].length : 0;
                  const active = activeVarScale === scale;
                  return (
                    <button
                      key={scale}
                      type="button"
                      onClick={() => setActiveVarScale(scale)}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition-colors ${
                        active
                          ? 'bg-[#1B5E20] text-white border-[#1B5E20]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-emerald-50'
                      }`}
                    >
                      {scale} ({count}/{total})
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={varSearch}
                  onChange={(e) => setVarSearch(e.target.value)}
                  placeholder="Search variables..."
                  className="w-48 px-2 py-1 text-[12px] border border-slate-300 rounded bg-white focus:outline-none focus:border-[#1B5E20]"
                />
                <button
                  type="button"
                  onClick={() => setShowVarPicker(false)}
                  className="px-2 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 border border-slate-200 rounded"
                >
                  Done
                </button>
              </div>
            </div>

            {(() => {
              const rawList = Array.isArray(availableVars?.[activeVarScale])
                ? availableVars[activeVarScale]
                : [];
              const q = varSearch.trim().toLowerCase();
              const filtered = q
                ? rawList.filter((name) => String(name).toLowerCase().includes(q))
                : rawList;
              const activeSet = new Set(
                Array.isArray(selectedVars?.[activeVarScale]) ? selectedVars[activeVarScale] : []
              );
              return (
                <div className="pt-2.5 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-1.5 max-h-64 overflow-y-auto">
                  {filtered.map((varName) => {
                    const checked = activeSet.has(varName);
                    return (
                      <button
                        key={varName}
                        type="button"
                        onClick={() => toggleOutputVar(activeVarScale, varName)}
                        className={`text-left px-2 py-1.5 rounded border text-[11px] font-mono truncate transition-colors ${
                          checked
                            ? 'bg-emerald-50 border-[#1B5E20] text-[#1B5E20] font-semibold'
                            : 'bg-[#F8FAFC] border-slate-200 text-slate-700 hover:border-slate-400'
                        }`}
                        title={varName}
                      >
                        {checked ? '[x] ' : '[ ] '}{varName}
                      </button>
                    );
                  })}
                  {filtered.length === 0 && (
                    <div className="col-span-full text-[12px] text-slate-400 italic py-4 text-center">
                      No matching variables in {activeVarScale}.
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
      {/* Header */}
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <SegoeIcon name="Activity" className="text-base text-[#2d7a22]" />
          <span className="font-semibold text-sm text-slate-800">Physiological Plotter</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'timeseries', label: 'Time-Series', icon: 'Activity' },
            { id: 'monthly', label: 'Monthly Rollup', icon: 'BarChart3' },
            { id: 'scatter', label: 'X-Y Phase', icon: 'GitCommit' },
            { id: 'quad', label: '2×2 Sync Grid', icon: 'Grid2x2' }
          ].map((m) => (
            <button
              key={m.id}
              onClick={() => setMode(m.id)}
              className={`px-3 py-1.5 text-[13px] font-medium flex items-center gap-1.5 ${
                mode === m.id ? 'ws-btn-primary' : 'ws-btn text-slate-700'
              }`}
            >
              <SegoeIcon name={m.icon} className="text-sm" />
              {m.label}
            </button>
          ))}
          {!isUndocked && onUndock && (
            <button onClick={onUndock} className="ws-btn px-2.5 py-1.5 text-[13px]" title="Undock Plotter">
              <SegoeIcon name="ExternalLink" className="text-sm" />
            </button>
          )}
        </div>
      </div>

      {/* Controls & KPI strip */}
      <div className="px-4 py-2.5 bg-[#f8faf8] border-b border-[#e2e8e0] flex flex-wrap items-center justify-between gap-3 text-[13px] shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="font-semibold text-[#2d7a22]">Y1:</span>
            <select
              value={primaryScale}
              onChange={(e) => {
                const sc = e.target.value;
                setPrimaryScale(sc);
                const vars = availableVars[sc] || [];
                if (vars.length && !vars.includes(primaryVar)) setPrimaryVar(vars[0]);
              }}
              className="bg-white border border-[#b5bfb1] rounded px-1.5 py-0.5 font-mono"
            >
              {scales.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={primaryVar}
              onChange={(e) => setPrimaryVar(e.target.value)}
              className="bg-white border border-[#b5bfb1] rounded px-1.5 py-0.5 font-mono"
            >
              {primaryVarOptions.map((v) => (
                <option key={v} value={v}>{v}</option>
              ))}
            </select>
          </div>

          {(mode === 'timeseries' || mode === 'scatter') && (
            <div className="flex items-center gap-1">
              {mode === 'timeseries' && (
                <input
                  type="checkbox"
                  checked={showSecondary}
                  onChange={(e) => setShowSecondary(e.target.checked)}
                  className="accent-[#ea580c]"
                />
              )}
              <span className="font-semibold text-[#ea580c]">{mode === 'scatter' ? 'X-Axis:' : 'Y2:'}</span>
              <select
                value={secondaryScale}
                onChange={(e) => {
                  const sc = e.target.value;
                  setSecondaryScale(sc);
                  const vars = availableVars[sc] || [];
                  if (vars.length && !vars.includes(secondaryVar)) setSecondaryVar(vars[0]);
                }}
                className="bg-white border border-[#b5bfb1] rounded px-1.5 py-0.5 font-mono"
              >
                {scales.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={secondaryVar}
                onChange={(e) => setSecondaryVar(e.target.value)}
                className="bg-white border border-[#b5bfb1] rounded px-1.5 py-0.5 font-mono"
              >
                {secondaryVarOptions.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          )}

          {mode === 'timeseries' && (
            <div className="flex items-center gap-1.5">
              <select
                value={chartStyle}
                onChange={(e) => setChartStyle(e.target.value)}
                className="bg-white border border-[#b5bfb1] rounded px-1.5 py-0.5"
              >
                <option value="line">Line</option>
                <option value="area">Area</option>
                <option value="bar">Bar</option>
              </select>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showMeanRef}
                  onChange={(e) => setShowMeanRef(e.target.checked)}
                  className="accent-[#2d7a22]"
                />
                <span>Mean Line</span>
              </label>
            </div>
          )}
        </div>

        {primaryKpi && (
          <div className="flex items-center gap-2 font-mono text-[13px] tabular-nums">
            <span className="bg-white px-2 py-1 rounded border border-[#d5ddd3]">
              Min: <b>{Number(primaryKpi.min).toFixed(2)}</b>
            </span>
            <span className="bg-white px-2 py-1 rounded border border-[#d5ddd3]">
              Mean: <b>{Number(primaryKpi.mean).toFixed(2)}</b>
            </span>
            <span className="bg-white px-2 py-1 rounded border border-[#d5ddd3]">
              Max: <b>{Number(primaryKpi.max).toFixed(2)}</b>
            </span>
            <span className="bg-[#f1f8ef] text-[#1d5415] px-2 py-1 rounded border border-[#2d7a22]/40">
              Last: <b>{Number(primaryKpi.last).toFixed(2)}</b>
            </span>
          </div>
        )}
      </div>

      {/* Chart Canvas */}
      <div className="flex-1 p-3 bg-white min-h-[340px] overflow-auto">
        {!seriesData.length && mode !== 'quad' ? (
          <div className="h-full flex items-center justify-center text-slate-400 text-[13px]">
            Run a simulation or select a variable included in your simulation outputs to plot.
          </div>
        ) : mode === 'timeseries' ? (
          <ResponsiveContainer width="100%" height="100%" minHeight={420}>
            <ComposedChart data={seriesData} margin={{ top: 10, right: 24, left: 4, bottom: 10 }}>
              <defs>
                <linearGradient id="forestGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2d7a22" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#2d7a22" stopOpacity={0.03} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e0" />
              <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={35} />
              <YAxis yAxisId="left" tick={{ fontSize: 12 }} />
              {showSecondary && <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 12 }} />}
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 4, borderColor: '#2d7a22' }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {showMeanRef && primaryKpi && (
                <ReferenceLine
                  yAxisId="left"
                  y={primaryKpi.mean}
                  stroke="#1d5415"
                  strokeDasharray="4 4"
                  label={{ value: `Mean (${Number(primaryKpi.mean).toFixed(2)})`, position: 'insideTopLeft', fontSize: 12, fill: '#1d5415' }}
                />
              )}
              {chartStyle === 'area' && (
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey="primary"
                  name={`${primaryScale}.${primaryVar}`}
                  stroke="#2d7a22"
                  fill="url(#forestGrad)"
                  strokeWidth={2}
                  dot={false}
                />
              )}
              {chartStyle === 'line' && (
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="primary"
                  name={`${primaryScale}.${primaryVar}`}
                  stroke="#2d7a22"
                  strokeWidth={2}
                  dot={false}
                />
              )}
              {chartStyle === 'bar' && (
                <Bar
                  yAxisId="left"
                  dataKey="primary"
                  name={`${primaryScale}.${primaryVar}`}
                  fill="#2d7a22"
                />
              )}
              {showSecondary && (
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="secondary"
                  name={`${secondaryScale}.${secondaryVar}`}
                  stroke="#ea580c"
                  strokeWidth={1.8}
                  dot={false}
                />
              )}
              {compareResults && (
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="compare"
                  name={`Compare: ${primaryScale}.${primaryVar}`}
                  stroke="#64748b"
                  strokeDasharray="5 5"
                  strokeWidth={1.8}
                  dot={false}
                />
              )}
              {seriesData.some((d) => d.observed !== null) && (
                <Scatter
                  yAxisId="left"
                  dataKey="observed"
                  name="Observed Field Trial"
                  fill="#dc2626"
                />
              )}
              <Brush dataKey="date" height={24} stroke="#2d7a22" />
            </ComposedChart>
          </ResponsiveContainer>
        ) : mode === 'monthly' ? (
          <ResponsiveContainer width="100%" height="100%" minHeight={420}>
            <BarChart data={monthlyData} margin={{ top: 10, right: 20, left: 4, bottom: 10 }}>
              <defs>
                <linearGradient id="barForest" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2d7a22" stopOpacity={0.95} />
                  <stop offset="100%" stopColor="#1d5415" stopOpacity={0.7} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e0" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} minTickGap={20} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 4 }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar
                dataKey={isAdditiveVar ? 'sum' : 'mean'}
                name={`${isAdditiveVar ? 'Monthly Sum' : 'Monthly Mean'} (${primaryScale}.${primaryVar})`}
                fill="url(#barForest)"
                radius={[3, 3, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : mode === 'scatter' ? (
          <div className="space-y-2">
            {ols && (
              <div className="flex items-center gap-3 text-[13px] font-mono bg-[#f1f8ef] border border-[#2d7a22]/30 rounded px-3 py-1.5">
                <span className="font-bold text-[#1d5415]">OLS Regression:</span>
                <span>y = {ols.slope.toFixed(4)}x + {ols.intercept.toFixed(4)}</span>
                <span className="bg-[#2d7a22] text-white px-2 py-0.5 rounded font-bold">
                  R² = {ols.r2.toFixed(4)}
                </span>
              </div>
            )}
            <ResponsiveContainer width="100%" height="100%" minHeight={380}>
              <ScatterChart margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e0" />
                <XAxis type="number" dataKey="x" name={`${secondaryScale}.${secondaryVar}`} tick={{ fontSize: 12 }} />
                <YAxis type="number" dataKey="y" name={`${primaryScale}.${primaryVar}`} tick={{ fontSize: 12 }} />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} contentStyle={{ fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Scatter name="Daily State" data={scatterData} fill="#2d7a22" fillOpacity={0.65} />
                {regressionLine.length === 2 && (
                  <Scatter
                    name="OLS Trend"
                    data={regressionLine.map((p) => ({ x: p.x, y: p.trend }))}
                    line={{ stroke: '#ea580c', strokeWidth: 2 }}
                    fill="#ea580c"
                    shape={() => null}
                  />
                )}
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { key: 'lai', title: 'Scene.lai (Leaf Area Index)', color: '#2d7a22' },
              { key: 'ftsw', title: 'Soil.ftsw (Rootzone Water)', color: '#0284c7' },
              { key: 'bunch', title: 'Plant.biomass_bunch_harvested', color: '#ea580c' },
              { key: 'appfd', title: 'Plant.aPPFD (Absorbed PAR)', color: '#7c3aed' }
            ].map((panel) => (
              <div key={panel.key} className="border border-[#c5cec1] rounded p-2 bg-[#fbfcfa]">
                <div className="text-[13px] font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                  <span style={{ color: panel.color }}>
                    <SegoeIcon name="Layers" className="text-sm" />
                  </span>
                  {panel.title}
                </div>
                <ResponsiveContainer width="100%" height={180}>
                  <ComposedChart data={quadData} syncId="xpalmSync" margin={{ top: 4, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                    <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={40} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip contentStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey={panel.key} stroke={panel.color} strokeWidth={1.8} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
