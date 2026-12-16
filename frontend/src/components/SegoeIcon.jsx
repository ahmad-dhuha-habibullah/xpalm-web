import React from 'react';

/**
 * Segoe Fluent Icons / Segoe MDL2 Assets glyph map.
 * Uses only Segoe icon fonts configured in tailwind.config.js (`font-icon`).
 */
export const SEGOE_GLYPHS = {
  Activity: '\uE9D2',
  AlertCircle: '\uE7BA',
  AlertTriangle: '\uE7BA',
  ArrowUpDown: '\uE8CB',
  BarChart3: '\uE9D2',
  BookOpen: '\uE82D',
  Calculator: '\uE8EF',
  Check: '\uE73E',
  CheckCircle2: '\uE930',
  ChevronDown: '\uE70D',
  ChevronRight: '\uE76C',
  Circle: '\uEA3A',
  CircleDot: '\uE915',
  CloudDownload: '\uE896',
  Copy: '\uE8C8',
  Cpu: '\uE950',
  Crosshair: '\uE755',
  Download: '\uE896',
  Droplets: '\uEB42',
  Edit3: '\uE70F',
  ExternalLink: '\uE8A7',
  FileSpreadsheet: '\uE9F9',
  FileText: '\uE8A5',
  FlaskConical: '\uE8F9',
  Folder: '\uE8B7',
  FolderTree: '\uE8B7',
  GitBranch: '\uE8AB',
  GitCommit: '\uE8F1',
  GitCompare: '\uE8AB',
  Grid2x2: '\uE80A',
  HelpCircle: '\uE897',
  History: '\uE81C',
  Layers: '\uE81E',
  Leaf: '\uE8BE',
  Loader2: '\uE895',
  Map: '\uE826',
  MapPin: '\uE707',
  Minus: '\uE738',
  Mountain: '\uE825',
  PanelLeftClose: '\uE8A0',
  PanelLeftOpen: '\uE89F',
  PenTool: '\uE70F',
  Play: '\uE768',
  Plus: '\uE710',
  Radio: '\uE701',
  Redo2: '\uE7A6',
  RefreshCw: '\uE72C',
  RotateCcw: '\uE777',
  Save: '\uE74E',
  Search: '\uE721',
  Sliders: '\uE9E9',
  SlidersHorizontal: '\uE9E9',
  Sparkles: '\uE945',
  Sprout: '\uE8BE',
  Star: '\uE734',
  StarFilled: '\uE735',
  Sun: '\uE706',
  Table2: '\uE80A',
  Target: '\uE755',
  Terminal: '\uE756',
  Trash2: '\uE74D',
  Undo2: '\uE7A7',
  Upload: '\uE898',
  Users: '\uE716',
  Wrench: '\uE90F',
  X: '\uE711'
};

export function SegoeIcon({ name, className = '', filled = false, title }) {
  const key = filled && name === 'Star' ? 'StarFilled' : name;
  const glyph = SEGOE_GLYPHS[key] || '\uE946';

  return (
    <span
      aria-hidden="true"
      title={title}
      className={`font-icon inline-flex items-center justify-center leading-none select-none shrink-0 text-[1em] ${className}`}
    >
      {glyph}
    </span>
  );
}
