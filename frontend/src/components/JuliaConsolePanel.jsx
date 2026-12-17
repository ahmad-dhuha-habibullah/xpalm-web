import { API_BASE } from '../api';
import React, { useState, useRef, useEffect } from 'react';
import { SegoeIcon } from './SegoeIcon';

const QUICK_SNIPPETS = [
  { label: 'describe(results["Plant"])', code: 'describe(results["Plant"])' },
  { label: 'keys(params)', code: 'collect(keys(params))' },
  {
    label: 'cor(aPPFD, bunch)',
    code: 'cor(Float64.(results["Plant"].aPPFD), Float64.(results["Plant"].biomass_bunch_harvested))'
  },
  { label: 'nrow(weather_df)', code: 'nrow(weather_df)' },
  { label: 'Threads.nthreads()', code: 'Threads.nthreads()' }
];

export function JuliaConsolePanel({
  parameters,
  activeBlock,
  onSaveScript,
  isUndocked = false,
  onUndock
}) {
  const [input, setInput] = useState('');
  const [entries, setEntries] = useState([
    {
      kind: 'info',
      text: 'ClimSmart XPalm Studio - Julia Command Window (XPalmConsoleEnv)\nPre-loaded: XPalm, PlantSimEngine, DataFrames, Statistics, YAML, params, weather_df, results, kpis, active_block'
    }
  ]);
  const [cmdHistory, setCmdHistory] = useState([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [workspace, setWorkspace] = useState([]);
  const [running, setRunning] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries]);

  const executeCode = async (codeStr) => {
    const trimmed = codeStr.trim();
    if (!trimmed) return;
    if (trimmed === 'clc') {
      setEntries([]);
      setInput('');
      return;
    }

    setCmdHistory((h) => [trimmed, ...h.slice(0, 49)]);
    setHistIdx(-1);
    setEntries((prev) => [...prev, { kind: 'cmd', text: trimmed }]);
    setInput('');
    setRunning(true);

    try {
      const res = await fetch(`${API_BASE}/api/console/eval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: trimmed,
          parameters,
          active_block: activeBlock
        })
      });
      const data = await res.json();
      if (Array.isArray(data.workspace)) setWorkspace(data.workspace);

      const outBlocks = [];
      if (data.stdout) outBlocks.push({ kind: 'stdout', text: data.stdout });
      if (data.stderr) outBlocks.push({ kind: 'stderr', text: data.stderr });
      if (data.status === 'eval_error' || data.error) {
        outBlocks.push({ kind: 'error', text: data.error || 'Evaluation error' });
      } else if (data.result) {
        outBlocks.push({ kind: 'result', text: data.result, elapsed: data.elapsed_ms });
      } else {
        outBlocks.push({ kind: 'meta', text: `Executed in ${data.elapsed_ms} ms` });
      }
      setEntries((prev) => [...prev, ...outBlocks]);
    } catch (err) {
      setEntries((prev) => [...prev, { kind: 'error', text: err.message }]);
    } finally {
      setRunning(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      executeCode(input);
    } else if (e.key === 'ArrowUp' && !input.includes('\n')) {
      e.preventDefault();
      const nextIdx = Math.min(cmdHistory.length - 1, histIdx + 1);
      if (cmdHistory[nextIdx] !== undefined) {
        setHistIdx(nextIdx);
        setInput(cmdHistory[nextIdx]);
      }
    } else if (e.key === 'ArrowDown' && !input.includes('\n')) {
      e.preventDefault();
      const nextIdx = histIdx - 1;
      if (nextIdx < 0) {
        setHistIdx(-1);
        setInput('');
      } else {
        setHistIdx(nextIdx);
        setInput(cmdHistory[nextIdx]);
      }
    }
  };

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
          <SegoeIcon name="Terminal" className="text-base text-[#2d7a22]" />
          <span>Julia Command Window</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <button
            onClick={() => setEntries([])}
            className="ws-btn px-2.5 py-1 flex items-center gap-1.5"
            title="Clear Console (clc)"
          >
            <SegoeIcon name="Trash2" className="text-sm" /> clc
          </button>
          <button
            onClick={() => {
              const scriptText = cmdHistory.slice().reverse().join('\n');
              onSaveScript?.(scriptText || '# ClimSmart XPalm Studio Script\n');
            }}
            className="ws-btn px-2.5 py-1 flex items-center gap-1.5"
          >
            <SegoeIcon name="Save" className="text-sm text-[#2d7a22]" /> Save Script (.jl)
          </button>
          {!isUndocked && onUndock && (
            <button onClick={onUndock} className="ws-btn px-2.5 py-1" title="Undock Console">
              <SegoeIcon name="ExternalLink" className="text-sm" />
            </button>
          )}
        </div>
      </div>

      {/* Quick snippets */}
      <div className="px-4 py-2 bg-[#f8faf8] border-b border-[#e2e8e0] flex flex-wrap items-center gap-2 text-[13px] shrink-0">
        <span className="font-semibold text-slate-600">Snippets:</span>
        {QUICK_SNIPPETS.map((sn) => (
          <button
            key={sn.label}
            onClick={() => executeCode(sn.code)}
            className="ws-btn px-2.5 py-1 font-mono text-[13px] text-[#1d5415]"
          >
            {sn.label}
          </button>
        ))}
      </div>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-[360px] overflow-hidden">
        {/* Command Window */}
        <div className="lg:col-span-8 flex flex-col bg-[#161c16] text-slate-100 font-mono text-[13px] overflow-hidden">
          <div className="flex-1 overflow-y-auto p-3.5 space-y-2">
            {entries.map((en, i) => (
              <div key={i} className="whitespace-pre-wrap break-words leading-relaxed">
                {en.kind === 'cmd' && (
                  <div className="text-green-300 font-bold">
                    <span className="text-[#f97316]">&gt;&gt; </span>
                    {en.text}
                  </div>
                )}
                {en.kind === 'info' && <div className="text-slate-400 text-[13px]">{en.text}</div>}
                {en.kind === 'stdout' && <div className="text-slate-200">{en.text}</div>}
                {en.kind === 'stderr' && <div className="text-amber-300">{en.text}</div>}
                {en.kind === 'error' && <div className="text-red-400 bg-red-950/40 p-2 rounded border border-red-800">{en.text}</div>}
                {en.kind === 'result' && (
                  <div className="text-emerald-200">
                    {en.text}
                    {en.elapsed !== undefined && (
                      <span className="ml-2 text-[13px] text-slate-400">({en.elapsed} ms)</span>
                    )}
                  </div>
                )}
                {en.kind === 'meta' && <div className="text-slate-400 text-[13px]">{en.text}</div>}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          <div className="border-t border-slate-700 bg-[#1d251d] p-2.5 flex items-start gap-2.5">
            <span className="text-[#f97316] font-bold pt-1">&gt;&gt;</span>
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Enter Julia expression (Enter to run, Shift+Enter for newline, ↑/↓ history)..."
              className="flex-1 bg-transparent text-slate-100 focus:outline-none resize-none font-mono text-[13px]"
            />
            <button
              onClick={() => executeCode(input)}
              disabled={running}
              className="ws-btn-primary px-3.5 py-2 text-[13px] font-semibold flex items-center gap-1.5 shrink-0"
            >
              <SegoeIcon name="Play" className="text-sm" /> Run
            </button>
          </div>
        </div>

        {/* Workspace Variables Inspector */}
        <div className="lg:col-span-4 border-l border-[#d5ddd3] bg-white flex flex-col overflow-hidden">
          <div className="px-3.5 py-2.5 bg-[#f8faf8] border-b border-[#e2e8e0] text-[13px] font-semibold text-slate-800 flex items-center gap-2">
            <SegoeIcon name="Cpu" className="text-sm text-[#2d7a22]" />
            Workspace Variables ({workspace.length})
          </div>
          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-[13px] font-mono">
              <thead className="bg-[#f4f6f4] border-b border-[#d5ddd3] sticky top-0">
                <tr>
                  <th className="px-3 py-1.5 text-left">Name</th>
                  <th className="px-3 py-1.5 text-left">Value / Size</th>
                </tr>
              </thead>
              <tbody>
                {workspace.map((w) => (
                  <tr
                    key={w.name}
                    onClick={() => setInput(w.name)}
                    className="border-b border-[#e5e9e2] hover:bg-[#f1f8ef] cursor-pointer"
                    title={w.type}
                  >
                    <td className="px-3 py-1.5 font-semibold text-[#1d5415]">{w.name}</td>
                    <td className="px-3 py-1.5 text-slate-600 truncate max-w-[160px]">{w.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
