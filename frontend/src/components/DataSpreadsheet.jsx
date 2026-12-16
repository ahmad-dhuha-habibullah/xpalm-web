import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender
} from '@tanstack/react-table';
import * as XLSX from 'xlsx';
import { SegoeIcon } from './SegoeIcon';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  Area,
  Scatter,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend
} from 'recharts';
import { SkeletonTable } from './Skeleton';

export function DataSpreadsheet({
  rows = [],
  onChangeRows,
  editable = false,
  loading = false,
  rhIssues = [],
  onFixRh,
  highlightCell = null,
  exportName = 'xpalm_data',
  title = 'Data Grid'
}) {
  const [sorting, setSorting] = useState([]);
  const [dirtyCells, setDirtyCells] = useState({});
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [bulkCol, setBulkCol] = useState('');
  const [bulkOp, setBulkOp] = useState('mul');
  const [bulkVal, setBulkVal] = useState('1.0');
  const [bulkMax, setBulkMax] = useState('1.0');
  const [showPlot, setShowPlot] = useState(false);
  const [plotXCol, setPlotXCol] = useState('date');
  const [plotYCols, setPlotYCols] = useState([]);
  const [plotType, setPlotType] = useState('line'); // 'line' | 'bar' | 'area' | 'scatter'
  const cellRefs = useRef({});
  const importInputRef = useRef(null);

  const columnsList = useMemo(() => {
    if (!rows.length) return [];
    const keys = Object.keys(rows[0]);
    const ordered = [];
    if (keys.includes('date')) ordered.push('date');
    if (keys.includes('timestep')) ordered.push('timestep');
    if (keys.includes('node')) ordered.push('node');
    for (const k of keys) {
      if (!ordered.includes(k)) ordered.push(k);
    }
    return ordered;
  }, [rows]);

  const numericCols = useMemo(() => {
    if (!rows.length) return [];
    return columnsList.filter((c) => c !== 'date' && typeof rows[0][c] === 'number');
  }, [columnsList, rows]);

  useEffect(() => {
    if (!bulkCol && numericCols.length > 0) setBulkCol(numericCols[0]);
    if (numericCols.length > 0 && plotYCols.length === 0) {
      setPlotYCols(numericCols.slice(0, 2));
    }
    if (columnsList.length > 0 && !columnsList.includes(plotXCol)) {
      setPlotXCol(columnsList[0]);
    }
  }, [numericCols, bulkCol, columnsList, plotXCol, plotYCols.length]);

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !onChangeRows) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json(ws, { defval: '' });
      if (Array.isArray(json) && json.length > 0) {
        commitRows(json);
      }
    } finally {
      e.target.value = '';
    }
  };

  const plotData = useMemo(() => {
    if (!showPlot || !rows.length) return [];
    const step = rows.length > 800 ? Math.ceil(rows.length / 800) : 1;
    const out = [];
    for (let i = 0; i < rows.length; i += step) {
      out.push(rows[i]);
    }
    return out;
  }, [showPlot, rows]);

  const PLOT_COLORS = ['#1B5E20', '#E05A11', '#0284c7', '#7c3aed', '#0d9488'];

  useEffect(() => {
    if (highlightCell && highlightCell.field !== undefined && highlightCell.row_index !== undefined) {
      const key = `${highlightCell.row_index}:${highlightCell.field}`;
      const el = cellRefs.current[key];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        el.classList.add('ws-error-pulse');
        setTimeout(() => el.classList.remove('ws-error-pulse'), 3600);
      }
    }
  }, [highlightCell]);

  const rhIssueSet = useMemo(() => {
    const s = new Set();
    for (const iss of rhIssues) s.add(`${iss.rowIndex}:${iss.col}`);
    return s;
  }, [rhIssues]);

  const commitRows = (nextRows) => {
    if (!onChangeRows) return;
    setUndoStack((u) => [...u.slice(-19), rows]);
    setRedoStack([]);
    onChangeRows(nextRows);
  };

  const handleUndo = () => {
    if (!undoStack.length || !onChangeRows) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, rows]);
    onChangeRows(prev);
  };

  const handleRedo = () => {
    if (!redoStack.length || !onChangeRows) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, rows]);
    onChangeRows(next);
  };

  const handleCellEdit = (rowIndex, colKey, rawVal) => {
    if (!editable || !onChangeRows) return;
    const oldVal = rows[rowIndex]?.[colKey];
    const parsed = colKey === 'date' ? rawVal : Number(rawVal);
    if (colKey !== 'date' && Number.isNaN(parsed)) return;
    if (oldVal === parsed) return;
    const next = rows.map((r, i) => (i === rowIndex ? { ...r, [colKey]: parsed } : r));
    setDirtyCells((d) => ({ ...d, [`${rowIndex}:${colKey}`]: true }));
    commitRows(next);
  };

  const applyBulkTransform = () => {
    if (!editable || !bulkCol || !rows.length) return;
    const v1 = parseFloat(bulkVal);
    const v2 = parseFloat(bulkMax);
    const next = rows.map((r) => {
      const cur = Number(r[bulkCol]);
      let updated = cur;
      if (bulkOp === 'mul' && Number.isFinite(v1)) updated = Number((cur * v1).toFixed(4));
      else if (bulkOp === 'add' && Number.isFinite(v1)) updated = Number((cur + v1).toFixed(4));
      else if (bulkOp === 'div100') updated = Number((cur / 100.0).toFixed(4));
      else if (bulkOp === 'clamp' && Number.isFinite(v1) && Number.isFinite(v2)) {
        updated = Math.min(v2, Math.max(v1, cur));
      } else if (bulkOp === 'fill' && (!Number.isFinite(cur) || r[bulkCol] === null || r[bulkCol] === '')) {
        updated = Number.isFinite(v1) ? v1 : 0;
      }
      return { ...r, [bulkCol]: updated };
    });
    commitRows(next);
  };

  const summaryStats = useMemo(() => {
    const out = {};
    for (const col of columnsList) {
      if (col === 'date' || col === 'timestep' || col === 'node') continue;
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      let count = 0;
      for (const r of rows) {
        const v = Number(r[col]);
        if (Number.isFinite(v)) {
          if (v < min) min = v;
          if (v > max) max = v;
          sum += v;
          count++;
        }
      }
      if (count > 0) {
        out[col] = {
          min: min.toFixed(2),
          mean: (sum / count).toFixed(2),
          max: max.toFixed(2),
          sum: sum.toFixed(1),
          count
        };
      }
    }
    return out;
  }, [rows, columnsList]);

  const columns = useMemo(() => {
    return columnsList.map((colKey) => ({
      accessorKey: colKey,
      header: colKey,
      cell: ({ row, getValue }) => {
        const val = getValue();
        const rIdx = row.index;
        const cellKey = `${rIdx}:${colKey}`;
        const isRhErr = rhIssueSet.has(cellKey);
        const isDirty = !!dirtyCells[cellKey];
        const isFrozen = colKey === 'date';

        if (!editable || colKey === 'timestep' || colKey === 'node') {
          return (
            <div
              ref={(el) => (cellRefs.current[cellKey] = el)}
              className={`px-2 py-1 font-mono text-[13px] tabular-nums ${
                isFrozen ? 'font-semibold text-slate-900' : 'text-right text-slate-700'
              }`}
            >
              {typeof val === 'number' ? Number(val.toFixed(4)) : String(val ?? '')}
            </div>
          );
        }

        return (
          <div
            ref={(el) => (cellRefs.current[cellKey] = el)}
            className={`relative ${isRhErr ? 'bg-red-100 ring-1 ring-inset ring-red-600' : ''}`}
          >
            {isDirty && (
              <span className="absolute top-0 right-0 w-1.5 h-1.5 bg-[#ea580c] rounded-bl pointer-events-none" />
            )}
            <input
              type={colKey === 'date' ? 'text' : 'number'}
              step="any"
              defaultValue={val ?? ''}
              key={`${cellKey}:${val}`}
              onBlur={(e) => handleCellEdit(rIdx, colKey, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className={`w-full px-2 py-0.5 text-[13px] font-mono tabular-nums bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#2d7a22] ${
                colKey === 'date' ? 'text-left font-semibold' : 'text-right'
              } ${isRhErr ? 'text-red-800 font-bold' : ''}`}
            />
          </div>
        );
      }
    }));
  }, [columnsList, editable, rhIssueSet, dirtyCells, rows]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel()
  });

  const exportCsv = () => {
    if (!rows.length) return;
    const header = columnsList.join(',');
    const body = rows.map((r) => columnsList.map((c) => JSON.stringify(r[c] ?? '')).join(',')).join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exportName}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportXlsx = () => {
    if (!rows.length) return;
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data');
    XLSX.writeFile(wb, `${exportName}.xlsx`);
  };

  if (loading) return <SkeletonTable rows={10} cols={7} />;

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      {rhIssues.length > 0 && (
        <div className="bg-red-50 border-b border-red-300 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <div className="flex items-center gap-2 text-red-900 font-medium">
            <SegoeIcon name="AlertTriangle" className="text-base text-red-600" />
            <span>
              Weather Tab &rarr; Column &lsquo;{rhIssues[0].col}&rsquo;, Row {rhIssues[0].rowIndex + 1} (
              {rhIssues[0].value}) exceeds 1.0 ({rhIssues.length} cells). XPalm expects fractional RH [0.0-1.0].
            </span>
          </div>
          {onFixRh && (
            <button
              onClick={() => onFixRh(rhIssues[0])}
              className="ws-btn-orange px-3 py-1.5 text-[13px] font-semibold flex items-center gap-1.5"
            >
              <SegoeIcon name="Wrench" className="text-sm" />
              Jump to Cell &amp; Fix (&divide; 100)
            </button>
          )}
        </div>
      )}

      {/* Bulk Transform & Export Toolbar */}
      <div className="ws-bevel-toolbar px-4 py-2 flex flex-wrap items-center justify-between gap-2.5 text-[13px] shrink-0">
        <div className="flex items-center gap-2.5">
          <SegoeIcon name="FileSpreadsheet" className="text-base text-[#2d7a22]" />
          <span className="font-semibold text-slate-800">{title}</span>
          <span className="font-mono text-[13px] bg-white px-2 py-0.5 rounded border border-[#d5ddd3]">
            {rows.length.toLocaleString()} rows &times; {columnsList.length} cols
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {editable && numericCols.length > 0 && (
            <div className="flex items-center gap-1.5 bg-[#f4f6f4] px-2.5 py-1 rounded border border-[#d5ddd3]">
              <SegoeIcon name="Calculator" className="text-sm text-slate-600" />
              <select
                value={bulkCol}
                onChange={(e) => setBulkCol(e.target.value)}
                className="text-[13px] bg-white border border-[#cbd5cb] rounded px-1.5 py-1 font-mono"
              >
                {numericCols.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                value={bulkOp}
                onChange={(e) => setBulkOp(e.target.value)}
                className="text-[13px] bg-white border border-[#cbd5cb] rounded px-1.5 py-1"
              >
                <option value="mul">&times; Factor</option>
                <option value="add">+ Offset</option>
                <option value="div100">&divide; 100 (RH)</option>
                <option value="clamp">Clamp [min, max]</option>
                <option value="fill">Fill Missing</option>
              </select>
              {bulkOp !== 'div100' && (
                <input
                  type="number"
                  step="any"
                  value={bulkVal}
                  onChange={(e) => setBulkVal(e.target.value)}
                  className="w-16 px-1.5 py-1 text-[13px] font-mono bg-white border border-[#cbd5cb] rounded"
                  placeholder={bulkOp === 'clamp' ? 'min' : 'val'}
                />
              )}
              {bulkOp === 'clamp' && (
                <input
                  type="number"
                  step="any"
                  value={bulkMax}
                  onChange={(e) => setBulkMax(e.target.value)}
                  className="w-16 px-1.5 py-1 text-[13px] font-mono bg-white border border-[#cbd5cb] rounded"
                  placeholder="max"
                />
              )}
              <button onClick={applyBulkTransform} className="ws-btn-primary px-2.5 py-1 text-[13px] font-semibold">
                Apply
              </button>
              <button
                onClick={handleUndo}
                disabled={!undoStack.length}
                className="ws-btn px-2 py-1 disabled:opacity-40"
                title="Undo"
              >
                <SegoeIcon name="Undo2" className="text-sm" />
              </button>
              <button
                onClick={handleRedo}
                disabled={!redoStack.length}
                className="ws-btn px-2 py-1 disabled:opacity-40"
                title="Redo"
              >
                <SegoeIcon name="Redo2" className="text-sm" />
              </button>
            </div>
          )}

          {numericCols.length > 0 && (
            <button
              onClick={() => setShowPlot((s) => !s)}
              className={`px-2.5 py-1 text-[13px] flex items-center gap-1.5 font-semibold ${
                showPlot ? 'ws-btn-primary' : 'ws-btn'
              }`}
            >
              <SegoeIcon name="BarChart3" className="text-sm" /> {showPlot ? 'Hide Plot' : 'Plot Table'}
            </button>
          )}
          {editable && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                onClick={() => importInputRef.current?.click()}
                className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1.5"
              >
                <SegoeIcon name="Upload" className="text-sm" /> Import
              </button>
            </>
          )}
          <button onClick={exportCsv} className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1.5">
            <SegoeIcon name="Download" className="text-sm" /> CSV
          </button>
          <button onClick={exportXlsx} className="ws-btn px-2.5 py-1 text-[13px] flex items-center gap-1.5">
            <SegoeIcon name="Download" className="text-sm text-[#1B5E20]" /> XLSX
          </button>
        </div>
      </div>

      {/* Inline Recharts Table Plotter */}
      {showPlot && rows.length > 0 && (
        <div className="bg-white border-b border-slate-200 p-3 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">X-Axis:</span>
              <select
                value={plotXCol}
                onChange={(e) => setPlotXCol(e.target.value)}
                className="border border-slate-300 rounded px-1.5 py-0.5 font-mono bg-white"
              >
                {columnsList.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <span className="font-semibold text-slate-700 ml-1">Chart:</span>
              <select
                value={plotType}
                onChange={(e) => setPlotType(e.target.value)}
                className="border border-slate-300 rounded px-1.5 py-0.5 bg-white"
              >
                <option value="line">Line</option>
                <option value="bar">Bar</option>
                <option value="area">Area</option>
                <option value="scatter">Scatter</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-semibold text-slate-700 mr-1">Y Series:</span>
              {numericCols.map((c) => {
                const active = plotYCols.includes(c);
                return (
                  <button
                    key={c}
                    onClick={() =>
                      setPlotYCols((prev) =>
                        prev.includes(c) ? prev.filter((x) => x !== c) : [...prev.slice(-4), c]
                      )
                    }
                    className={`px-1.5 py-0.5 rounded font-mono text-[13px] border ${
                      active
                        ? 'bg-[#1B5E20] text-white border-[#144718]'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={plotData} margin={{ top: 8, right: 20, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey={plotXCol} tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip contentStyle={{ fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {plotYCols.map((col, idx) => {
                  const color = PLOT_COLORS[idx % PLOT_COLORS.length];
                  if (plotType === 'bar') return <Bar key={col} dataKey={col} fill={color} />;
                  if (plotType === 'area') return <Area key={col} type="monotone" dataKey={col} stroke={color} fill={color} fillOpacity={0.2} />;
                  if (plotType === 'scatter') return <Scatter key={col} dataKey={col} fill={color} />;
                  return <Line key={col} type="monotone" dataKey={col} stroke={color} dot={false} strokeWidth={2} />;
                })}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Scrollable Spreadsheet */}
      <div className="flex-1 overflow-auto bg-white">
        <table className="w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-20 bg-[#dce1d9] border-b border-[#aeb8aa]">
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                <th className="sticky left-0 z-30 bg-[#d4d9d1] border-r border-[#aeb8aa] px-2 py-1.5 text-center font-mono text-[13px] text-slate-600 w-12">
                  #
                </th>
                {hg.headers.map((header) => {
                  const isDate = header.column.id === 'date';
                  return (
                    <th
                      key={header.id}
                      onClick={header.column.getToggleSortingHandler()}
                      className={`border-r border-[#cbd5e1] px-2 py-1.5 text-left font-semibold text-slate-800 cursor-pointer whitespace-nowrap hover:bg-[#e2e8f0] ${
                        isDate ? 'sticky left-12 z-30 bg-[#dce1d9]' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                        <SegoeIcon name="ArrowUpDown" className="text-[13px] text-slate-400" />
                      </div>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.slice(0, 1200).map((row) => (
              <tr
                key={row.id}
                className="border-b border-[#e5e9e2] odd:bg-white even:bg-[#f7f9f6] hover:bg-[#eef5eb]"
              >
                <td className="sticky left-0 z-10 bg-[#eef1ec] border-r border-[#c5cec1] px-2 py-0.5 text-center font-mono text-[13px] text-slate-500 tabular-nums">
                  {row.index + 1}
                </td>
                {row.getVisibleCells().map((cell) => {
                  const isDate = cell.column.id === 'date';
                  return (
                    <td
                      key={cell.id}
                      className={`border-r border-[#e5e9e2] min-w-[92px] ${
                        isDate ? 'sticky left-12 z-10 bg-inherit border-r-[#b5bfb1]' : ''
                      }`}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot className="sticky bottom-0 z-20 bg-[#e8ece6] border-t-2 border-[#aeb8aa] font-mono text-[13px]">
              <tr>
                <td className="sticky left-0 z-30 bg-[#dce1d9] border-r border-[#aeb8aa] px-2 py-1 font-bold text-slate-700">
                  STATS
                </td>
                {columnsList.map((col) => {
                  const st = summaryStats[col];
                  const isDate = col === 'date';
                  return (
                    <td
                      key={col}
                      className={`border-r border-[#c5cec1] px-2 py-1 text-right text-slate-700 whitespace-nowrap ${
                        isDate ? 'sticky left-12 z-30 bg-[#e8ece6] text-left' : ''
                      }`}
                    >
                      {st ? (
                        <div className="leading-tight">
                          <div>μ {st.mean}</div>
                          <div className="text-slate-500">
                            [{st.min}..{st.max}]
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">n={rows.length}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
        {rows.length > 1200 && (
          <div className="p-2 text-center text-[13px] text-slate-500 bg-[#f3f5f1] border-t border-[#c5cec1]">
            Showing first 1,200 rows in browser table for responsiveness. Use CSV/XLSX export for all{' '}
            {rows.length.toLocaleString()} rows.
          </div>
        )}
      </div>
    </div>
  );
}
