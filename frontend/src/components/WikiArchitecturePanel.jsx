import React, { useMemo, useState } from 'react';
import { SegoeIcon } from './SegoeIcon';
import { PARAM_CATALOG, OUTPUT_VARIABLES_REFERENCE } from '../data/parameterCatalog';

const ARCH_NODES = {
  inputs: {
    title: '1. Model Inputs & Boundary Conditions',
    subtitle: 'Meteorology + Site & Soil + Agronomic Parameters',
    endpoints: [
      'Daily Weather: Tmin, Tmax, RHmin, RHmax, Rg, Rain, Wind',
      'Site & Stand: Latitude, Altitude, Scene Area, Planting Date, Density',
      'Model Parameters: xpalm_parameters.yml (7 physiological modules)'
    ],
    files: ['weather (daily DataFrame)', 'parameters (YAML / Dict)', 'block metadata'],
    desc: 'Daily meteorological forcing, site physical properties, and cultivar/management parameters fed into the palm model at each daily timestep.'
  },
  processes: {
    title: '2. Core Palm Engine (XPalm.jl / PlantSimEngine.jl)',
    subtitle: 'Daily Timestep Functional-Structural Plant Model (MTG)',
    endpoints: [
      'Thermal Time & Phyllochron -> Leaf Appearance & Canopy LAI',
      'Beer-Lambert PAR Interception -> Rootzone Water Balance (FTSW)',
      'RUE Photosynthesis & Maintenance Respiration -> Organ Carbon Allocation'
    ],
    files: ['Scene', 'Soil', 'Plant', 'Phytomer', 'Leaf', 'Internode', 'Male', 'Female'],
    desc: 'Simulates daily organogenesis, light interception, soil water stress, carbon assimilation, reserve buffering, sex ratio, and bunch/oil yield formation across the multi-scale tree graph (MTG).'
  },
  outputs: {
    title: '3. Multi-Scale Model Outputs & KPIs',
    subtitle: 'Time-Series Across Organ Scales + Decision Support Metrics',
    endpoints: [
      'Scene: lai, aPPFD, scene_leaf_area',
      'Soil: ftsw, transpiration, water_content, drainage',
      'Plant: leaf_area, carbon_assimilation, biomass_bunch_harvested, nsc',
      'Female / Bunch: oil_biomass, bunch_weight, fruit_number'
    ],
    files: ['Plotter', 'Model Output Grid', 'Calibration Parity', 'Field Profit DSS'],
    desc: 'Produces daily multi-scale state tables and summary KPIs used for physiological diagnostics, parameter calibration, sensitivity analysis, and yield/profit decision support.'
  }
};

const FSPM_PROCESSES = [
  {
    id: 'meteo',
    title: '1. Meteorology & Daylength',
    eq: 'PAR = 0.48 × Rg;  TT = max(0, (Tmin + Tmax)/2 − Tbase)',
    params: ['plot.latitude', 'plot.altitude'],
    outputs: [{ scale: 'Scene', variable: 'aPPFD' }]
  },
  {
    id: 'phyllochron',
    title: '2. Canopy Phyllochron & LAI',
    eq: 'Rate = f(Age_palm, FTSW_stress);  LAI = Σ LeafArea / SceneArea',
    params: ['phyllochron.production_speed_mature', 'dimensions.leaf.leaf_area_mature_leaf', 'management.rank_leaf_pruning', 'plot.scene_area'],
    outputs: [{ scale: 'Scene', variable: 'lai' }, { scale: 'Plant', variable: 'leaf_area' }]
  },
  {
    id: 'light',
    title: '3. Beer-Lambert PAR Interception',
    eq: 'aPPFD = PAR × (1 − exp(−k × LAI))',
    params: ['radiation.k'],
    outputs: [{ scale: 'Plant', variable: 'aPPFD' }, { scale: 'Scene', variable: 'aPPFD' }]
  },
  {
    id: 'water',
    title: '4. Rootzone Water Balance (FTSW)',
    eq: 'FTSW = (SWC − WP) / (FC − WP);  T_act = Kc × PET × f(FTSW)',
    params: ['water.field_capacity', 'water.thickness_2', 'water.Kc', 'water.transpiration_threshold'],
    outputs: [{ scale: 'Soil', variable: 'ftsw' }, { scale: 'Soil', variable: 'transpiration' }]
  },
  {
    id: 'photosynthesis',
    title: '5. Photosynthesis (RUE) & Respiration',
    eq: 'Assimilate = aPPFD × RUE × f(FTSW) − Rm(T, Q10)',
    params: ['radiation.RUE', 'radiation.threshold_ftsw', 'reserves.nsc_max'],
    outputs: [{ scale: 'Plant', variable: 'carbon_assimilation' }, { scale: 'Plant', variable: 'respiration_maintenance' }]
  },
  {
    id: 'allocation',
    title: '6. Organ Allocation & Bunch Harvest',
    eq: 'Priority: Maintenance → Vegetative → Sex Ratio → Bunch Filling & Oil',
    params: ['reproduction.sex_ratio.sex_ratio_ref', 'reproduction.yield_formation.potential_fruit_number_at_maturity', 'reproduction.yield_formation.oil_content'],
    outputs: [{ scale: 'Plant', variable: 'biomass_bunch_harvested' }, { scale: 'Female', variable: 'oil_biomass' }]
  }
];


const DERIVED_OUTPUT_DOCS = [
  {
    scale: 'Plant',
    variable: 'yield_kg_ha',
    unit: 'kg/ha',
    meaning: 'Derived daily dry bunch yield per hectare: (biomass_bunch_harvested / 1000) × stand density (palms/ha) from the block population schedule.'
  },
  {
    scale: 'Plant',
    variable: 'yield_t_ha',
    unit: 't/ha',
    meaning: 'Derived daily dry bunch yield in metric tonnes per hectare (yield_kg_ha / 1000).'
  },
  {
    scale: 'Plant',
    variable: 'yield_ffb_t_ha',
    unit: 't FFB/ha',
    meaning: 'Derived daily Fresh Fruit Bunch (wet) yield estimate assuming a 0.48 dry-matter fraction (yield_t_ha / 0.48).'
  },
  {
    scale: 'AnnualOutput',
    variable: 'AnnualYield_kg_ha',
    unit: 'kg/ha/yr',
    meaning: 'Calendar-year sum of dry bunch yield per hectare (APSIMX-style annual rollup).'
  },
  {
    scale: 'AnnualOutput',
    variable: 'AnnualYield_dry_t_ha',
    unit: 't/ha/yr',
    meaning: 'Calendar-year sum of dry bunch yield in tonnes per hectare.'
  },
  {
    scale: 'AnnualOutput',
    variable: 'AnnualYield_FFB_t_ha',
    unit: 't FFB/ha/yr',
    meaning: 'Calendar-year sum of estimated Fresh Fruit Bunch yield in tonnes per hectare (equivalent to APSIMX AnnualYield).'
  }
];

function inferUnitAndMeaning(scale, variable) {
  const v = String(variable);
  const lc = v.toLowerCase();
  const pretty = v.replace(/_/g, ' ');
  let unit = '-';
  if (lc.includes('biomass')) unit = lc.includes('cum') ? 'g (cum.)' : 'g';
  else if (lc.includes('leaf_area') || lc.endsWith('_area')) unit = 'm²';
  else if (lc === 'lai') unit = 'm²/m²';
  else if (lc.includes('appfd') || lc.includes('par')) unit = 'mol/m²/d';
  else if (lc.includes('tt_') || lc.includes('thermal')) unit = '°C·d';
  else if (lc.includes('ftsw')) unit = '0–1';
  else if (lc.includes('transpiration') || lc.includes('et0') || lc.includes('drainage')) unit = 'mm/d';
  else if (lc.includes('temp')) unit = '°C';
  else if (lc.includes('count') || lc.startsWith('n_')) unit = 'count';
  else if (lc.includes('ratio') || lc.includes('fraction')) unit = '0–1';

  return {
    scale,
    variable: v,
    unit,
    meaning: `Auto-indexed ${scale}-scale variable from XPalm.jl (${pretty}). Enable it under Output Variables in the Plotter and run a simulation to record it.`
  };
}

export function WikiArchitecturePanel({
  availableVars = {},
  onJumpToParam,
  onPlotVariable,
  isUndocked = false,
  onUndock
}) {
  const [subView, setSubView] = useState('architecture'); // 'architecture' | 'science' | 'params' | 'outputs'
  const [selectedArch, setSelectedArch] = useState('processes');
  const [selectedProc, setSelectedProc] = useState(FSPM_PROCESSES[2]);
  const [search, setSearch] = useState('');

  const paramList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return Object.entries(PARAM_CATALOG)
      .map(([path, meta]) => ({ path, ...meta }))
      .filter((p) => !q || p.path.toLowerCase().includes(q) || p.label.toLowerCase().includes(q) || p.module.toLowerCase().includes(q));
  }, [search]);

  const allOutputDocs = useMemo(() => {
    const seen = new Set();
    const merged = [];
    const pushUnique = (item) => {
      if (!item || !item.scale || !item.variable) return;
      const key = `${item.scale}.${item.variable}`;
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(item);
    };

    for (const item of OUTPUT_VARIABLES_REFERENCE || []) pushUnique(item);
    for (const item of DERIVED_OUTPUT_DOCS) pushUnique(item);

    for (const scale of Object.keys(availableVars || {}).sort()) {
      const vars = Array.isArray(availableVars[scale]) ? availableVars[scale] : [];
      for (const v of vars) {
        pushUnique(inferUnitAndMeaning(scale, v));
      }
    }
    return merged;
  }, [availableVars]);

  const varList = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allOutputDocs;
    return allOutputDocs.filter(
      (o) =>
        String(o.scale || '').toLowerCase().includes(q) ||
        String(o.variable || '').toLowerCase().includes(q) ||
        String(o.meaning || '').toLowerCase().includes(q)
    );
  }, [search, allOutputDocs]);

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
          <SegoeIcon name="BookOpen" className="text-base text-[#2d7a22]" />
          <span>Documentations: Core Palm Model Schema &amp; Science</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'architecture', label: 'Model Overview & Schema', icon: 'Cpu' },
            { id: 'science', label: 'FSPM Process Flux', icon: 'Sprout' },
            { id: 'params', label: 'Parameter Encyclopedia', icon: 'Sliders' },
            { id: 'outputs', label: 'Output Variables', icon: 'Activity' }
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSubView(t.id)}
              className={`px-3 py-1.5 text-[13px] font-medium flex items-center gap-1.5 ${
                subView === t.id ? 'ws-btn-primary' : 'ws-btn text-slate-700'
              }`}
            >
              <SegoeIcon name={t.icon} className="text-sm" />
              {t.label}
            </button>
          ))}
          {!isUndocked && onUndock && (
            <button onClick={onUndock} className="ws-btn px-2.5 py-1.5 text-[13px]" title="Undock Wiki">
              <SegoeIcon name="ExternalLink" className="text-sm" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {subView === 'architecture' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-white border border-[#d5ddd3] rounded-md p-4">
              <div className="text-[13px] font-semibold text-slate-800 mb-3">
                Core Palm Model Pipeline (Click Inputs, Processes, or Outputs to inspect schema):
              </div>
              <svg viewBox="0 0 760 250" className="w-full h-auto bg-[#fbfcfa] border border-[#e5e9e2] rounded">
                <defs>
                  <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#2d7a22" />
                  </marker>
                </defs>
                <line x1="215" y1="125" x2="265" y2="125" stroke="#2d7a22" strokeWidth="2.5" markerEnd="url(#arrow)" />
                <line x1="495" y1="125" x2="545" y2="125" stroke="#ea580c" strokeWidth="2.5" markerEnd="url(#arrow)" />

                {[
                  { id: 'inputs', x: 20, y: 45, w: 195, h: 160, title: '1. Model Inputs', sub: 'Weather + Soil + Params', detail: 'Daily T, RH, Rg, Rain, Wind', color: '#2d7a22' },
                  { id: 'processes', x: 265, y: 35, w: 230, h: 180, title: '2. Core Palm Engine', sub: 'XPalm.jl / PlantSimEngine', detail: 'LAI, PAR, FTSW, RUE, Yield', color: '#1d5415' },
                  { id: 'outputs', x: 545, y: 45, w: 195, h: 160, title: '3. MTG Outputs', sub: 'Scene, Soil, Plant, Organs', detail: 'Bunch Yield, LAI, FTSW, Oil', color: '#ea580c' }
                ].map((n) => {
                  const active = selectedArch === n.id;
                  return (
                    <g key={n.id} onClick={() => setSelectedArch(n.id)} className="cursor-pointer">
                      <rect
                        x={n.x}
                        y={n.y}
                        width={n.w}
                        height={n.h}
                        rx="8"
                        fill={active ? '#f1f8ef' : '#ffffff'}
                        stroke={active ? '#ea580c' : n.color}
                        strokeWidth={active ? 3 : 2}
                      />
                      <text x={n.x + n.w / 2} y={n.y + 56} textAnchor="middle" fontSize="14" fontWeight="bold" fill="#0f172a">
                        {n.title}
                      </text>
                      <text x={n.x + n.w / 2} y={n.y + 82} textAnchor="middle" fontSize="12" fill="#1d5415">
                        {n.sub}
                      </text>
                      <text x={n.x + n.w / 2} y={n.y + 110} textAnchor="middle" fontSize="11" fill="#475569">
                        {n.detail}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="bg-white border border-[#d5ddd3] rounded-md p-4 space-y-2.5 text-[13px]">
              <div className="font-semibold text-base text-[#1d5415]">{ARCH_NODES[selectedArch].title}</div>
              <div className="font-mono text-[13px] text-[#ea580c]">{ARCH_NODES[selectedArch].subtitle}</div>
              <p className="text-slate-700 leading-relaxed">{ARCH_NODES[selectedArch].desc}</p>
              {selectedArch === 'processes' && (
                <div className="pt-2 border-t border-[#e5e9e2]">
                  <div className="font-semibold text-slate-700 mb-1.5">XPalm.jl Core Engine Diagram</div>
                  <a
                    href="https://github.com/PalmStudio/XPalm.jl/raw/main/docs/src/assets/xpalm.svg"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block bg-white border border-[#d5ddd3] rounded p-2 hover:border-[#2d7a22]"
                    title="Open full XPalm.jl architecture diagram"
                  >
                    <img
                      src="https://github.com/PalmStudio/XPalm.jl/raw/main/docs/src/assets/xpalm.svg"
                      alt="XPalm.jl Core Palm Engine Diagram"
                      className="w-full h-auto max-h-72 object-contain"
                    />
                  </a>
                </div>
              )}
              <div className="pt-2 border-t border-[#e5e9e2]">
                <div className="font-semibold text-slate-700 mb-1.5">Schema Components</div>
                <div className="flex flex-col gap-1.5">
                  {ARCH_NODES[selectedArch].endpoints.map((ep) => (
                    <span key={ep} className="font-mono text-[13px] bg-[#f3f5f3] px-2 py-1 rounded border border-[#d5ddd3]">
                      {ep}
                    </span>
                  ))}
                </div>
              </div>
              <div className="pt-2 border-t border-[#e5e9e2]">
                <div className="font-semibold text-slate-700 mb-1.5">MTG Scales / Data Objects</div>
                <div className="flex flex-wrap gap-1.5">
                  {ARCH_NODES[selectedArch].files.map((f) => (
                    <span key={f} className="font-mono text-[13px] bg-[#fff7ed] px-2 py-0.5 rounded border border-[#fed7aa]">
                      {f}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {subView === 'science' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2 bg-white border border-[#c5cec1] rounded p-3 space-y-2">
              <div className="text-[13px] font-bold text-slate-700">
                Daily Timestep Organ Flux &amp; Physiological Pipeline (Click any box):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {FSPM_PROCESSES.map((proc) => (
                  <button
                    key={proc.id}
                    onClick={() => setSelectedProc(proc)}
                    className={`text-left p-3 rounded border transition-all ${
                      selectedProc.id === proc.id
                        ? 'bg-[#f1f8ef] border-2 border-[#2d7a22] shadow-sm'
                        : 'bg-[#fbfcfa] border-[#c5cec1] hover:border-[#2d7a22]'
                    }`}
                  >
                    <div className="font-bold text-[13px] text-[#1d5415]">{proc.title}</div>
                    <div className="font-mono text-[13px] text-slate-600 mt-1">{proc.eq}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white border border-[#c5cec1] rounded p-3 space-y-3 text-[13px]">
              <div className="font-bold text-sm text-[#1d5415]">{selectedProc.title}</div>
              <div className="font-mono text-[13px] bg-[#eef1ec] p-2 rounded border border-[#c5cec1]">
                {selectedProc.eq}
              </div>
              <div>
                <div className="font-bold text-slate-700 mb-1">Governing Parameters (1-Click Edit)</div>
                <div className="space-y-1">
                  {selectedProc.params.map((p) => (
                    <button
                      key={p}
                      onClick={() => onJumpToParam?.(p)}
                      className="w-full text-left ws-btn px-2 py-1 rounded font-mono text-[13px] flex items-center justify-between"
                    >
                      <span>{p}</span>
                      <span className="text-[#2d7a22] font-sans font-semibold">Edit in Tree &rarr;</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-bold text-slate-700 mb-1">Output Variables (1-Click Plot)</div>
                <div className="space-y-1">
                  {selectedProc.outputs.map((o) => (
                    <button
                      key={`${o.scale}.${o.variable}`}
                      onClick={() => onPlotVariable?.(o)}
                      className="w-full text-left ws-btn px-2 py-1 rounded font-mono text-[13px] flex items-center justify-between"
                    >
                      <span>{o.scale}.{o.variable}</span>
                      <span className="text-[#ea580c] font-sans font-semibold">Plot &rarr;</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {(subView === 'params' || subView === 'outputs') && (
          <div className="bg-white border border-[#c5cec1] rounded p-3 space-y-2">
            <div className="relative max-w-sm">
              <SegoeIcon name="Search" className="text-sm text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter encyclopedia..."
                className="w-full pl-9 pr-3 py-1.5 text-[13px] border border-[#cbd5cb] rounded-md"
              />
            </div>

            {subView === 'params' ? (
              <table className="w-full text-[13px]">
                <thead className="bg-[#f4f6f4] border-b border-[#d5ddd3] text-[13px] uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left">Parameter</th>
                    <th className="px-3 py-2 text-left">Module</th>
                    <th className="px-3 py-2 text-left">Unit / Bounds</th>
                    <th className="px-3 py-2 text-left">Definition &amp; Sensitivity</th>
                  </tr>
                </thead>
                <tbody>
                  {paramList.map((p) => (
                    <tr key={p.path} className="border-b border-[#e5e9e2] hover:bg-[#f7f9f6]">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{p.label}</div>
                        <button
                          onClick={() => onJumpToParam?.(p.path)}
                          className="font-mono text-[13px] text-[#2d7a22] hover:underline"
                        >
                          {p.path}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{p.module}</td>
                      <td className="px-3 py-2 font-mono text-[13px]">
                        {p.unit} [{p.min}..{p.max}]
                      </td>
                      <td className="px-3 py-2 text-slate-700">
                        <div>{p.desc}</div>
                        <div className="text-[13px] text-[#ea580c] mt-0.5">{p.sensitivity}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-[13px]">
                <thead className="bg-[#f4f6f4] border-b border-[#d5ddd3] text-[13px] uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2 text-left">Scale</th>
                    <th className="px-3 py-2 text-left">Variable</th>
                    <th className="px-3 py-2 text-left">Unit</th>
                    <th className="px-3 py-2 text-left">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {varList.map((v) => (
                    <tr key={`${v.scale}.${v.variable}`} className="border-b border-[#e5e9e2] hover:bg-[#f7f9f6]">
                      <td className="px-3 py-2 font-mono font-semibold text-[#1d5415]">{v.scale}</td>
                      <td className="px-3 py-2 font-mono">{v.variable}</td>
                      <td className="px-3 py-2 font-mono text-slate-600">{v.unit}</td>
                      <td className="px-3 py-2 text-slate-700">{v.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
