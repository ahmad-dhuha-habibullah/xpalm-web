import React, { useMemo, useState, useEffect, useRef } from 'react';
import { SegoeIcon } from './SegoeIcon';
import { PHYSIOLOGICAL_MODULES, inferParamMeta } from '../data/parameterCatalog';
import { SkeletonCard } from './Skeleton';
import { exportClimSmartOP, importClimSmartOP } from '../utils/climsmartFile';

function flattenParams(obj, prefix = '') {
  const entries = [];
  if (!obj || typeof obj !== 'object') return entries;
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      entries.push(...flattenParams(v, path));
    } else if (typeof v === 'number') {
      entries.push({ path, value: v });
    }
  }
  return entries;
}

function getNestedValue(obj, path) {
  return path.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

const MODULE_META = {
  'Canopy & Phyllochron': { icon: 'Leaf', color: 'text-emerald-600', bg: 'bg-emerald-50 border-emerald-200' },
  'Light & Photosynthesis': { icon: 'Sun', color: 'text-amber-500', bg: 'bg-amber-50 border-amber-200' },
  'Rootzone Hydrology': { icon: 'Droplets', color: 'text-sky-600', bg: 'bg-sky-50 border-sky-200' },
  'Biomass & Bunch Allocation': { icon: 'Sprout', color: 'text-[#E05A11]', bg: 'bg-orange-50 border-orange-200' },
  'Site & Phenology': { icon: 'MapPin', color: 'text-violet-600', bg: 'bg-violet-50 border-violet-200' }
};

function buildPathTree(items) {
  const root = { children: {}, items: [] };
  for (const it of items) {
    const parts = it.path.split('.');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (!node.children[seg]) {
        node.children[seg] = { name: seg, fullPath: parts.slice(0, i + 1).join('.'), children: {}, items: [] };
      }
      node = node.children[seg];
    }
    node.items.push(it);
  }
  return root;
}

function countTreeItems(node) {
  let c = node.items.length;
  for (const child of Object.values(node.children)) {
    c += countTreeItems(child);
  }
  return c;
}

export function ParameterDesigner({
  parameters,
  defaultParameters,
  parameterDocs = {},
  loading = false,
  onChangeParam,
  onSendToCalibrator,
  focusParamPath = null,
  isUndocked = false,
  onUndock
}) {
  const climsmartInputRef = useRef(null);
  const [ioNotice, setIoNotice] = useState('');

  const handleExportClimSmartOP = () => {
    try {
      exportClimSmartOP(parameters || {}, 'xpalm-config');
      setIoNotice('Exported .climsmartOP');
      setTimeout(() => setIoNotice(''), 2500);
    } catch (err) {
      setIoNotice('Export failed');
      setTimeout(() => setIoNotice(''), 3000);
    }
  };

  const handleImportClimSmartOP = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { parameters: nextParams } = await importClimSmartOP(file);
      const flat = flattenParams(nextParams);
      if (flat.length === 0) {
        setIoNotice('No numeric params found');
        return;
      }
      for (const item of flat) {
        onChangeParam(item.path, item.value);
      }
      setIoNotice(`Loaded ${flat.length} params`);
      setTimeout(() => setIoNotice(''), 3000);
    } catch (err) {
      setIoNotice(err.message || 'Invalid .climsmartOP');
      setTimeout(() => setIoNotice(''), 3500);
    } finally {
      e.target.value = '';
    }
  };

  const [search, setSearch] = useState('');
  const [onlyModified, setOnlyModified] = useState(false);
  const [pinned, setPinned] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('climsmart_pinned_params') || '["radiation.RUE","radiation.k","water.field_capacity","reproduction.sex_ratio.sex_ratio_ref"]');
    } catch {
      return [];
    }
  });
  const [collapsedNodes, setCollapsedNodes] = useState({});
  const [retractedParams, setRetractedParams] = useState({});
  const [openInfo, setOpenInfo] = useState({});
  const cardRefs = useRef({});

  useEffect(() => {
    try {
      localStorage.setItem('climsmart_pinned_params', JSON.stringify(pinned));
    } catch {
      // ignore
    }
  }, [pinned]);

  useEffect(() => {
    if (focusParamPath) {
      const meta = inferParamMeta(focusParamPath, 1);
      const parts = focusParamPath.split('.');
      setCollapsedNodes((prev) => {
        const next = { ...prev, [`mod:${meta.module}`]: false };
        for (let i = 1; i < parts.length; i++) {
          next[`branch:${meta.module}:${parts.slice(0, i).join('.')}`] = false;
        }
        return next;
      });
      setOpenInfo((prev) => ({ ...prev, [focusParamPath]: true }));
      setTimeout(() => {
        const el = cardRefs.current[focusParamPath];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('ws-error-pulse');
          setTimeout(() => el.classList.remove('ws-error-pulse'), 3600);
        }
      }, 90);
    }
  }, [focusParamPath]);

  const items = useMemo(() => {
    const flat = flattenParams(parameters);
    return flat.map(({ path, value }) => {
      const defVal = getNestedValue(defaultParameters, path);
      const meta = inferParamMeta(path, defVal ?? value);
      const doc = parameterDocs[path] || meta.desc;
      const isModified = defVal !== undefined && Math.abs(Number(value) - Number(defVal)) > 1e-9;
      const outOfBounds = value < meta.min || value > meta.max;
      return {
        path,
        value,
        defVal,
        meta,
        doc,
        isModified,
        outOfBounds
      };
    });
  }, [parameters, defaultParameters, parameterDocs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (onlyModified && !it.isModified) return false;
      if (!q) return true;
      return (
        it.path.toLowerCase().includes(q) ||
        it.meta.label.toLowerCase().includes(q) ||
        it.meta.module.toLowerCase().includes(q)
      );
    });
  }, [items, search, onlyModified]);

  const grouped = useMemo(() => {
    const map = {};
    for (const m of PHYSIOLOGICAL_MODULES) map[m] = [];
    for (const it of filtered) {
      const mod = map[it.meta.module] ? it.meta.module : 'Biomass & Bunch Allocation';
      map[mod].push(it);
    }
    return map;
  }, [filtered]);

  const togglePin = (path) => {
    setPinned((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
  };

  const toggleNode = (key) => {
    setCollapsedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleParamNode = (path) => {
    setRetractedParams((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const expandAllNodes = () => {
    setCollapsedNodes({});
    setRetractedParams({});
  };

  const collapseAllNodes = () => {
    const nextCollapsed = { 'mod:Pinned': true };
    for (const mod of PHYSIOLOGICAL_MODULES) {
      const list = grouped[mod] || [];
      if (!list.length) continue;
      nextCollapsed[`mod:${mod}`] = true;
      const collectBranches = (node) => {
        for (const child of Object.values(node.children)) {
          nextCollapsed[`branch:${mod}:${child.fullPath}`] = true;
          collectBranches(child);
        }
      };
      collectBranches(buildPathTree(list));
    }
    setCollapsedNodes(nextCollapsed);
  };

  const toggleModuleSubtree = (e, mod, tree, shouldCollapse) => {
    e.stopPropagation();
    setCollapsedNodes((prev) => {
      const next = { ...prev, [`mod:${mod}`]: false };
      const walk = (node) => {
        for (const child of Object.values(node.children)) {
          next[`branch:${mod}:${child.fullPath}`] = shouldCollapse;
          walk(child);
        }
      };
      walk(tree);
      return next;
    });
  };

  const toggleInfo = (path) => {
    setOpenInfo((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const stepValue = (it, dir) => {
    const step = Number(it.meta.step) || 0.01;
    const raw = Number(it.value) + dir * step;
    const decimals = (String(step).split('.')[1] || '').length;
    const rounded = Number(raw.toFixed(Math.min(6, decimals + 2)));
    onChangeParam(it.path, rounded);
  };

  const renderParamNode = (it) => {
    const { path, value, defVal, meta, doc, isModified, outOfBounds } = it;
    const isPinned = pinned.includes(path);
    const infoVisible = !!openInfo[path];
    const isRetracted = !!retractedParams[path];
    const leafKey = path.split('.').pop();

    return (
      <div
        key={path}
        ref={(el) => (cardRefs.current[path] = el)}
        className={`bg-white border rounded px-2 py-1.5 space-y-1 transition-colors ${
          outOfBounds
            ? 'border-red-500 bg-red-50/40'
            : isModified
            ? 'border-[#E05A11] bg-orange-50/20'
            : 'border-slate-200 hover:border-slate-300'
        }`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="min-w-0 flex items-center gap-1">
            <button
              type="button"
              onClick={() => toggleParamNode(path)}
              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 shrink-0"
              title={isRetracted ? 'Expand parameter node' : 'Retract parameter node'}
              aria-label={isRetracted ? `Expand ${meta.label}` : `Retract ${meta.label}`}
            >
              <SegoeIcon name={isRetracted ? 'ChevronRight' : 'ChevronDown'} className="text-[12px]" />
            </button>
            <SegoeIcon
              name="CircleDot"
              className={`text-[13px] ${
                outOfBounds ? 'text-red-600' : isModified ? 'text-[#E05A11]' : 'text-[#1B5E20]'
              }`}
            />
            <span
              onClick={() => toggleParamNode(path)}
              className="text-sm font-semibold text-slate-900 truncate cursor-pointer"
              title={`${meta.label} (${path})`}
            >
              {meta.label}
            </span>
            {isRetracted && (
              <span className="text-[12px] font-mono font-semibold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 shrink-0 tabular-nums">
                {value}
              </span>
            )}
            <span className="text-[13px] font-mono bg-slate-100 text-slate-600 px-1 rounded border border-slate-200 shrink-0">
              {meta.unit}
            </span>
            {outOfBounds && (
              <span className="text-[13px] font-semibold text-red-700 bg-red-100 px-1 rounded flex items-center gap-0.5 shrink-0">
                <SegoeIcon name="AlertCircle" className="text-[13px]" /> Bounds
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              onClick={() => toggleInfo(path)}
              className={`p-0.5 rounded hover:bg-sky-50 ${
                infoVisible ? 'text-sky-600 bg-sky-50' : 'text-sky-500 hover:text-sky-700'
              }`}
              title="Parameter Info & Bounds"
              aria-label={`Info for ${meta.label}`}
            >
              <SegoeIcon name="HelpCircle" className="text-[13px]" />
            </button>
            <button
              onClick={() => togglePin(path)}
              className={`p-0.5 rounded hover:bg-slate-100 ${isPinned ? 'text-amber-500' : 'text-slate-400'}`}
              title={isPinned ? 'Unpin' : 'Pin to Favorites'}
            >
              <SegoeIcon name="Star" filled={isPinned} className="text-[13px]" />
            </button>
            {onSendToCalibrator && (
              <button
                onClick={() => onSendToCalibrator({ path, min: meta.min, max: meta.max, value })}
                className="p-0.5 rounded hover:bg-emerald-50 text-emerald-600"
                title="Send to Calibrator / Sensitivity"
              >
                <SegoeIcon name="Crosshair" className="text-[13px]" />
              </button>
            )}
            {isModified && defVal !== undefined && (
              <button
                onClick={() => onChangeParam(path, defVal)}
                className="p-0.5 rounded hover:bg-orange-100 text-[#E05A11]"
                title={`Revert to default (${defVal})`}
              >
                <SegoeIcon name="RotateCcw" className="text-[13px]" />
              </button>
            )}
          </div>
        </div>

        {/* Compact Numeric Row */}
        {!isRetracted && (
          <div className="flex items-center justify-between gap-1.5 pl-4">
            <div className="text-[13px] font-mono text-slate-500 truncate" title={path}>
              {leafKey} <span className="text-slate-400">[{meta.min}..{meta.max}]</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => stepValue(it, -1)}
                className="ws-btn px-1.5 py-0.5 text-slate-600 hover:text-[#1B5E20]"
                title={`Decrease by ${meta.step}`}
              >
                <SegoeIcon name="Minus" className="text-[13px]" />
              </button>
              <input
                type="number"
                step={meta.step}
                value={value}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  if (!Number.isNaN(v)) onChangeParam(path, v);
                }}
                className="w-20 px-1.5 py-0.5 text-right font-mono text-[13px] border border-slate-300 rounded bg-slate-50 focus:bg-white focus:outline-none focus:border-[#1B5E20] tabular-nums"
              />
              <button
                type="button"
                onClick={() => stepValue(it, 1)}
                className="ws-btn px-1.5 py-0.5 text-slate-600 hover:text-[#1B5E20]"
                title={`Increase by ${meta.step}`}
              >
                <SegoeIcon name="Plus" className="text-[13px]" />
              </button>
            </div>
          </div>
        )}

        {infoVisible && (
          <div className="mt-1 p-2 rounded bg-sky-50/70 border border-sky-200 text-[13px] text-slate-700 space-y-0.5">
            <div className="font-mono text-[13px] text-sky-800 font-semibold break-all">{path}</div>
            <div>{doc}</div>
            <div className="flex flex-wrap gap-2 text-[13px] font-mono text-slate-600">
              <span>Unit: {meta.unit}</span>
              <span>Bounds: [{meta.min}, {meta.max}]</span>
              {defVal !== undefined && <span>Default: {defVal}</span>}
            </div>
            {meta.sensitivity && (
              <div className="text-[13px] text-slate-600">Sensitivity: {meta.sensitivity}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderBranchTree = (modName, node, depth = 0) => {
    const childKeys = Object.keys(node.children);
    return (
      <div className={depth > 0 ? 'border-l-2 border-slate-200 pl-2 ml-1.5 space-y-1' : 'space-y-1'}>
        {node.items.map(renderParamNode)}
        {childKeys.map((seg) => {
          const child = node.children[seg];
          const nodeKey = `branch:${modName}:${child.fullPath}`;
          const isCollapsed = !!collapsedNodes[nodeKey];
          const totalCount = countTreeItems(child);
          const branchIcon = depth === 0 ? 'FolderTree' : 'GitBranch';
          const iconColor = depth === 0 ? 'text-teal-600' : 'text-indigo-500';
          return (
            <div key={nodeKey} className="space-y-1">
              <button
                onClick={() => toggleNode(nodeKey)}
                className="w-full flex items-center justify-between px-2 py-1 rounded bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[13px] font-semibold text-slate-700"
              >
                <span className="flex items-center gap-1.5 font-mono">
                  <SegoeIcon name={isCollapsed ? 'ChevronRight' : 'ChevronDown'} className="text-[13px] text-slate-400" />
                  <SegoeIcon name={branchIcon} className={`text-[13px] ${iconColor}`} />
                  <span>{seg}</span>
                </span>
                <span className="font-mono text-[13px] text-slate-500">{totalCount}</span>
              </button>
              {!isCollapsed && renderBranchTree(modName, child, depth + 1)}
            </div>
          );
        })}
      </div>
    );
  };

  const pinnedItems = filtered.filter((it) => pinned.includes(it.path));

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFC] border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportClimSmartOP}
            className="ws-btn px-2.5 py-1 rounded text-[12px] font-semibold text-[#1B5E20] hover:bg-emerald-50 flex items-center gap-1.5 transition-colors"
            title="Export active parameters as a .climsmartOP configuration file"
          >
            <SegoeIcon name="Download" className="text-[13px]" />
            Export .climsmartOP
          </button>
          <button
            type="button"
            onClick={() => climsmartInputRef.current?.click()}
            className="ws-btn px-2.5 py-1 rounded text-[12px] font-semibold text-[#E05A11] hover:bg-orange-50 flex items-center gap-1.5 transition-colors"
            title="Import a saved .climsmartOP configuration file"
          >
            <SegoeIcon name="Upload" className="text-[13px]" />
            Import .climsmartOP
          </button>
          <input
            ref={climsmartInputRef}
            type="file"
            accept=".climsmartOP,.climsmartop,.json"
            onChange={handleImportClimSmartOP}
            className="hidden"
          />
        </div>
        {ioNotice && (
          <span className="text-[11px] font-semibold text-[#1B5E20] bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
            {ioNotice}
          </span>
        )}
      </div>
      <div className="ws-panel-header px-3 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 font-semibold text-[13px] text-slate-800">
          <SegoeIcon name="Sliders" className="text-sm text-[#1B5E20]" />
          <span>Parameters</span>
          <span className="font-mono text-[13px] bg-white px-1.5 py-0.5 rounded border border-slate-300">
            {items.filter((i) => i.isModified).length} edited
          </span>
        </div>
        {!isUndocked && onUndock && (
          <button
            onClick={onUndock}
            className="ws-btn px-2 py-1 text-[13px] flex items-center gap-1 text-slate-700"
            title="Undock Parameter Designer"
          >
            <SegoeIcon name="ExternalLink" className="text-[13px]" />
          </button>
        )}
      </div>

      <div className="p-2 border-b border-slate-200 bg-slate-50 space-y-1.5 shrink-0">
        <div className="relative">
          <SegoeIcon name="Search" className="text-[13px] text-slate-400 absolute left-2.5 top-2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter parameters..."
            className="w-full pl-7 pr-2 py-1 text-[13px] bg-white border border-slate-300 rounded focus:outline-none focus:border-[#1B5E20]"
          />
        </div>
        <div className="flex items-center justify-between text-[13px] gap-1">
          <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyModified}
              onChange={(e) => setOnlyModified(e.target.checked)}
              className="accent-[#E05A11]"
            />
            <span>Modified</span>
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={expandAllNodes}
              className="ws-btn px-1.5 py-0.5 text-[12px] text-slate-700 hover:text-[#1B5E20] flex items-center gap-1"
              title="Expand all parameter modules and nodes"
            >
              <SegoeIcon name="Plus" className="text-[11px]" />
              Expand All
            </button>
            <button
              type="button"
              onClick={collapseAllNodes}
              className="ws-btn px-1.5 py-0.5 text-[12px] text-slate-700 hover:text-[#ea580c] flex items-center gap-1"
              title="Collapse all parameter modules and nodes"
            >
              <SegoeIcon name="Minus" className="text-[11px]" />
              Collapse All
            </button>
            <span className="font-mono text-[12px] text-slate-500 ml-1">{filtered.length}</span>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {loading ? (
          <div className="space-y-1.5">
            <SkeletonCard rows={3} />
            <SkeletonCard rows={3} />
          </div>
        ) : (
          <>
            {pinnedItems.length > 0 && (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleNode('mod:Pinned')}
                  className="w-full text-[13px] font-bold text-[#E05A11] uppercase tracking-wider flex items-center justify-between px-1 py-0.5 rounded hover:bg-amber-50"
                >
                  <span className="flex items-center gap-1">
                    <SegoeIcon name={collapsedNodes['mod:Pinned'] ? 'ChevronRight' : 'ChevronDown'} className="text-[12px]" />
                    <SegoeIcon name="Star" filled className="text-[13px] text-amber-500" /> Pinned ({pinnedItems.length})
                  </span>
                </button>
                {!collapsedNodes['mod:Pinned'] && (
                  <div className="border-l-2 border-amber-300 pl-2 ml-1 space-y-1">
                    {pinnedItems.map(renderParamNode)}
                  </div>
                )}
              </div>
            )}

            {PHYSIOLOGICAL_MODULES.map((mod) => {
              const list = grouped[mod] || [];
              if (list.length === 0) return null;
              const modKey = `mod:${mod}`;
              const isCollapsed = !!collapsedNodes[modKey];
              const modStyle = MODULE_META[mod] || { icon: 'FolderTree', color: 'text-slate-600', bg: 'bg-slate-100 border-slate-200' };
              const tree = buildPathTree(list);

              return (
                <div key={mod} className="space-y-1">
                  <div className={`w-full flex items-center justify-between px-2 py-1 rounded text-[13px] font-semibold text-slate-800 border ${modStyle.bg}`}>
                    <button
                      type="button"
                      onClick={() => toggleNode(modKey)}
                      className="flex-1 flex items-center gap-1.5 text-left min-w-0"
                    >
                      <SegoeIcon name={isCollapsed ? 'ChevronRight' : 'ChevronDown'} className="text-[13px]" />
                      <SegoeIcon name={modStyle.icon} className={`text-[13px] ${modStyle.color}`} />
                      <span className="truncate">{mod}</span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      {Object.keys(tree.children).length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => toggleModuleSubtree(e, mod, tree, false)}
                            className="px-1 py-0.5 rounded bg-white/70 hover:bg-white text-[11px] text-slate-600 border border-slate-200/80"
                            title={`Expand all branches in ${mod}`}
                          >
                            +
                          </button>
                          <button
                            type="button"
                            onClick={(e) => toggleModuleSubtree(e, mod, tree, true)}
                            className="px-1 py-0.5 rounded bg-white/70 hover:bg-white text-[11px] text-slate-600 border border-slate-200/80"
                            title={`Collapse all branches in ${mod}`}
                          >
                            −
                          </button>
                        </>
                      )}
                      <span className="font-mono text-[13px] text-slate-600 bg-white/80 px-1.5 rounded">{list.length}</span>
                    </div>
                  </div>
                  {!isCollapsed && (
                    <div className="border-l-2 border-slate-200 pl-1.5 ml-1.5">
                      {renderBranchTree(mod, tree, 0)}
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
