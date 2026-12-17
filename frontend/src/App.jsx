import { API_BASE } from './api';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { SegoeIcon } from './components/SegoeIcon';
import { BrandLogo } from './components/BrandLogo';
import OpenMeteoModal from './components/OpenMeteoModal';
import { SplashOverlay } from './components/SplashOverlay';
import { ErrorToastDrawer } from './components/ErrorToastDrawer';
import { SkeletonCard } from './components/Skeleton';
import { ParameterDesigner } from './components/ParameterDesigner';
import { DataSpreadsheet } from './components/DataSpreadsheet';
import { PhysiologicalPlotter } from './components/PhysiologicalPlotter';
import { ValidationCalibrationStudio } from './components/ValidationCalibrationStudio';
import { BlockMapStudio } from './components/BlockMapStudio';
import { SiteLibraryAndPopulation } from './components/SiteLibraryAndPopulation';
import { FileManagerPanel } from './components/FileManagerPanel';
import { JuliaConsolePanel } from './components/JuliaConsolePanel';
import { WikiArchitecturePanel } from './components/WikiArchitecturePanel';
import {
  detectWeatherRhIssues,
  normalizeWeatherRh,
  parseApiError
} from './utils/errorHelpers';
import {
  broadcastState,
  subscribeBus,
  saveSharedSnapshot,
  loadSharedSnapshot
} from './utils/syncBus';

function setNested(obj, dotPath, value) {
  const parts = dotPath.split('.');
  const clone = structuredClone(obj || {});
  let cur = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur[k] = { ...cur[k] };
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
  return clone;
}

const DEFAULT_SELECTED_VARS = {
  Scene: ['lai', 'aPPFD'],
  Soil: ['ftsw', 'transpiration'],
  Plant: ['biomass_bunch_harvested', 'leaf_area', 'aPPFD']
};

export default function App() {
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const undockedPanel = urlParams.get('panel'); // null in main studio, or panel name

  const [splashVisible, setSplashVisible] = useState(!undockedPanel);
  const [stages, setStages] = useState([
    { id: 'health', label: 'Connecting to Julia SMP Engine (/api/health)', status: 'active', detail: '' },
    { id: 'defaults', label: 'Loading XPalm.jl & PlantSimEngine Process Graph', status: 'pending', detail: '' },
    { id: 'state', label: 'Hydrating Estate Block Library & File Store', status: 'pending', detail: '' }
  ]);

  const [health, setHealth] = useState({ threads: 16, julia_version: '1.13' });
  const [parameters, setParameters] = useState(() => loadSharedSnapshot('parameters') || {});
  const [defaultParameters, setDefaultParameters] = useState({});
  const [parameterDocs, setParameterDocs] = useState({});
  const [availableVars, setAvailableVars] = useState({});
  const [selectedVars, setSelectedVars] = useState(() => loadSharedSnapshot('selectedVars') || DEFAULT_SELECTED_VARS);
  const [weather, setWeather] = useState(() => loadSharedSnapshot('weather') || []);
  const [blocks, setBlocks] = useState([]);
  const [activeBlock, setActiveBlock] = useState(() => loadSharedSnapshot('activeBlock') || null);
  const [versionsByBlock, setVersionsByBlock] = useState({});
  const [observedByBlock, setObservedByBlock] = useState(() => loadSharedSnapshot('observedByBlock') || {});
  const [results, setResults] = useState(() => loadSharedSnapshot('results') || {});
  const [compareResults, setCompareResults] = useState(null);
  const [kpis, setKpis] = useState(() => loadSharedSnapshot('kpis') || {});
  const [files, setFiles] = useState([]);

  const [activeTab, setActiveTab] = useState('plotter');
  const [resultsScale, setResultsScale] = useState('Plant');
  const [loadingInit, setLoadingInit] = useState(true);
  const [simRunning, setSimRunning] = useState(false);
  const [fetchingWeather, setFetchingWeather] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [openMeteoModalOpen, setOpenMeteoModalOpen] = useState(false);
  const [errorToast, setErrorToast] = useState(null);
  const [focusParamPath, setFocusParamPath] = useState(null);
  const [highlightCell, setHighlightCell] = useState(null);
  const [queuedCalibParams, setQueuedCalibParams] = useState([]);
  const [lastSimElapsed, setLastSimElapsed] = useState(() => loadSharedSnapshot('lastSimElapsed') || null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = Number(localStorage.getItem('xpalm_sidebar_width'));
    return Number.isFinite(saved) && saved >= 260 && saved <= 640 ? saved : 340;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [statusNotice, setStatusNotice] = useState(null);

  const notifyStatus = useCallback((msg) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  const updateStage = (id, status, detail = '') => {
    setStages((prev) => prev.map((s) => (s.id === id ? { ...s, status, detail } : s)));
  };

  const rhIssues = useMemo(() => detectWeatherRhIssues(weather), [weather]);

  const runSimulation = useCallback(
    async (overrideParams = null, overrideWeather = null, overrideBlock = null) => {
      const p = overrideParams || parameters;
      const w = overrideWeather || weather;
      const b = overrideBlock || activeBlock;
      if (!p || !Object.keys(p).length || !w?.length) return;

      setSimRunning(true);
      const t0 = performance.now();
      try {
        const res = await fetch(`${API_BASE}/api/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            block_id: b?.id || '',
            parameters: p,
            weather: w,
            variables: selectedVars,
            sim_start: b?.sim_start || '',
            sim_end: b?.sim_end || ''
          })
        });
        const data = await res.json();
        if (!res.ok || data.status === 'error') {
          setErrorToast(parseApiError(data));
          return;
        }
        const elapsed = data.elapsed_sec ?? ((performance.now() - t0) / 1000).toFixed(2);
        setResults(data.results || {});
        setKpis(data.kpis || {});
        setLastSimElapsed(elapsed);
        saveSharedSnapshot('results', data.results || {});
        saveSharedSnapshot('kpis', data.kpis || {});
        saveSharedSnapshot('lastSimElapsed', elapsed);
        broadcastState('results', data.results || {});
      } catch (err) {
        setErrorToast(parseApiError(err));
      } finally {
        setSimRunning(false);
      }
    },
    [parameters, weather, activeBlock, selectedVars]
  );

  const refreshFiles = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/files`);
      const data = await res.json();
      if (data.files) setFiles(data.files);
    } catch {
      // ignore
    }
  }, []);

  // Boot sequence
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        updateStage('health', 'active');
        const hRes = await fetch(`${API_BASE}/api/health`);
        const hData = await hRes.json();
        if (cancelled) return;
        setHealth(hData);
        updateStage('health', 'done', `${hData.threads} threads`);

        updateStage('defaults', 'active');
        const [defRes, varRes] = await Promise.all([fetch(`${API_BASE}/api/defaults`), fetch(`${API_BASE}/api/variables`)]);
        const defData = await defRes.json();
        const varData = await varRes.json();
        if (cancelled) return;
        setDefaultParameters(defData.parameters || {});
        setParameterDocs(defData.parameter_docs || {});
        setAvailableVars(varData || {});
        if (!undockedPanel || !Object.keys(parameters).length) {
          setParameters(defData.parameters || {});
          saveSharedSnapshot('parameters', defData.parameters || {});
        }
        if (!undockedPanel || !weather.length) {
          setWeather(defData.weather || []);
          saveSharedSnapshot('weather', defData.weather || []);
        }
        updateStage('defaults', 'done', `${Object.keys(varData || {}).length} scales`);

        updateStage('state', 'active');
        const [stRes, filesRes] = await Promise.all([fetch(`${API_BASE}/api/state`), fetch(`${API_BASE}/api/files`)]);
        const stData = await stRes.json();
        const filesData = await filesRes.json();
        if (cancelled) return;
        const allBlocks = stData.blocks || [];
        setBlocks(allBlocks);
        setVersionsByBlock(stData.versions || {});
        setObservedByBlock(stData.observed || {});
        setFiles(filesData.files || []);

        const lastSim = stData.last_simulation;
        const matchedBlock = lastSim?.block_id
          ? allBlocks.find((b) => b.id === lastSim.block_id) || allBlocks[0] || null
          : allBlocks[0] || null;

        if (!undockedPanel || !activeBlock) {
          setActiveBlock(matchedBlock);
          saveSharedSnapshot('activeBlock', matchedBlock);
        }

        if (lastSim?.results && Object.keys(lastSim.results).length > 0) {
          setResults(lastSim.results);
          setKpis(lastSim.kpis || {});
          saveSharedSnapshot('results', lastSim.results);
          saveSharedSnapshot('kpis', lastSim.kpis || {});
          if (lastSim.elapsed_sec !== undefined) {
            setLastSimElapsed(lastSim.elapsed_sec);
            saveSharedSnapshot('lastSimElapsed', lastSim.elapsed_sec);
          }
          if (lastSim.parameters && Object.keys(lastSim.parameters).length > 0) {
            setParameters(lastSim.parameters);
            saveSharedSnapshot('parameters', lastSim.parameters);
          }
          if (Array.isArray(lastSim.weather) && lastSim.weather.length > 0) {
            setWeather(lastSim.weather);
            saveSharedSnapshot('weather', lastSim.weather);
          }
        }
        updateStage('state', 'done', `${allBlocks.length} blocks`);
      } catch (err) {
        setErrorToast(parseApiError(err));
      } finally {
        if (!cancelled) {
          setLoadingInit(false);
          setTimeout(() => setSplashVisible(false), 350);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sidebar drag resizer
  useEffect(() => {
    if (!isResizingSidebar) return;
    const onMove = (e) => {
      const next = Math.min(640, Math.max(260, e.clientX - 12));
      setSidebarWidth(next);
    };
    const onUp = () => {
      setIsResizingSidebar(false);
      localStorage.setItem('xpalm_sidebar_width', String(sidebarWidth));
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isResizingSidebar, sidebarWidth]);

  // Cross-tab BroadcastChannel listener
  useEffect(() => {
    return subscribeBus((msg) => {
      if (msg.type === 'parameters') setParameters(msg.payload);
      else if (msg.type === 'weather') setWeather(msg.payload);
      else if (msg.type === 'results') setResults(msg.payload);
      else if (msg.type === 'activeBlock') setActiveBlock(msg.payload);
      else if (msg.type === 'selectedVars') setSelectedVars(msg.payload);
      else if (msg.type === 'observedByBlock') setObservedByBlock(msg.payload);
      else if (msg.type === 'triggerSim' && !undockedPanel) {
        runSimulation();
      }
    });
  }, [undockedPanel, runSimulation]);

  const handleParamChange = (dotPath, value) => {
    setParameters((prev) => {
      const next = setNested(prev, dotPath, value);
      saveSharedSnapshot('parameters', next);
      broadcastState('parameters', next);
      return next;
    });
  };

  const handleWeatherChange = (nextRows) => {
    setWeather(nextRows);
    saveSharedSnapshot('weather', nextRows);
    broadcastState('weather', nextRows);
  };

  const handleUndock = (panelName) => {
    saveSharedSnapshot('parameters', parameters);
    saveSharedSnapshot('weather', weather);
    saveSharedSnapshot('results', results);
    saveSharedSnapshot('activeBlock', activeBlock);
    saveSharedSnapshot('selectedVars', selectedVars);
    saveSharedSnapshot('observedByBlock', observedByBlock);
    if (window.__TAURI_INTERNALS__) {
      new WebviewWindow(`undock-${panelName}-${Date.now()}`, {
        url: `/?panel=${panelName}`,
        title: `ClimSmart XPalm Studio — ${panelName}`,
        width: 1200,
        height: 800,
      });
    } else {
      window.open(`/?panel=${panelName}`, '_blank', 'popup=yes,width=1200,height=800');
    }
  };

  const handleFetchOpenMeteo = async (config) => {
    if (!config) {
      setOpenMeteoModalOpen(true);
      return;
    }
    setFetchingWeather(true);
    try {
      const res = await fetch(`${API_BASE}/api/weather/fetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config)
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        setErrorToast(parseApiError(data));
        return;
      }
      const incoming = data.weather || [];
      if (config.mode === 'merge' && Array.isArray(weather) && weather.length > 0) {
        const byDate = new Map(weather.map((r) => [String(r.date).slice(0, 10), r]));
        for (const row of incoming) {
          byDate.set(String(row.date).slice(0, 10), row);
        }
        const merged = Array.from(byDate.values()).sort((a, b) =>
          String(a.date).localeCompare(String(b.date))
        );
        handleWeatherChange(merged);
      } else {
        handleWeatherChange(incoming);
      }
      setOpenMeteoModalOpen(false);
      notifyStatus(`Fetched ${incoming.length} daily records (${data.source || 'Open-Meteo'})`);
    } catch (err) {
      setErrorToast(parseApiError(err));
    } finally {
      setFetchingWeather(false);
    }
  };

  const handleSaveBlock = async (blockPayload) => {
    try {
      const res = await fetch(`${API_BASE}/api/blocks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(blockPayload)
      });
      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        setErrorToast(parseApiError(data));
        return;
      }
      const saved = data.block;
      setBlocks((prev) => {
        const exists = prev.some((b) => b.id === saved.id);
        return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved];
      });
      setActiveBlock(saved);
      saveSharedSnapshot('activeBlock', saved);
      broadcastState('activeBlock', saved);
    } catch (err) {
      setErrorToast(parseApiError(err));
    }
  };

  const handleDeleteBlock = async (id) => {
    try {
      await fetch(`${API_BASE}/api/blocks/delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      const st = await (await fetch(`${API_BASE}/api/state`)).json();
      setBlocks(st.blocks || []);
      setActiveBlock((st.blocks || [])[0] || null);
    } catch (err) {
      setErrorToast(parseApiError(err));
    }
  };

  const handleSaveObserved = async (rows) => {
    if (!activeBlock) return;
    const nextMap = { ...observedByBlock, [activeBlock.id]: rows };
    setObservedByBlock(nextMap);
    saveSharedSnapshot('observedByBlock', nextMap);
    broadcastState('observedByBlock', nextMap);
    await fetch(`${API_BASE}/api/observed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ block_id: activeBlock.id, rows })
    });
  };

  const handleCommitSnapshot = async (overrideParams = null, customLabel = null) => {
    if (!activeBlock) return;
    const label = customLabel || `Snapshot ${new Date().toLocaleTimeString()}`;
    try {
      const res = await fetch(`${API_BASE}/api/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          block_id: activeBlock.id,
          version_tag: `v${(versionsByBlock[activeBlock.id]?.length || 0) + 1}.0`,
          label,
          planting_date: activeBlock.planting_date,
          sim_start: activeBlock.sim_start,
          sim_end: activeBlock.sim_end,
          parameters: overrideParams || parameters,
          variables: selectedVars,
          kpis,
          weather_summary: {
            rows: Array.isArray(weather) ? weather.length : 0,
            start_date: Array.isArray(weather) && weather[0]?.date ? weather[0].date : '',
            end_date: Array.isArray(weather) && weather.length > 0 ? weather[weather.length - 1]?.date || '' : ''
          },
          results: results?.AnnualOutput ? { AnnualOutput: results.AnnualOutput } : {}
        })
      });
      const data = await res.json();
      if (data.status === 'ok') {
        const st = await (await fetch(`${API_BASE}/api/state`)).json();
        setVersionsByBlock(st.versions || {});
        notifyStatus(`Committed snapshot: ${label}`);
      }
    } catch (err) {
      setErrorToast(parseApiError(err));
    }
  };

  const handleSaveFileArtifact = async (category, customContent = null, customFilename = null) => {
    let filename = customFilename;
    let content = customContent;
    if (category === 'parameters') {
      filename = filename || `${activeBlock?.code || 'xpalm'}_params_${Date.now()}.json`;
      content = JSON.stringify(parameters, null, 2);
    } else if (category === 'weather') {
      filename = filename || `${activeBlock?.code || 'xpalm'}_weather_${Date.now()}.csv`;
      if (weather.length) {
        const cols = Object.keys(weather[0]);
        content = [cols.join(','), ...weather.map((r) => cols.map((c) => r[c] ?? '').join(','))].join('\n');
      }
    } else if (category === 'observations') {
      filename = filename || `${activeBlock?.code || 'xpalm'}_obs_${Date.now()}.csv`;
      const obs = observedByBlock[activeBlock?.id] || [];
      content = ['date,scale,variable,value', ...obs.map((r) => `${r.date},${r.scale},${r.variable},${r.value}`)].join('\n');
    } else if (category === 'scripts') {
      filename = filename || `console_script_${Date.now()}.jl`;
    }
    await fetch(`${API_BASE}/api/files/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, filename, content: content || '' })
    });
    await refreshFiles();
    notifyStatus(`Saved ${category}/${filename}`);
  };

  const handleJumpToLocation = (loc) => {
    if (!loc) return;
    if (loc.tab) setActiveTab(loc.tab);
    if (loc.tab === 'weather' && loc.field !== undefined && loc.row_index !== undefined) {
      setHighlightCell({ field: loc.field, row_index: loc.row_index, ts: Date.now() });
    }
    if (loc.param_path) {
      setFocusParamPath(loc.param_path);
    }
  };

  const handleAutoFix = (autoFix, loc) => {
    if (!autoFix) return;
    if (autoFix.type === 'normalize_rh') {
      const fixed = normalizeWeatherRh(weather);
      handleWeatherChange(fixed);
      setErrorToast(null);
      runSimulation(parameters, fixed, activeBlock);
    } else if (autoFix.type === 'sync_dates' && weather.length && activeBlock) {
      const dates = weather.map((r) => String(r.date).slice(0, 10)).sort();
      const updated = { ...activeBlock, sim_start: dates[0], sim_end: dates[dates.length - 1] };
      handleSaveBlock(updated);
      setErrorToast(null);
      runSimulation(parameters, weather, updated);
    }
    if (loc) handleJumpToLocation(loc);
  };

  const handleApplyGeometry = (geoUpdate) => {
    if (!activeBlock) return;
    const updatedBlock = { ...activeBlock, ...geoUpdate };
    handleSaveBlock(updatedBlock);
    let nextParams = setNested(parameters, 'plot.latitude', geoUpdate.latitude);
    nextParams = setNested(nextParams, 'plot.altitude', geoUpdate.altitude);
    setParameters(nextParams);
    saveSharedSnapshot('parameters', nextParams);
    broadcastState('parameters', nextParams);
    setMapModalOpen(false);
  };

  // Render Undocked Standalone Panel Mode
  if (undockedPanel) {
    return (
      <div className="h-screen flex flex-col bg-[#f3f5f3]">
        <div className="bg-white text-slate-800 px-4 py-2 flex items-center justify-between border-b border-slate-200 border-t-[3px] border-t-[#1B5E20] shadow-sm shrink-0">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={28} />
            <span className="font-bold text-sm text-[#1B5E20]">
              ClimSmart <span className="text-[#ea580c]">XPalm Studio</span>
              <span className="text-slate-400 font-normal ml-1.5">· {undockedPanel.toUpperCase()}</span>
            </span>
          </div>
          <div className="flex items-center gap-2 text-[12px] font-mono bg-emerald-50 text-[#1B5E20] border border-emerald-200 px-2.5 py-1 rounded-full">
            <SegoeIcon name="Radio" className="text-sm text-emerald-600 animate-pulse" />
            <span>Docked Sync Active</span>
          </div>
        </div>
        <div className="flex-1 p-3 overflow-hidden">
          {undockedPanel === 'parameters' && (
            <ParameterDesigner
              parameters={parameters}
              defaultParameters={defaultParameters}
              parameterDocs={parameterDocs}
              onChangeParam={handleParamChange}
              isUndocked
            />
          )}
          {undockedPanel === 'weather' && (
            <DataSpreadsheet
              rows={weather}
              onChangeRows={handleWeatherChange}
              editable
              rhIssues={rhIssues}
              onFixRh={() => handleWeatherChange(normalizeWeatherRh(weather))}
              title="Weather & ENSO Spreadsheet"
              exportName="xpalm_weather"
            />
          )}
          {undockedPanel === 'results' && (
            <DataSpreadsheet
              rows={results[resultsScale] || []}
              title={`Simulation Results (${resultsScale})`}
              exportName={`xpalm_${resultsScale}`}
            />
          )}
          {undockedPanel === 'plotter' && (
            <PhysiologicalPlotter
              results={results}
              kpis={kpis}
              availableVars={availableVars}
              selectedVars={selectedVars}
              onChangeSelectedVars={setSelectedVars}
              defaultSelectedVars={DEFAULT_SELECTED_VARS}
              observedRows={observedByBlock[activeBlock?.id] || []}
              isUndocked
            />
          )}
          {undockedPanel === 'console' && (
            <JuliaConsolePanel
              parameters={parameters}
              activeBlock={activeBlock}
              onSaveScript={(txt) => handleSaveFileArtifact('scripts', txt)}
              isUndocked
            />
          )}
          {undockedPanel === 'files' && (
            <FileManagerPanel
              files={files}
              onRefresh={refreshFiles}
              onSaveArtifact={handleSaveFileArtifact}
              isUndocked
            />
          )}
          {undockedPanel === 'wiki' && (
            <WikiArchitecturePanel
              availableVars={availableVars}
              onJumpToParam={(p) => setFocusParamPath(p)}
              isUndocked
            />
          )}
          {undockedPanel === 'map-studio' && (
            <BlockMapStudio
              activeBlock={activeBlock}
              onApplyGeometry={handleApplyGeometry}
              isUndocked
            />
          )}
        </div>
      </div>
    );
  }

  const activeVersions = versionsByBlock[activeBlock?.id] || [];

  return (
    <div className="h-screen flex flex-col bg-[#f3f5f3] overflow-hidden">
      <SplashOverlay stages={stages} visible={splashVisible} />
      <OpenMeteoModal
        isOpen={openMeteoModalOpen}
        onClose={() => setOpenMeteoModalOpen(false)}
        activeBlock={activeBlock}
        onFetchSubmit={handleFetchOpenMeteo}
        isFetching={fetchingWeather}
      />

      {/* Top Application Title Bar */}
      <div className="h-[3px] bg-gradient-to-r from-[#1B5E20] via-[#2d7a22] to-[#ea580c] shrink-0" />
      <header className="bg-white text-slate-800 px-4 py-2 flex items-center justify-between border-b border-slate-200 shadow-sm shrink-0">
        <div className="flex items-center gap-3.5">
          <BrandLogo size={48} />
          <div className="leading-none">
            <div className="font-extrabold text-2xl tracking-tight flex items-center gap-2">
              <span className="text-[#1B5E20]">ClimSmart</span>
              <span className="text-[#ea580c]">XPalm Studio</span>
            </div>
            <div className="text-[11px] font-medium text-slate-500 mt-1">
              Oil Palm Functional-Structural Modeling & Calibration Workstation
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[13px]">
          <span className="font-mono text-[12px] bg-emerald-50 text-[#1B5E20] px-2.5 py-1 rounded-full border border-emerald-200 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Julia {health.julia_version} · {health.threads} SMP Threads
          </span>
          <a
            href="/docs"
            target="_blank"
            rel="noopener noreferrer"
            className="ws-btn px-3 py-1.5 rounded text-[13px] font-semibold text-slate-700 hover:text-[#1B5E20] flex items-center gap-1.5 transition-colors"
            title="Open Swagger / OpenAPI Documentation (/docs)"
          >
            <SegoeIcon name="ExternalLink" className="text-sm text-[#1B5E20]" />
            API Docs
          </a>
          <button
            onClick={() => setHistoryOpen((o) => !o)}
            className="ws-btn px-3 py-1.5 rounded text-[13px] font-semibold text-slate-700 hover:text-[#ea580c] flex items-center gap-1.5 transition-colors"
          >
            <SegoeIcon name="History" className="text-sm text-[#ea580c]" />
            History ({activeVersions.length})
          </button>
        </div>
      </header>

      {/* Enterprise Action Toolbar */}
      <div className="ws-bevel-toolbar px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-[13px] shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="ws-btn px-2.5 py-1.5 flex items-center gap-1.5 text-slate-700"
            title={sidebarCollapsed ? 'Show Parameter Designer' : 'Collapse Parameter Designer'}
          >
            <SegoeIcon name={sidebarCollapsed ? 'PanelLeftOpen' : 'PanelLeftClose'} className="text-sm" />
            <span className="hidden xl:inline font-medium">{sidebarCollapsed ? 'Parameters' : 'Hide Panel'}</span>
          </button>

          <div className="h-5 w-px bg-slate-200 hidden sm:block" />

          <div className="flex items-center gap-2">
            <label className="font-semibold text-slate-700">Block</label>
            <select
              value={activeBlock?.id || ''}
              onChange={(e) => {
                const found = blocks.find((b) => b.id === e.target.value);
                if (found) {
                  setActiveBlock(found);
                  saveSharedSnapshot('activeBlock', found);
                  broadcastState('activeBlock', found);
                }
              }}
              className="bg-white border border-slate-300 rounded px-2.5 py-1.5 font-medium text-slate-800 text-[13px]"
            >
              {blocks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} - {b.name} ({b.area_ha} ha)
                </option>
              ))}
            </select>
          </div>

          {activeBlock && (
            <div className="flex items-center gap-1.5 text-[13px] text-slate-700">
              <span className="font-semibold text-slate-600">Model Time Span:</span>
              <input
                type="date"
                title="Model Simulation Start Date"
                value={activeBlock.sim_start || ''}
                onChange={(e) => setActiveBlock((b) => ({ ...b, sim_start: e.target.value }))}
                className="bg-white border border-slate-300 rounded px-2 py-1 font-mono text-[13px]"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                title="Model Simulation End Date"
                value={activeBlock.sim_end || ''}
                onChange={(e) => setActiveBlock((b) => ({ ...b, sim_end: e.target.value }))}
                className="bg-white border border-slate-300 rounded px-2 py-1 font-mono text-[13px]"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => runSimulation()}
            disabled={simRunning}
            className="ws-btn-primary px-3.5 py-1.5 font-semibold flex items-center gap-2 disabled:opacity-60"
          >
            <SegoeIcon name={simRunning ? 'Loader2' : 'Play'} className={`text-sm ${simRunning ? 'animate-spin' : ''}`} />
            {simRunning ? 'Simulating...' : 'Run Simulation'}
          </button>

          <button
            onClick={() => setOpenMeteoModalOpen(true)}
            disabled={fetchingWeather}
            className="ws-btn px-3 py-1.5 font-semibold flex items-center gap-2 text-slate-700"
          >
            <SegoeIcon
              name={fetchingWeather ? 'Loader2' : 'CloudDownload'}
              className={`text-sm ${fetchingWeather ? 'animate-spin text-slate-600' : 'text-[#0284c7]'}`}
            />
            Fetch Open-Meteo
          </button>

          <button
            onClick={() => handleCommitSnapshot()}
            className="ws-btn-orange px-3 py-1.5 font-semibold flex items-center gap-2"
          >
            <SegoeIcon name="Save" className="text-sm" /> Commit Snapshot
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className={`flex-1 flex overflow-hidden p-3 ${isResizingSidebar ? '' : ''}`}>
        {/* Left Sidebar: Parameter Designer (Resizable) */}
        {!sidebarCollapsed && (
          <>
            <aside
              style={{ width: `${sidebarWidth}px` }}
              className="shrink-0 h-full overflow-hidden"
            >
              <ParameterDesigner
                parameters={parameters}
                defaultParameters={defaultParameters}
                parameterDocs={parameterDocs}
                loading={loadingInit}
                onChangeParam={handleParamChange}
                onSendToCalibrator={(spec) => {
                  setQueuedCalibParams((q) => [...q, spec]);
                  setActiveTab('calibration');
                }}
                focusParamPath={focusParamPath}
                onUndock={() => handleUndock('parameters')}
              />
            </aside>
            <div
              onMouseDown={() => setIsResizingSidebar(true)}
              title="Drag to resize Parameter Designer width"
              className={`w-2 shrink-0 cursor-col-resize flex items-center justify-center group ${
                isResizingSidebar ? 'bg-[#2d7a22]/25' : 'hover:bg-[#2d7a22]/15'
              }`}
            >
              <div className="w-0.5 h-10 rounded-full bg-slate-300 group-hover:bg-[#2d7a22]" />
            </div>
          </>
        )}

        {/* Right Workbench */}
        <main className={`flex-1 flex flex-col min-w-0 overflow-hidden ${sidebarCollapsed ? '' : 'pl-1'}`}>
          {/* Workbench Tabs */}
          <div className="flex items-center justify-between gap-2 mb-2.5 shrink-0 bg-white border border-[#d5ddd3] rounded-md px-2 pt-1.5 shadow-sm">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {[
                { id: 'plotter', label: 'Plotter', icon: 'Activity', undock: 'plotter' },
                { id: 'weather', label: 'Weather', icon: 'Table2', undock: 'weather', badge: rhIssues.length || null },
                { id: 'results', label: 'Model Output', icon: 'FileSpreadsheet', undock: 'results' },
                { id: 'calibration', label: 'Calibration & Sensitivity', icon: 'Target' },
                { id: 'site-library', label: 'Field', icon: 'MapPin' },
                { id: 'console', label: 'Julia Console', icon: 'Terminal', undock: 'console' },
                { id: 'files', label: 'File', icon: 'Folder', undock: 'files' },
                { id: 'wiki', label: 'Documentations', icon: 'BookOpen', undock: 'wiki' }
              ].map((t) => {
                const isActive = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setActiveTab(t.id)}
                    className={`shrink-0 px-3 py-2 text-[13px] font-semibold flex items-center gap-2 border-b-2 transition-colors rounded-t ${
                      isActive
                        ? 'border-[#1B5E20] text-[#1B5E20] bg-[#f1f8ef]'
                        : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <SegoeIcon name={t.icon} className="text-sm" />
                    <span>{t.label}</span>
                    {t.badge ? (
                      <span className="bg-red-600 text-white text-[13px] font-mono px-1.5 py-0.5 rounded-full leading-none">{t.badge}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {['plotter', 'weather', 'results', 'console', 'files', 'wiki'].includes(activeTab) && (
              <button
                onClick={() => handleUndock(activeTab)}
                className="ws-btn px-2.5 py-1 mb-1.5 text-[13px] font-medium flex items-center gap-1.5 text-slate-700 shrink-0"
              >
                <SegoeIcon name="ExternalLink" className="text-[13px]" /> Undock
              </button>
            )}
          </div>

          {/* Active Workbench Content */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab === 'plotter' && (
              <PhysiologicalPlotter
                results={results}
                compareResults={compareResults}
                kpis={kpis}
                availableVars={availableVars}
                selectedVars={selectedVars}
                onChangeSelectedVars={setSelectedVars}
                defaultSelectedVars={DEFAULT_SELECTED_VARS}
                observedRows={observedByBlock[activeBlock?.id] || []}
                loading={loadingInit}
                onUndock={() => handleUndock('plotter')}
              />
            )}

            {activeTab === 'weather' && (
              <DataSpreadsheet
                rows={weather}
                onChangeRows={handleWeatherChange}
                editable
                loading={loadingInit}
                rhIssues={rhIssues}
                onFixRh={(iss) => {
                  const fixed = normalizeWeatherRh(weather);
                  handleWeatherChange(fixed);
                  if (iss) setHighlightCell({ field: iss.col, row_index: iss.rowIndex, ts: Date.now() });
                }}
                highlightCell={highlightCell}
                title="Weather & ENSO Meteo Spreadsheet"
                exportName="xpalm_weather"
              />
            )}

            {activeTab === 'results' && (
              <div className="flex flex-col h-full gap-2.5">
                <div className="flex flex-wrap items-center gap-2 text-[13px] bg-white px-3.5 py-2 rounded-md border border-[#d5ddd3] shadow-sm shrink-0">
                  <span className="font-semibold text-slate-700 mr-1">MTG Scale:</span>
                  {Object.keys(results).map((sc) => (
                    <button
                      key={sc}
                      onClick={() => setResultsScale(sc)}
                      className={`px-3 py-1 rounded font-mono text-[13px] font-medium ${
                        resultsScale === sc ? 'ws-btn-primary' : 'ws-btn text-slate-700'
                      }`}
                    >
                      {sc} ({(results[sc] || []).length})
                    </button>
                  ))}
                </div>
                <div className="flex-1 min-h-0">
                  <DataSpreadsheet
                    rows={results[resultsScale] || []}
                    loading={loadingInit}
                    title={`Simulation Results - ${resultsScale}`}
                    exportName={`xpalm_results_${resultsScale}`}
                  />
                </div>
              </div>
            )}

            {activeTab === 'calibration' && (
              <ValidationCalibrationStudio
                activeBlock={activeBlock}
                parameters={parameters}
                weather={weather}
                results={results}
                observedRows={observedByBlock[activeBlock?.id] || []}
                onSaveObserved={handleSaveObserved}
                onApplyCalibratedParams={(p) => {
                  setParameters(p);
                  saveSharedSnapshot('parameters', p);
                  broadcastState('parameters', p);
                  runSimulation(p, weather, activeBlock);
                }}
                onCommitSnapshot={(p, lbl) => handleCommitSnapshot(p, lbl)}
                onApiError={(err) => setErrorToast(parseApiError(err))}
                queuedCalibParams={queuedCalibParams}
                availableVars={availableVars}
              />
            )}

            {activeTab === 'site-library' && (
              <SiteLibraryAndPopulation
                blocks={blocks}
                activeBlock={activeBlock}
                onSelectBlock={(b) => {
                  setActiveBlock(b);
                  saveSharedSnapshot('activeBlock', b);
                  broadcastState('activeBlock', b);
                }}
                onSaveBlock={handleSaveBlock}
                onDeleteBlock={handleDeleteBlock}
                onOpenMapStudio={() => setMapModalOpen(true)}
                parameters={parameters}
                weather={weather}
                results={results}
                onApiError={(err) => setErrorToast(parseApiError(err))}
              />
            )}

            {activeTab === 'console' && (
              <JuliaConsolePanel
                parameters={parameters}
                activeBlock={activeBlock}
                onSaveScript={(txt) => handleSaveFileArtifact('scripts', txt)}
                onUndock={() => handleUndock('console')}
              />
            )}

            {activeTab === 'files' && (
              <FileManagerPanel
                files={files}
                loading={loadingInit}
                onRefresh={refreshFiles}
                onSaveArtifact={handleSaveFileArtifact}
                onLoadArtifact={(file, content) => {
                  try {
                    if (file.category === 'parameters') {
                      const p = JSON.parse(content);
                      setParameters(p);
                      saveSharedSnapshot('parameters', p);
                      broadcastState('parameters', p);
                      notifyStatus(`Loaded parameters from ${file.name}`);
                    } else if (file.category === 'weather') {
                      const lines = content.trim().split(/\r?\n/);
                      if (lines.length > 1) {
                        const headers = lines[0].split(',').map((h) => h.trim());
                        const parsed = lines.slice(1).map((line) => {
                          const vals = line.split(',');
                          const row = {};
                          headers.forEach((h, idx) => {
                            const raw = (vals[idx] ?? '').trim();
                            row[h] = h === 'date' ? raw : Number(raw);
                          });
                          return row;
                        });
                        handleWeatherChange(parsed);
                        notifyStatus(`Loaded ${parsed.length} weather rows from ${file.name}`);
                      }
                    } else if (file.category === 'observations') {
                      const lines = content.trim().split(/\r?\n/);
                      if (lines.length > 1) {
                        const parsed = lines.slice(1).map((line) => {
                          const [date, scale, variable, value] = line.split(',');
                          return { date, scale, variable, value: Number(value) };
                        });
                        handleSaveObserved(parsed);
                        notifyStatus(`Loaded ${parsed.length} observations from ${file.name}`);
                      }
                    }
                  } catch {
                    // ignore malformed file
                  }
                }}
                onRenameFile={async (path, newName) => {
                  await fetch(`${API_BASE}/api/files/rename`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path, new_name: newName })
                  });
                  refreshFiles();
                }}
                onDeleteFile={async (path) => {
                  await fetch(`${API_BASE}/api/files/delete`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ path })
                  });
                  refreshFiles();
                }}
                onUndock={() => handleUndock('files')}
              />
            )}

            {activeTab === 'wiki' && (
              <WikiArchitecturePanel
                availableVars={availableVars}
                onJumpToParam={(p) => setFocusParamPath(p)}
                onPlotVariable={() => setActiveTab('plotter')}
                onUndock={() => handleUndock('wiki')}
              />
            )}
          </div>
        </main>
      </div>

      {/* Block Map Studio Modal */}
      {mapModalOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-6xl h-[85vh]">
            <BlockMapStudio
              activeBlock={activeBlock}
              onApplyGeometry={handleApplyGeometry}
              onUndock={() => handleUndock('map-studio')}
              onClose={() => setMapModalOpen(false)}
            />
          </div>
        </div>
      )}

      {/* History Drawer */}
      {historyOpen && (
        <div className="fixed inset-y-0 right-0 z-40 w-[420px] max-w-full bg-[#f8faf8] border-l border-[#d5ddd3] shadow-2xl flex flex-col">
          <div className="ws-panel-header px-4 py-3 flex items-center justify-between">
            <span className="font-semibold text-sm flex items-center gap-2 text-slate-800">
              <SegoeIcon name="History" className="text-base text-[#ea580c]" />
              Version Snapshots ({activeVersions.length})
            </span>
            <button onClick={() => setHistoryOpen(false)} className="ws-btn p-1.5">
              <SegoeIcon name="X" className="text-sm" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            {loadingInit ? (
              <SkeletonCard rows={3} />
            ) : activeVersions.length === 0 ? (
              <div className="text-[13px] text-slate-500 text-center py-10">
                No snapshots committed for this block yet. Click &ldquo;Commit Snapshot&rdquo; in the toolbar.
              </div>
            ) : (
              activeVersions.map((v) => (
                <div key={v.id} className="bg-white border border-[#d5ddd3] rounded-md p-3 text-[13px] space-y-2 shadow-sm">
                  <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                    <span className="truncate">{v.version_tag} - {v.label}</span>
                    <span className="font-mono text-[13px] text-slate-400 shrink-0">{v.created_at}</span>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={async () => {
                        const res = await fetch(`${API_BASE}/api/versions/get`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ block_id: activeBlock.id, id: v.id })
                        });
                        const d = await res.json();
                        if (d.version?.parameters) {
                          setParameters(d.version.parameters);
                          if (d.version.results) setResults(d.version.results);
                        }
                      }}
                      className="ws-btn-primary px-3 py-1 text-[13px] font-semibold"
                    >
                      Load
                    </button>
                    <button
                      onClick={async () => {
                        const res = await fetch(`${API_BASE}/api/versions/get`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ block_id: activeBlock.id, id: v.id })
                        });
                        const d = await res.json();
                        if (d.version?.results) {
                          setCompareResults(d.version.results);
                          setActiveTab('plotter');
                        }
                      }}
                      className="ws-btn px-3 py-1 text-[13px] font-medium flex items-center gap-1.5"
                    >
                      <SegoeIcon name="GitCompare" className="text-[13px]" /> Compare
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Recessed Bottom Status Bar */}
      <footer className="ws-recessed-bar px-4 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[13px] font-mono text-slate-700 shrink-0">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-[#1d5415] font-semibold">
            <SegoeIcon name="CheckCircle2" className="text-sm" />
            Engine Ready ({health.threads} threads)
          </span>
          {lastSimElapsed && <span>Last Sim: {lastSimElapsed}s</span>}
          <span>Weather: {weather.length} days</span>
          {statusNotice && (
            <span className="bg-[#2d7a22] text-white px-2.5 py-0.5 rounded font-sans font-semibold">
              {statusNotice}
            </span>
          )}
          {rhIssues.length > 0 && (
            <span className="text-red-700 font-bold">
              RH Alert: {rhIssues.length} cells &gt; 1.0
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          {compareResults && (
            <button onClick={() => setCompareResults(null)} className="text-[#ea580c] underline font-sans font-medium">
              Clear Compare Overlay
            </button>
          )}
        </div>
      </footer>

      <ErrorToastDrawer
        error={errorToast}
        onClose={() => setErrorToast(null)}
        onJumpToLocation={handleJumpToLocation}
        onAutoFix={handleAutoFix}
      />
    </div>
  );
}
