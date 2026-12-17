import { API_BASE } from '../api';
import React, { useMemo, useState } from 'react';
import { SegoeIcon } from './SegoeIcon';
import { SkeletonTable } from './Skeleton';

export function FileManagerPanel({
  files = [],
  loading = false,
  onRefresh,
  onSaveArtifact,
  onLoadArtifact,
  onDeleteFile,
  onRenameFile,
  isUndocked = false,
  onUndock
}) {
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewContent, setPreviewContent] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [prettyMode, setPrettyMode] = useState(true);

  const parsedPreview = useMemo(() => {
    if (!selectedFile || !previewContent) return { kind: 'text', text: '' };
    const nameLower = (selectedFile.name || '').toLowerCase();
    if (!prettyMode) {
      return { kind: 'text', text: previewContent.slice(0, 50000) };
    }
    if (nameLower.endsWith('.json')) {
      try {
        const formatted = JSON.stringify(JSON.parse(previewContent), null, 2);
        return { kind: 'json', text: formatted.slice(0, 50000) };
      } catch {
        return { kind: 'text', text: previewContent.slice(0, 50000) };
      }
    }
    if (nameLower.endsWith('.csv')) {
      const lines = previewContent.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length > 0) {
        const headers = lines[0].split(',').map((h) => h.trim());
        const rows = lines.slice(1, 201).map((line) => line.split(',').map((c) => c.trim()));
        return { kind: 'csv', headers, rows, totalRows: lines.length - 1 };
      }
    }
    return { kind: 'text', text: previewContent.slice(0, 50000) };
  }, [selectedFile, previewContent, prettyMode]);

  const categories = useMemo(() => {
    const counts = { all: files.length };
    for (const f of files) {
      counts[f.category] = (counts[f.category] || 0) + 1;
    }
    return counts;
  }, [files]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      const catOk = selectedCategory === 'all' || f.category === selectedCategory;
      const qOk = !q || f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [files, selectedCategory, searchQuery]);

  const openPreview = async (f) => {
    setSelectedFile(f);
    setLoadingPreview(true);
    try {
      const res = await fetch(`${API_BASE}/api/files/read?path=${encodeURIComponent(f.path)}`);
      const data = await res.json();
      setPreviewContent(data.content || '');
    } catch {
      setPreviewContent('Unable to preview file.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const downloadContent = () => {
    if (!selectedFile) return;
    const blob = new Blob([previewContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedFile.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col h-full ws-panel overflow-hidden">
      <div className="ws-panel-header px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
          <SegoeIcon name="Folder" className="text-base text-[#ea580c]" />
          <span>File</span>
          <span className="text-[13px] font-normal text-slate-500">Save, load, and manage workspace data</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <div className="relative">
            <SegoeIcon name="Search" className="text-[13px] text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search files..."
              className="pl-7 pr-2.5 py-1 text-[13px] bg-white border border-slate-300 rounded w-44 focus:outline-none focus:border-[#1B5E20]"
            />
          </div>
          <button onClick={() => onSaveArtifact?.('parameters')} className="ws-btn px-2.5 py-1 flex items-center gap-1.5">
            <SegoeIcon name="Save" className="text-sm text-[#2d7a22]" /> Save Params
          </button>
          <button onClick={() => onSaveArtifact?.('weather')} className="ws-btn px-2.5 py-1 flex items-center gap-1.5">
            <SegoeIcon name="Save" className="text-sm text-[#0284c7]" /> Save Weather
          </button>
          <button onClick={() => onSaveArtifact?.('observations')} className="ws-btn px-2.5 py-1 flex items-center gap-1.5">
            <SegoeIcon name="Save" className="text-sm text-[#ea580c]" /> Save Obs
          </button>
          <button onClick={onRefresh} className="ws-btn px-2.5 py-1 flex items-center gap-1" title="Refresh">
            <SegoeIcon name="RefreshCw" className="text-sm" />
          </button>
          {!isUndocked && onUndock && (
            <button onClick={onUndock} className="ws-btn px-2.5 py-1" title="Undock File Manager">
              <SegoeIcon name="ExternalLink" className="text-sm" />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-4">
          <SkeletonTable rows={8} cols={5} />
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 md:grid-cols-12 min-h-[380px] overflow-hidden">
          {/* Left Category Tree */}
          <div className="md:col-span-3 border-r border-[#d5ddd3] bg-[#f8faf8] p-2.5 space-y-1 overflow-y-auto text-[13px]">
            <div className="text-[13px] font-semibold text-slate-500 uppercase px-2.5 py-1.5">Project Folders</div>
            {['all', 'blocks', 'parameters', 'weather', 'observations', 'snapshots', 'scripts', 'database'].map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`w-full px-3 py-2 rounded-md flex items-center justify-between transition-colors ${
                  selectedCategory === cat ? 'bg-[#1B5E20] text-white font-semibold' : 'hover:bg-slate-100 text-slate-800'
                }`}
              >
                <span className="flex items-center gap-2">
                  <SegoeIcon name="Folder" className="text-sm" />
                  {cat === 'all' ? 'All Artifacts' : `${cat}/`}
                </span>
                <span className="font-mono text-[13px] opacity-80">{categories[cat] || 0}</span>
              </button>
            ))}
          </div>

          {/* Middle File List */}
          <div className="md:col-span-5 border-r border-[#d5ddd3] bg-white overflow-y-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-[#f4f6f4] sticky top-0 border-b border-[#d5ddd3] text-[13px] uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left">Name</th>
                  <th className="px-3 py-2 text-left">Folder</th>
                  <th className="px-3 py-2 text-right">Size</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="p-8 text-center text-slate-400">
                      No saved files in this folder yet. Use &ldquo;Save Params / Weather / Obs&rdquo; above.
                    </td>
                  </tr>
                ) : (
                  filtered.map((f) => (
                    <tr
                      key={f.path}
                      onClick={() => openPreview(f)}
                      className={`border-b border-[#e5e9e2] cursor-pointer ${
                        selectedFile?.path === f.path ? 'bg-[#f1f8ef] font-semibold' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-3 py-2 flex items-center gap-2 font-mono truncate max-w-[180px]">
                        <SegoeIcon name="FileText" className="text-sm text-slate-500" />
                        <span className="truncate">{f.name}</span>
                      </td>
                      <td className="px-3 py-2">
                        <span className="text-[13px] bg-[#f3f5f3] border border-[#d5ddd3] px-2 py-0.5 rounded font-mono">
                          {f.category}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[13px] text-slate-500">
                        {f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} KB`}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Right Instant Preview & Actions */}
          <div className="md:col-span-4 bg-[#fbfcfa] flex flex-col overflow-hidden">
            {selectedFile ? (
              <>
                <div className="p-3.5 border-b border-[#d5ddd3] bg-[#f8faf8] space-y-2.5 text-[13px]">
                  <div className="font-mono font-semibold truncate">{selectedFile.path}</div>
                  <div className="text-[13px] text-slate-500">Modified: {selectedFile.modified_at}</div>
                  <div className="flex flex-wrap gap-2">
                    {(selectedFile.category === 'parameters' ||
                      selectedFile.category === 'weather' ||
                      selectedFile.category === 'observations') && (
                      <button
                        onClick={() => onLoadArtifact?.(selectedFile, previewContent)}
                        className="ws-btn-primary px-2.5 py-1.5 text-[13px] font-semibold flex items-center gap-1.5"
                      >
                        <SegoeIcon name="Upload" className="text-sm" /> Load into Workspace
                      </button>
                    )}
                    <button onClick={downloadContent} className="ws-btn px-2.5 py-1.5 text-[13px] flex items-center gap-1.5">
                      <SegoeIcon name="Download" className="text-sm" /> Download
                    </button>
                    <button
                      onClick={() => setPrettyMode((p) => !p)}
                      className={`px-2.5 py-1.5 text-[13px] font-medium ${prettyMode ? 'ws-btn-primary' : 'ws-btn'}`}
                      title="Toggle Pretty Print vs Raw Text"
                    >
                      {prettyMode ? 'Pretty' : 'Raw'}
                    </button>
                    {selectedFile.name !== 'workstation_db.json' && (
                      <>
                        {renaming ? (
                          <div className="flex items-center gap-1.5 w-full pt-1">
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              className="flex-1 px-2.5 py-1 text-[13px] font-mono bg-white border border-[#2d7a22] rounded"
                              autoFocus
                            />
                            <button
                              onClick={() => {
                                if (renameDraft.trim() && renameDraft !== selectedFile.name) {
                                  onRenameFile?.(selectedFile.path, renameDraft.trim());
                                }
                                setRenaming(false);
                              }}
                              className="ws-btn-primary px-2.5 py-1 text-[13px] font-semibold"
                            >
                              Save
                            </button>
                            <button onClick={() => setRenaming(false)} className="ws-btn px-2.5 py-1 text-[13px]">
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setRenameDraft(selectedFile.name);
                              setRenaming(true);
                            }}
                            className="ws-btn px-2.5 py-1.5 text-[13px] flex items-center gap-1.5"
                          >
                            <SegoeIcon name="Edit3" className="text-sm" /> Rename
                          </button>
                        )}
                        <button
                          onClick={() => {
                            onDeleteFile?.(selectedFile.path);
                            setSelectedFile(null);
                          }}
                          className="ws-btn px-2.5 py-1.5 text-[13px] text-red-700 flex items-center gap-1.5"
                        >
                          <SegoeIcon name="Trash2" className="text-sm" /> Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {loadingPreview ? (
                  <div className="flex-1 p-4 text-[13px] font-mono text-slate-500">Loading...</div>
                ) : parsedPreview.kind === 'csv' ? (
                  <div className="flex-1 overflow-auto bg-white">
                    <table className="w-full text-[13px] font-mono">
                      <thead className="bg-[#f4f6f4] border-b border-[#d5ddd3] sticky top-0">
                        <tr>
                          {parsedPreview.headers.map((h, i) => (
                            <th key={i} className="px-2.5 py-1.5 text-left font-semibold text-slate-700 whitespace-nowrap">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {parsedPreview.rows.map((r, rIdx) => (
                          <tr key={rIdx} className="border-b border-slate-100 hover:bg-slate-50">
                            {r.map((cell, cIdx) => (
                              <td key={cIdx} className="px-2.5 py-1 text-slate-700 whitespace-nowrap">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {parsedPreview.totalRows > 200 && (
                      <div className="p-2 text-[13px] text-slate-500 bg-slate-50 border-t border-slate-200 text-center">
                        Showing first 200 of {parsedPreview.totalRows} rows
                      </div>
                    )}
                  </div>
                ) : (
                  <pre className="flex-1 p-3.5 text-[13px] font-mono overflow-auto text-slate-800 whitespace-pre leading-relaxed bg-[#fbfcfa]">
                    {parsedPreview.text}
                  </pre>
                )}
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-[13px] text-slate-400 p-6 text-center">
                Select a file on the left to inspect, load into active workspace, rename, or download.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
