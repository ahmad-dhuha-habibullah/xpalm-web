import { API_BASE } from '../api';
import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import { SegoeIcon } from './SegoeIcon';

function buildPresetSchedule(plantingDate, initialDensity, mode) {
  const pYear = Number((plantingDate || '2012-01-05').slice(0, 4)) || 2012;
  const d0 = Number(initialDensity) || 136;
  const ages = [0, 3, 6, 10, 15, 20, 25];
  const rows = [];
  let prevD = d0;
  let prevAge = 0;

  for (const age of ages) {
    let dens = d0;
    let note = 'Constant density';
    if (mode === 'standard') {
      dens = Number((d0 * Math.pow(0.992, age)).toFixed(1));
      note = age === 0 ? 'Initial planting' : age <= 6 ? 'Supplying & canopy closure' : 'Standard 0.8%/yr attrition';
    } else if (mode === 'ganoderma') {
      const factor = age <= 5 ? 0.98 : Math.pow(0.972, age - 4);
      dens = Number((d0 * factor).toFixed(1));
      note = age === 0 ? 'Initial planting' : age <= 5 ? 'Early establishment' : 'Ganoderma patchy loss';
    }
    const dt = Math.max(1, age - prevAge);
    const lossPct = age === 0 ? 0 : Number((((prevD - dens) / prevD) * 100 / dt).toFixed(2));
    rows.push({
      year: pYear + age,
      age,
      density: dens,
      annual_loss_pct: lossPct,
      note
    });
    prevD = dens;
    prevAge = age;
  }
  return rows;
}

const DEFAULT_MANAGEMENT = {
  ffb_price_usd_t: 165,
  baseline_yield_t_ha: 24.5,
  irrigation: {
    mode: 'Rainfed',
    ftsw_trigger: 0.4,
    depth_mm: 25,
    events_per_year: 0,
    cost_per_mm_ha: 1.8
  },
  pruning: {
    target_rank: 40,
    harvest_interval_days: 10,
    ops_labor_cost_ha: 420
  },
  fertilizers: [
    { id: 'f1', timing: 'Mar (Early)', product: 'NPK 15-15-6-4', kg_per_palm: 4.5, cost_per_kg: 0.58 },
    { id: 'f2', timing: 'Sep (Late)', product: 'MOP (KCl)', kg_per_palm: 2.5, cost_per_kg: 0.48 },
    { id: 'f3', timing: 'Jun (Mid)', product: 'Kieserite + Borate', kg_per_palm: 1.5, cost_per_kg: 0.42 }
  ]
};

export function SiteLibraryAndPopulation({
  blocks = [],
  activeBlock,
  onSelectBlock,
  onSaveBlock,
  onDeleteBlock,
  onOpenMapStudio,
  parameters,
  weather,
  results = {},
  onApiError
}) {
  const [draft, setDraft] = useState(activeBlock || {});
  const [fieldView, setFieldView] = useState('stand'); // 'stand' | 'management'
  const [batchRollup, setBatchRollup] = useState(null);
  const [batchLoading, setBatchLoading] = useState(false);

  React.useEffect(() => {
    if (activeBlock) setDraft(activeBlock);
  }, [activeBlock]);

  const management = useMemo(() => {
    const m = draft?.management || {};
    return {
      ...DEFAULT_MANAGEMENT,
      ...m,
      irrigation: { ...DEFAULT_MANAGEMENT.irrigation, ...(m.irrigation || {}) },
      pruning: { ...DEFAULT_MANAGEMENT.pruning, ...(m.pruning || {}) },
      fertilizers: Array.isArray(m.fertilizers) ? m.fertilizers : DEFAULT_MANAGEMENT.fertilizers
    };
  }, [draft]);

  const setManagement = (updater) => {
    setDraft((d) => {
      const cur = {
        ...DEFAULT_MANAGEMENT,
        ...(d?.management || {}),
        irrigation: { ...DEFAULT_MANAGEMENT.irrigation, ...(d?.management?.irrigation || {}) },
        pruning: { ...DEFAULT_MANAGEMENT.pruning, ...(d?.management?.pruning || {}) },
        fertilizers: Array.isArray(d?.management?.fertilizers) ? d.management.fertilizers : DEFAULT_MANAGEMENT.fertilizers
      };
      const next = typeof updater === 'function' ? updater(cur) : updater;
      return { ...d, management: next };
    });
  };

  // Compute Yield & Profit DSS KPIs from latest simulation + management inputs
  const dssMetrics = useMemo(() => {
    const plantRows = results?.Plant || [];
    const density = Number(draft?.density_palms_ha) || 136;
    const areaHa = Number(draft?.area_ha) || 1;
    let simYieldTHaYr = null;
    if (plantRows.length > 0) {
      let totalBunchKg = 0;
      const dates = new Set();
      for (const r of plantRows) {
        const v = Number(r.biomass_bunch_harvested);
        if (Number.isFinite(v) && v > 0) totalBunchKg += v;
        if (r.date) dates.add(r.date);
      }
      const years = Math.max(0.25, dates.size / 365.25);
      // XPalm biomass_bunch_harvested is dry/fresh palm-level output; scale by density/1000
      if (totalBunchKg > 0) {
        simYieldTHaYr = Number(((totalBunchKg * density) / 1000 / years).toFixed(2));
      }
    }

    const yieldTHaYr = simYieldTHaYr && simYieldTHaYr > 0 ? simYieldTHaYr : Number(management.baseline_yield_t_ha) || 24.5;
    const fertCostHa = management.fertilizers.reduce(
      (acc, f) => acc + (Number(f.kg_per_palm) || 0) * density * (Number(f.cost_per_kg) || 0),
      0
    );
    const irr = management.irrigation;
    const irrCostHa =
      irr.mode === 'Rainfed'
        ? 0
        : (Number(irr.depth_mm) || 0) * (Number(irr.events_per_year) || 0) * (Number(irr.cost_per_mm_ha) || 0);
    const opsCostHa = Number(management.pruning?.ops_labor_cost_ha) || 0;
    const totalCostHa = fertCostHa + irrCostHa + opsCostHa;
    const grossRevHa = yieldTHaYr * (Number(management.ffb_price_usd_t) || 0);
    const netProfitHa = grossRevHa - totalCostHa;
    const roiPct = totalCostHa > 0 ? (netProfitHa / totalCostHa) * 100 : 0;

    return {
      simYieldTHaYr,
      yieldTHaYr,
      fertCostHa,
      irrCostHa,
      opsCostHa,
      totalCostHa,
      grossRevHa,
      netProfitHa,
      blockNetProfit: netProfitHa * areaHa,
      roiPct
    };
  }, [results, draft?.density_palms_ha, draft?.area_ha, management]);

  const schedule = useMemo(() => {
    const raw = draft?.population_schedule;
    if (Array.isArray(raw) && raw.length) return raw;
    return buildPresetSchedule(draft?.planting_date, draft?.density_palms_ha, 'standard');
  }, [draft]);

  const chartData = useMemo(() => {
    if (!schedule.length) return [];
    const d0 = Number(schedule[0]?.density) || Number(draft?.density_palms_ha) || 136;
    return schedule.map((row) => ({
      age: `Yr ${row.age}`,
      year: row.year,
      density: Number(row.density),
      cumLossPct: d0 > 0 ? Number((((d0 - Number(row.density)) / d0) * 100).toFixed(2)) : 0
    }));
  }, [schedule, draft?.density_palms_ha]);

  const updateScheduleRow = (idx, field, val) => {
    const pYear = Number((draft?.planting_date || '2012-01-05').slice(0, 4)) || 2012;
    const next = schedule.map((r, i) => {
      if (i !== idx) return r;
      const updated = { ...r, [field]: val };
      if (field === 'year') updated.age = Number(val) - pYear;
      if (field === 'age') updated.year = pYear + Number(val);
      return updated;
    });
    // Recalculate annual_loss_pct
    for (let i = 1; i < next.length; i++) {
      const dt = Math.max(1, Number(next[i].age) - Number(next[i - 1].age));
      const prevD = Number(next[i - 1].density) || 1;
      const curD = Number(next[i].density) || 0;
      next[i].annual_loss_pct = Number((((prevD - curD) / prevD) * 100 / dt).toFixed(2));
    }
    setDraft((d) => ({ ...d, population_schedule: next }));
  };

  const runBatchRollup = async () => {
    setBatchLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/batch-blocks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parameters, weather })
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        onApiError?.(data);
        return;
      }
      setBatchRollup(data);
    } catch (e) {
      onApiError?.({ status: 'error', title: 'Estate Rollup Failed', message: e.message });
    } finally {
      setBatchLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 font-semibold text-sm text-slate-800">
          <div className="flex items-center gap-2">
            <SegoeIcon name="MapPin" className="text-base text-[#2d7a22]" />
            <span>Field</span>
          </div>
          <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded border border-slate-200 text-[13px]">
            <button
              onClick={() => setFieldView('stand')}
              className={`px-2.5 py-1 rounded font-semibold ${
                fieldView === 'stand' ? 'bg-white text-[#1B5E20] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Field &amp; Stand
            </button>
            <button
              onClick={() => setFieldView('management')}
              className={`px-2.5 py-1 rounded font-semibold ${
                fieldView === 'management' ? 'bg-white text-[#1B5E20] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Management &amp; Profit DSS
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onOpenMapStudio} className="ws-btn-orange px-3 py-1.5 text-[13px] font-semibold flex items-center gap-1.5">
            <SegoeIcon name="Map" className="text-sm" /> Open Block Map
          </button>
          <button onClick={runBatchRollup} disabled={batchLoading} className="ws-btn px-3 py-1.5 text-[13px] font-semibold flex items-center gap-1.5">
            <SegoeIcon name={batchLoading ? 'Loader2' : 'Layers'} className={`text-sm ${batchLoading ? 'animate-spin' : ''}`} />
            Estate Batch Rollup
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {fieldView === 'management' ? (
          <div className="space-y-4">
            {/* Profit & Yield Decision Support KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="bg-white border border-[#d5ddd3] rounded-md p-3">
                <div className="text-[13px] text-slate-500">Projected FFB Yield</div>
                <div className="text-lg font-bold font-mono text-[#1B5E20]">{dssMetrics.yieldTHaYr} t/ha/yr</div>
                <div className="text-[13px] text-slate-400">
                  {dssMetrics.simYieldTHaYr ? 'From latest simulation' : 'Baseline estimate'}
                </div>
              </div>
              <div className="bg-white border border-[#d5ddd3] rounded-md p-3">
                <div className="text-[13px] text-slate-500">Gross Revenue</div>
                <div className="text-lg font-bold font-mono text-slate-800">${dssMetrics.grossRevHa.toFixed(0)}/ha</div>
                <div className="text-[13px] text-slate-400">At ${management.ffb_price_usd_t}/t FFB</div>
              </div>
              <div className="bg-white border border-[#d5ddd3] rounded-md p-3">
                <div className="text-[13px] text-slate-500">Management Cost</div>
                <div className="text-lg font-bold font-mono text-[#ea580c]">${dssMetrics.totalCostHa.toFixed(0)}/ha</div>
                <div className="text-[13px] text-slate-400">
                  Fert ${dssMetrics.fertCostHa.toFixed(0)} | Irr ${dssMetrics.irrCostHa.toFixed(0)} | Ops ${dssMetrics.opsCostHa.toFixed(0)}
                </div>
              </div>
              <div className="bg-[#f1f8ef] border border-[#2d7a22]/40 rounded-md p-3">
                <div className="text-[13px] text-[#1d5415] font-semibold">Net Profit / ha / yr</div>
                <div className="text-lg font-bold font-mono text-[#1B5E20]">${dssMetrics.netProfitHa.toFixed(0)}/ha</div>
                <div className="text-[13px] text-[#1d5415]">ROI: {dssMetrics.roiPct.toFixed(1)}%</div>
              </div>
              <div className="bg-white border border-[#d5ddd3] rounded-md p-3">
                <div className="text-[13px] text-slate-500">Block Total Profit ({draft?.area_ha || 0} ha)</div>
                <div className="text-lg font-bold font-mono text-slate-900">
                  ${dssMetrics.blockNetProfit.toLocaleString(undefined, { maximumFractionDigits: 0 })}/yr
                </div>
                <div className="text-[13px] text-slate-400">{draft?.code || 'Active Block'}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
              {/* Fertilizer Management */}
              <div className="xl:col-span-2 bg-white border border-[#d5ddd3] rounded-md p-3.5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="text-sm font-semibold text-slate-800">Fertilizer Management Program</span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        setManagement((m) => ({
                          ...m,
                          fertilizers: [
                            ...m.fertilizers,
                            { id: `f_${Date.now()}`, timing: 'Dec (Q4)', product: 'Urea (N)', kg_per_palm: 2.0, cost_per_kg: 0.45 }
                          ]
                        }))
                      }
                      className="ws-btn px-2.5 py-1 text-[13px] font-semibold flex items-center gap-1"
                    >
                      <SegoeIcon name="Plus" className="text-[13px]" /> Add Application
                    </button>
                    <button
                      onClick={() => onSaveBlock?.({ ...draft, population_schedule: schedule, management })}
                      className="ws-btn-primary px-3 py-1 text-[13px] font-semibold flex items-center gap-1.5"
                    >
                      <SegoeIcon name="Save" className="text-[13px]" /> Save Management
                    </button>
                  </div>
                </div>

                <table className="w-full text-[13px]">
                  <thead className="bg-[#f4f6f4] border-b border-[#d5ddd3] text-[13px] uppercase text-slate-600">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left">Timing</th>
                      <th className="px-2.5 py-1.5 text-left">Fertilizer / Nutrient</th>
                      <th className="px-2.5 py-1.5 text-right">kg / palm / yr</th>
                      <th className="px-2.5 py-1.5 text-right">Cost ($/kg)</th>
                      <th className="px-2.5 py-1.5 text-right">Cost ($/ha)</th>
                      <th className="px-2 py-1.5"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {management.fertilizers.map((f, idx) => {
                      const costHa = (Number(f.kg_per_palm) || 0) * (Number(draft?.density_palms_ha) || 136) * (Number(f.cost_per_kg) || 0);
                      return (
                        <tr key={f.id || idx} className="border-b border-slate-200">
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={f.timing}
                              onChange={(e) =>
                                setManagement((m) => ({
                                  ...m,
                                  fertilizers: m.fertilizers.map((x, i) => (i === idx ? { ...x, timing: e.target.value } : x))
                                }))
                              }
                              className="w-28 border border-slate-300 rounded px-2 py-1 text-[13px]"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={f.product}
                              onChange={(e) =>
                                setManagement((m) => ({
                                  ...m,
                                  fertilizers: m.fertilizers.map((x, i) => (i === idx ? { ...x, product: e.target.value } : x))
                                }))
                              }
                              className="w-full border border-slate-300 rounded px-2 py-1 text-[13px] font-medium"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input
                              type="number"
                              step="0.1"
                              value={f.kg_per_palm}
                              onChange={(e) =>
                                setManagement((m) => ({
                                  ...m,
                                  fertilizers: m.fertilizers.map((x, i) => (i === idx ? { ...x, kg_per_palm: Number(e.target.value) } : x))
                                }))
                              }
                              className="w-20 border border-slate-300 rounded px-2 py-1 text-[13px] font-mono text-right"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={f.cost_per_kg}
                              onChange={(e) =>
                                setManagement((m) => ({
                                  ...m,
                                  fertilizers: m.fertilizers.map((x, i) => (i === idx ? { ...x, cost_per_kg: Number(e.target.value) } : x))
                                }))
                              }
                              className="w-20 border border-slate-300 rounded px-2 py-1 text-[13px] font-mono text-right"
                            />
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono text-[13px] font-semibold text-slate-700">
                            ${costHa.toFixed(1)}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              onClick={() =>
                                setManagement((m) => ({
                                  ...m,
                                  fertilizers: m.fertilizers.filter((_, i) => i !== idx)
                                }))
                              }
                              className="text-red-600 hover:bg-red-50 p-1 rounded"
                            >
                              <SegoeIcon name="Trash2" className="text-sm" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Irrigation, Pruning & Economics Controls */}
              <div className="bg-white border border-[#d5ddd3] rounded-md p-3.5 space-y-3 text-[13px]">
                <div className="font-semibold text-sm text-slate-800 border-b border-slate-200 pb-2">
                  Irrigation, Pruning &amp; Economics
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">Irrigation System</span>
                    <select
                      value={management.irrigation.mode}
                      onChange={(e) =>
                        setManagement((m) => ({ ...m, irrigation: { ...m.irrigation, mode: e.target.value } }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] bg-white"
                    >
                      <option value="Rainfed">Rainfed (No Irrigation)</option>
                      <option value="Drip">Drip Fertigation</option>
                      <option value="Sprinkler">Under-Canopy Sprinkler</option>
                      <option value="Furrow">Furrow / Canal</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">FTSW Trigger [0-1]</span>
                    <input
                      type="number"
                      step="0.05"
                      value={management.irrigation.ftsw_trigger}
                      onChange={(e) =>
                        setManagement((m) => ({
                          ...m,
                          irrigation: { ...m.irrigation, ftsw_trigger: Number(e.target.value) }
                        }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">Depth (mm / event)</span>
                    <input
                      type="number"
                      step="1"
                      value={management.irrigation.depth_mm}
                      onChange={(e) =>
                        setManagement((m) => ({
                          ...m,
                          irrigation: { ...m.irrigation, depth_mm: Number(e.target.value) }
                        }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">Irrigation Events / yr</span>
                    <input
                      type="number"
                      step="1"
                      value={management.irrigation.events_per_year}
                      onChange={(e) =>
                        setManagement((m) => ({
                          ...m,
                          irrigation: { ...m.irrigation, events_per_year: Number(e.target.value) }
                        }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">Pruning Rank</span>
                    <input
                      type="number"
                      value={management.pruning.target_rank}
                      onChange={(e) =>
                        setManagement((m) => ({
                          ...m,
                          pruning: { ...m.pruning, target_rank: Number(e.target.value) }
                        }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">Harvest Interval (days)</span>
                    <input
                      type="number"
                      value={management.pruning.harvest_interval_days}
                      onChange={(e) =>
                        setManagement((m) => ({
                          ...m,
                          pruning: { ...m.pruning, harvest_interval_days: Number(e.target.value) }
                        }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">FFB Price ($/ton)</span>
                    <input
                      type="number"
                      step="1"
                      value={management.ffb_price_usd_t}
                      onChange={(e) => setManagement((m) => ({ ...m, ffb_price_usd_t: Number(e.target.value) }))}
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[13px] text-slate-500">Harvest &amp; Ops ($/ha/yr)</span>
                    <input
                      type="number"
                      step="10"
                      value={management.pruning.ops_labor_cost_ha}
                      onChange={(e) =>
                        setManagement((m) => ({
                          ...m,
                          pruning: { ...m.pruning, ops_labor_cost_ha: Number(e.target.value) }
                        }))
                      }
                      className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] font-mono"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>
        ) : (
        <>
        {/* Top split: Block List + Metadata Form */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="bg-white border border-[#d5ddd3] rounded-md p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">Estate Blocks ({blocks.length})</span>
              <button
                onClick={() =>
                  setDraft({
                    estate: 'New Estate',
                    division: 'Division I',
                    code: `BLK-${String(blocks.length + 1).padStart(3, '0')}`,
                    name: 'New Plantation Block',
                    area_ha: 30,
                    planting_date: '2012-01-05',
                    sim_start: '2012-01-05',
                    sim_end: '2015-12-31',
                    cultivar: 'DxP Tenera',
                    density_palms_ha: 136,
                    soil_type: 'Mineral Ultisol',
                    latitude: 0.97,
                    longitude: 101.45,
                    altitude: 50,
                    geometry: null,
                    population_schedule: buildPresetSchedule('2012-01-05', 136, 'standard')
                  })
                }
                className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1"
              >
                <SegoeIcon name="Plus" className="text-[13px]" /> New
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {blocks.map((b) => (
                <div
                  key={b.id}
                  onClick={() => onSelectBlock?.(b)}
                  className={`p-2.5 rounded-md border text-[13px] cursor-pointer flex items-center justify-between ${
                    activeBlock?.id === b.id
                      ? 'bg-[#f1f8ef] border-[#2d7a22] font-semibold'
                      : 'bg-[#fbfcfa] border-[#e5e9e2] hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate">{b.code} - {b.name}</div>
                    <div className="text-[13px] font-mono text-slate-500">
                      {b.area_ha} ha | {b.density_palms_ha} palms/ha | {b.cultivar}
                    </div>
                  </div>
                  {blocks.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteBlock?.(b.id);
                      }}
                      className="text-red-600 p-1.5 hover:bg-red-50 rounded"
                    >
                      <SegoeIcon name="Trash2" className="text-sm" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white border border-[#d5ddd3] rounded-md p-3.5 space-y-3 text-[13px]">
            <div className="flex items-center justify-between border-b border-[#e5e9e2] pb-2">
              <span className="font-semibold text-slate-800">Block Agronomic &amp; Geospatial Metadata</span>
              <button
                onClick={() => onSaveBlock?.({ ...draft, population_schedule: schedule })}
                className="ws-btn-primary px-3.5 py-1.5 text-[13px] font-semibold flex items-center gap-1.5"
              >
                <SegoeIcon name="Save" className="text-sm" /> Save Block
              </button>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {[
                ['estate', 'Estate'],
                ['division', 'Division'],
                ['code', 'Block Code'],
                ['name', 'Block Name'],
                ['cultivar', 'Cultivar'],
                ['soil_type', 'Soil Type'],
                ['area_ha', 'Area (ha)', 'number'],
                ['density_palms_ha', 'Initial Density (p/ha)', 'number'],
                ['latitude', 'Latitude (°)', 'number'],
                ['longitude', 'Longitude (°)', 'number'],
                ['altitude', 'Altitude (m)', 'number'],
                ['planting_date', 'Planting Date', 'date'],
                ['sim_start', 'Model Time Span Start', 'date'],
                ['sim_end', 'Model Time Span End', 'date']
              ].map(([key, label, type]) => (
                <label key={key} className="space-y-0.5">
                  <span className="text-[13px] text-slate-600 font-medium">{label}</span>
                  <input
                    type={type || 'text'}
                    step="any"
                    value={draft[key] ?? ''}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        [key]: type === 'number' ? Number(e.target.value) : e.target.value
                      }))
                    }
                    className="w-full border border-[#b5bfb1] rounded px-2 py-1 font-mono bg-[#fbfcfa]"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Stand Population Lookup Table + Live Recharts Graph */}
        <div className="bg-white border border-[#c5cec1] rounded p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-[13px] text-slate-800">
              <SegoeIcon name="Users" className="text-base text-[#2d7a22]" />
              <span>Stand Population &amp; Palm Lifecycle Lookup Table</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
              <button
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    population_schedule: buildPresetSchedule(d.planting_date, d.density_palms_ha, 'standard')
                  }))
                }
                className="ws-btn px-2 py-1 rounded"
              >
                Standard 0.8%/yr Attrition
              </button>
              <button
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    population_schedule: buildPresetSchedule(d.planting_date, d.density_palms_ha, 'ganoderma')
                  }))
                }
                className="ws-btn px-2 py-1 rounded"
              >
                Ganoderma Patchy Loss
              </button>
              <button
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    population_schedule: buildPresetSchedule(d.planting_date, d.density_palms_ha, 'constant')
                  }))
                }
                className="ws-btn px-2 py-1 rounded"
              >
                Constant Density
              </button>
              <button
                onClick={() => {
                  const last = schedule[schedule.length - 1] || { year: 2012, age: 0, density: 136 };
                  const next = [
                    ...schedule,
                    {
                      year: Number(last.year) + 1,
                      age: Number(last.age) + 1,
                      density: Number(last.density),
                      annual_loss_pct: 0,
                      note: 'Custom census'
                    }
                  ];
                  setDraft((d) => ({ ...d, population_schedule: next }));
                }}
                className="ws-btn-primary px-2.5 py-1 text-[13px] font-semibold flex items-center gap-1.5"
              >
                <SegoeIcon name="Plus" className="text-[13px]" /> Add Year Row
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <div className="border border-[#e5e9e2] rounded overflow-auto max-h-72">
              <table className="w-full text-[13px]">
                <thead className="bg-[#dce1d9] sticky top-0 border-b border-[#aeb8aa]">
                  <tr>
                    <th className="px-2 py-1.5 text-left">Year</th>
                    <th className="px-2 py-1.5 text-right">Age (yrs)</th>
                    <th className="px-2 py-1.5 text-right">Density (p/ha)</th>
                    <th className="px-2 py-1.5 text-right">Annual Loss (%)</th>
                    <th className="px-2 py-1.5 text-left">Management Note</th>
                    <th className="px-2 py-1.5"></th>
                  </tr>
                </thead>
                <tbody>
                  {schedule.map((row, idx) => (
                    <tr key={idx} className="border-b border-[#e5e9e2] odd:bg-white even:bg-[#f7f9f6]">
                      <td className="px-1.5 py-1">
                        <input
                          type="number"
                          value={row.year}
                          onChange={(e) => updateScheduleRow(idx, 'year', Number(e.target.value))}
                          className="w-16 font-mono border border-[#c5cec1] rounded px-1 py-0.5"
                        />
                      </td>
                      <td className="px-1.5 py-1">
                        <input
                          type="number"
                          value={row.age}
                          onChange={(e) => updateScheduleRow(idx, 'age', Number(e.target.value))}
                          className="w-14 font-mono text-right border border-[#c5cec1] rounded px-1 py-0.5"
                        />
                      </td>
                      <td className="px-1.5 py-1">
                        <input
                          type="number"
                          step="0.5"
                          value={row.density}
                          onChange={(e) => updateScheduleRow(idx, 'density', Number(e.target.value))}
                          className="w-16 font-mono text-right font-bold text-[#2d7a22] border border-[#c5cec1] rounded px-1 py-0.5"
                        />
                      </td>
                      <td className="px-2 py-1 text-right font-mono text-[#ea580c]">
                        {Number(row.annual_loss_pct).toFixed(2)}%
                      </td>
                      <td className="px-1.5 py-1">
                        <input
                          type="text"
                          value={row.note || ''}
                          onChange={(e) => updateScheduleRow(idx, 'note', e.target.value)}
                          className="w-full border border-[#c5cec1] rounded px-1.5 py-0.5"
                        />
                      </td>
                      <td className="px-1.5 py-1 text-center">
                        {schedule.length > 1 && (
                          <button
                            onClick={() =>
                              setDraft((d) => ({
                                ...d,
                                population_schedule: schedule.filter((_, i) => i !== idx)
                              }))
                            }
                            className="text-red-600 hover:bg-red-50 p-1 rounded"
                          >
                            <SegoeIcon name="Trash2" className="text-sm" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="border border-[#e5e9e2] rounded p-2 bg-[#fbfcfa]">
              <div className="text-[13px] font-bold text-slate-700 mb-1">
                Stand Density Trajectory &amp; Cumulative Loss (%)
              </div>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <defs>
                    <linearGradient id="standGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2d7a22" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#2d7a22" stopOpacity={0.04} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e9e2" />
                  <XAxis dataKey="age" tick={{ fontSize: 12 }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 12 }} domain={['auto', 'auto']} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 12 }} unit="%" />
                  <Tooltip contentStyle={{ fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area
                    yAxisId="left"
                    type="monotone"
                    dataKey="density"
                    name="Standing Density (palms/ha)"
                    stroke="#2d7a22"
                    fill="url(#standGrad)"
                    strokeWidth={2.2}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="cumLossPct"
                    name="Cumulative Loss (%)"
                    stroke="#ea580c"
                    strokeDasharray="4 4"
                    strokeWidth={2}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {batchRollup?.rollup && (
          <div className="bg-white border border-[#cbd5e1] rounded p-3 space-y-3">
            <div className="text-[13px] font-bold text-slate-800">
              Estate Multi-Block Batch Rollup ({batchRollup.elapsed_sec}s)
            </div>
            <table className="w-full text-[13px] font-mono">
              <thead className="bg-[#f1f5f9]">
                <tr>
                  <th className="px-2 py-1 text-left">Block</th>
                  <th className="px-2 py-1 text-right">Area (ha)</th>
                  <th className="px-2 py-1 text-right">Max LAI</th>
                  <th className="px-2 py-1 text-right">Min FTSW</th>
                  <th className="px-2 py-1 text-right">Bunch / Palm</th>
                  <th className="px-2 py-1 text-right">Estate Total</th>
                </tr>
              </thead>
              <tbody>
                {batchRollup.rollup.map((r) => (
                  <tr key={r.block_id} className="border-t border-[#e2e8f0]">
                    <td className="px-2 py-1">{r.code} ({r.name})</td>
                    <td className="px-2 py-1 text-right">{r.area_ha}</td>
                    <td className="px-2 py-1 text-right">{r.max_lai?.toFixed?.(2) ?? '-'}</td>
                    <td className="px-2 py-1 text-right">{r.min_ftsw?.toFixed?.(2) ?? '-'}</td>
                    <td className="px-2 py-1 text-right">{r.bunch_per_palm}</td>
                    <td className="px-2 py-1 text-right font-bold text-[#1B5E20]">{r.estate_weighted_bunch}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="h-52 w-full border-t border-slate-200 pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={batchRollup.rollup} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="code" tick={{ fontSize: 12 }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 12 }} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 12 }} />
                  <Tooltip contentStyle={{ fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="left" dataKey="estate_weighted_bunch" name="Estate Total" fill="#1B5E20" />
                  <Line yAxisId="right" type="monotone" dataKey="bunch_per_palm" name="Bunch / Palm" stroke="#E05A11" strokeWidth={2} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
