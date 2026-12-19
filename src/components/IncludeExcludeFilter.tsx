import { useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import type { IncludeExcludeMode } from '../shared/types';
import { invertSelection } from '../shared/parser';

export interface FacetOption {
  value: string;
  count: number;
}

interface IncludeExcludeFilterProps {
  title: string;
  placeholder: string;
  mode: IncludeExcludeMode;
  onModeChange: (mode: IncludeExcludeMode) => void;
  selected: string[];
  onChange: (next: string[]) => void;
  options: FacetOption[];
}

export function IncludeExcludeFilter({
  title,
  placeholder,
  mode,
  onModeChange,
  selected,
  onChange,
  options,
}: IncludeExcludeFilterProps) {
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? options.filter((o) => o.value.toLowerCase().includes(q))
      : options;
    return list;
  }, [options, query]);

  const toggleItem = (value: string) => {
    const next = new Set(selected);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onChange(Array.from(next));
  };

  const handleInvert = () => {
    // Invert selection within the visible (or full) universe
    const universe = (query.trim() ? filteredOptions : options).map((o) => o.value);
    if (query.trim()) {
      const next = new Set(selected);
      for (const v of universe) {
        if (next.has(v)) next.delete(v);
        else next.add(v);
      }
      onChange(Array.from(next));
    } else {
      onChange(invertSelection(selected, universe));
    }
  };

  const isExclude = mode === 'exclude';

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-[#111827]">{title}</span>
        <div
          role="group"
          aria-label={`${title}篩選模式`}
          className="inline-flex items-center p-0.5 rounded-md bg-[#EEF2F6]"
        >
          <button
            type="button"
            onClick={() => onModeChange('include')}
            className={`px-2 py-0.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              !isExclude
                ? 'bg-white text-[#0B3D6B] shadow-sm'
                : 'text-[#64748B] hover:text-[#111827]'
            }`}
          >
            只看
          </button>
          <button
            type="button"
            onClick={() => onModeChange('exclude')}
            className={`px-2 py-0.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isExclude
                ? 'bg-[#B91C1C] text-white shadow-sm'
                : 'text-[#64748B] hover:text-[#B91C1C]'
            }`}
          >
            排除
          </button>
        </div>
      </div>

      {/* Quick search */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          aria-label={`搜尋${title}`}
          className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-[#D8DEE6] rounded-md text-[#111827] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0B3D6B]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={`清除${title}搜尋文字`}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Batch actions */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
        <span className="tabular-nums">
          {selected.length > 0
            ? isExclude
              ? `已排除 ${selected.length} 項`
              : `已選取 ${selected.length} 項`
            : `共 ${options.length} 項`}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleInvert}
            disabled={options.length === 0}
            className="inline-flex items-center gap-1 text-[#0B3D6B] hover:underline disabled:text-[#CBD5E1] whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span>反選</span>
          </button>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[#64748B] hover:text-[#B91C1C] hover:underline whitespace-nowrap shrink-0"
            >
              清除
            </button>
          )}
        </div>
      </div>

      {/* Active selections preview (clean inline text with remove buttons) */}
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-x-2.5 gap-y-1 py-1.5 px-2 rounded bg-[#F8FAFC] border border-[#E2E6EC] text-xs">
          {selected.slice(0, 8).map((val) => (
            <span
              key={val}
              className={`inline-flex items-center gap-1 ${
                isExclude ? 'text-[#B91C1C]' : 'text-[#0B3D6B]'
              }`}
            >
              <span className="truncate max-w-[140px]">
                {isExclude ? '不含 ' : ''}
                {val}
              </span>
              <button
                type="button"
                onClick={() => toggleItem(val)}
                aria-label={`移除${title} ${val}`}
                className="opacity-70 hover:opacity-100"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {selected.length > 8 && (
            <span className="text-[#64748B] tabular-nums">…等 {selected.length} 項</span>
          )}
        </div>
      )}

      {/* Checkbox list */}
      <div className="max-h-44 overflow-y-auto thin-scrollbar border border-[#E2E6EC] rounded-md bg-white divide-y divide-[#F1F5F9]">
        {filteredOptions.length === 0 ? (
          <div className="px-3 py-4 text-xs text-center text-[#94A3B8]">
            無符合「{query}」的項目
          </div>
        ) : (
          filteredOptions.slice(0, 80).map((opt) => {
            const checked = selectedSet.has(opt.value);
            return (
              <label
                key={opt.value}
                className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                  checked
                    ? isExclude
                      ? 'bg-[#FEF2F2] text-[#991B1B]'
                      : 'bg-[#EFF4F9] text-[#0B3D6B]'
                    : 'text-[#334155] hover:bg-[#F8FAFC]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleItem(opt.value)}
                    className={`rounded border-[#CBD5E1] shrink-0 ${
                      isExclude ? 'accent-[#B91C1C]' : 'accent-[#0B3D6B]'
                    }`}
                  />
                  <span className="truncate">{opt.value}</span>
                </span>
                <span className="font-mono text-[11px] text-[#64748B] tabular-nums shrink-0">
                  {opt.count}
                </span>
              </label>
            );
          })
        )}
        {filteredOptions.length > 80 && (
          <div className="px-3 py-1.5 text-[11px] text-[#64748B] text-center bg-[#F8FAFC]">
            僅顯示前 80 項，請輸入關鍵字縮小範圍
          </div>
        )}
      </div>
    </div>
  );
}
