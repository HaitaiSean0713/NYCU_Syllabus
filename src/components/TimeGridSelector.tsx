import { useState, useCallback, useEffect } from 'react';
import { ImageUp } from 'lucide-react';
import {
  DAY_OPTIONS,
  DEFAULT_PERIOD_TIMES,
  type DayCode,
  type PeriodCode,
  type ScheduleMatchMode,
  type TimeCodeInfo,
} from '../shared/types';
import { computeAvailableSlotsFromOccupied } from '../shared/parser';

interface TimeGridSelectorProps {
  selectedSlots: string[];
  onChange: (slots: string[]) => void;
  occupiedSlots?: string[];
  occupiedSlotLabels?: Record<string, string[]>;
  onOccupiedChange?: (slots: string[]) => void;
  excludeOccupiedSlots?: boolean;
  onExcludeOccupiedChange?: (val: boolean) => void;
  onOpenImport?: () => void;
  scheduleMode: ScheduleMatchMode;
  onScheduleModeChange: (mode: ScheduleMatchMode) => void;
  includeUnscheduled: boolean;
  onIncludeUnscheduledChange: (val: boolean) => void;
  timeCodes: TimeCodeInfo[];
}

const DAYTIME_PERIODS: PeriodCode[] = ['1', '2', '3', '4', 'n', '5', '6', '7', '8', '9'];
const EVENING_PERIODS: PeriodCode[] = ['a', 'b', 'c', 'd'];
const EXTRA_EARLY_PERIODS: PeriodCode[] = ['y', 'z'];

export function TimeGridSelector({
  selectedSlots,
  onChange,
  occupiedSlots = [],
  occupiedSlotLabels = {},
  onOccupiedChange,
  excludeOccupiedSlots = true,
  onExcludeOccupiedChange,
  onOpenImport,
  scheduleMode,
  onScheduleModeChange,
  includeUnscheduled,
  onIncludeUnscheduledChange,
  timeCodes,
}: TimeGridSelectorProps) {
  const [showEarly, setShowEarly] = useState(false);
  const [showEvening, setShowEvening] = useState(false);
  const [showWeekend, setShowWeekend] = useState(false);
  const [editTarget, setEditTarget] = useState<'available' | 'occupied'>('available');
  const [dragAction, setDragAction] = useState<'add' | 'remove' | null>(null);

  const selectedSet = new Set(selectedSlots);
  const occupiedSet = new Set(occupiedSlots);

  // Auto-expand weekend / early / evening if occupied slots fall in those ranges
  useEffect(() => {
    if (occupiedSlots.some((s) => s.startsWith('S') || s.startsWith('U'))) setShowWeekend(true);
    if (occupiedSlots.some((s) => s.endsWith('y') || s.endsWith('z'))) setShowEarly(true);
    if (occupiedSlots.some((s) => ['a', 'b', 'c', 'd'].includes(s.slice(-1)))) setShowEvening(true);
  }, [occupiedSlots]);

  const timeMap = new Map<PeriodCode, string>();
  for (const tc of timeCodes) {
    timeMap.set(tc.code, tc.time);
  }

  const visibleDays = showWeekend ? DAY_OPTIONS : DAY_OPTIONS.slice(0, 5);
  const visiblePeriods: PeriodCode[] = [
    ...(showEarly ? EXTRA_EARLY_PERIODS : []),
    ...DAYTIME_PERIODS,
    ...(showEvening ? EVENING_PERIODS : []),
  ];

  useEffect(() => {
    const handleUp = () => setDragAction(null);
    window.addEventListener('mouseup', handleUp);
    return () => window.removeEventListener('mouseup', handleUp);
  }, []);

  const applySlot = useCallback(
    (key: string, action: 'add' | 'remove') => {
      if (editTarget === 'occupied' && onOccupiedChange) {
        const next = new Set(occupiedSlots);
        if (action === 'add') next.add(key);
        else next.delete(key);
        onOccupiedChange(Array.from(next));
        return;
      }
      const next = new Set(selectedSlots);
      if (action === 'add') next.add(key);
      else next.delete(key);
      onChange(Array.from(next));
    },
    [editTarget, onOccupiedChange, occupiedSlots, selectedSlots, onChange]
  );

  const toggleDay = (day: DayCode) => {
    const dayKeys = visiblePeriods.map((p) => `${day}${p}`);
    if (editTarget === 'occupied' && onOccupiedChange) {
      const allSelected = dayKeys.every((k) => occupiedSet.has(k));
      const next = new Set(occupiedSlots);
      for (const k of dayKeys) {
        if (allSelected) next.delete(k);
        else next.add(k);
      }
      onOccupiedChange(Array.from(next));
      return;
    }
    const allSelected = dayKeys.every((k) => selectedSet.has(k));
    const next = new Set(selectedSlots);
    for (const k of dayKeys) {
      if (allSelected) next.delete(k);
      else next.add(k);
    }
    onChange(Array.from(next));
  };

  const togglePeriodRow = (period: PeriodCode) => {
    const rowKeys = visibleDays.map((d) => `${d.code}${period}`);
    if (editTarget === 'occupied' && onOccupiedChange) {
      const allSelected = rowKeys.every((k) => occupiedSet.has(k));
      const next = new Set(occupiedSlots);
      for (const k of rowKeys) {
        if (allSelected) next.delete(k);
        else next.add(k);
      }
      onOccupiedChange(Array.from(next));
      return;
    }
    const allSelected = rowKeys.every((k) => selectedSet.has(k));
    const next = new Set(selectedSlots);
    for (const k of rowKeys) {
      if (allSelected) next.delete(k);
      else next.add(k);
    }
    onChange(Array.from(next));
  };

  const handleFillFreeSlots = () => {
    const free = computeAvailableSlotsFromOccupied(occupiedSlots, {
      includeWeekend: showWeekend,
      includeEarly: showEarly,
      includeEvening: showEvening,
    });
    onChange(free);
    onScheduleModeChange('subset');
    onExcludeOccupiedChange?.(true);
  };

  const applyPreset = (periods: PeriodCode[], days: DayCode[] = ['M', 'T', 'W', 'R', 'F']) => {
    const keys: string[] = [];
    for (const d of days) {
      for (const p of periods) keys.push(`${d}${p}`);
    }
    const allSelected = keys.every((k) => selectedSet.has(k));
    const next = new Set(selectedSlots);
    for (const k of keys) {
      if (allSelected) next.delete(k);
      else next.add(k);
    }
    onChange(Array.from(next));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => applyPreset(['1', '2', '3', '4'])}
            className="px-2.5 py-1 rounded border border-[#D8DEE6] bg-white text-[#334155] hover:border-[#0B3D6B] hover:text-[#0B3D6B] transition-colors whitespace-nowrap shrink-0"
          >
            平日上午
          </button>
          <button
            type="button"
            onClick={() => applyPreset(['5', '6', '7', '8', '9'])}
            className="px-2.5 py-1 rounded border border-[#D8DEE6] bg-white text-[#334155] hover:border-[#0B3D6B] hover:text-[#0B3D6B] transition-colors whitespace-nowrap shrink-0"
          >
            平日下午
          </button>
          <button
            type="button"
            onClick={() => {
              setShowEvening(true);
              applyPreset(['a', 'b', 'c', 'd']);
            }}
            className="px-2.5 py-1 rounded border border-[#D8DEE6] bg-white text-[#334155] hover:border-[#0B3D6B] hover:text-[#0B3D6B] transition-colors whitespace-nowrap shrink-0"
          >
            平日晚間
          </button>
          <button
            type="button"
            onClick={() => setShowWeekend((v) => !v)}
            className={`px-2.5 py-1 rounded border transition-colors whitespace-nowrap shrink-0 ${
              showWeekend
                ? 'border-[#0B3D6B] bg-[#0B3D6B]/5 text-[#0B3D6B]'
                : 'border-[#D8DEE6] bg-white text-[#475569] hover:text-[#0B3D6B]'
            }`}
          >
            {showWeekend ? '隱藏週末' : '顯示週末'}
          </button>
          <button
            type="button"
            onClick={() => setShowEarly((v) => !v)}
            className={`px-2.5 py-1 rounded border transition-colors whitespace-nowrap shrink-0 ${
              showEarly
                ? 'border-[#0B3D6B] bg-[#0B3D6B]/5 text-[#0B3D6B]'
                : 'border-[#D8DEE6] bg-white text-[#475569] hover:text-[#0B3D6B]'
            }`}
          >
            {showEarly ? '隱藏早課' : '早課 y/z'}
          </button>
          <button
            type="button"
            onClick={() => setShowEvening((v) => !v)}
            className={`px-2.5 py-1 rounded border transition-colors whitespace-nowrap shrink-0 ${
              showEvening
                ? 'border-[#0B3D6B] bg-[#0B3D6B]/5 text-[#0B3D6B]'
                : 'border-[#D8DEE6] bg-white text-[#475569] hover:text-[#0B3D6B]'
            }`}
          >
            {showEvening ? '隱藏晚間' : '晚間 a-d'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#475569]">
          {onOccupiedChange && (
            <div
              role="group"
              aria-label="點擊格子編輯模式"
              className="inline-flex items-center p-0.5 rounded bg-[#EEF2F6]"
            >
              <button
                type="button"
                onClick={() => setEditTarget('available')}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  editTarget === 'available'
                    ? 'bg-white text-[#0B3D6B] shadow-sm'
                    : 'text-[#64748B] hover:text-[#111827]'
                }`}
              >
                勾選可上課
              </button>
              <button
                type="button"
                onClick={() => setEditTarget('occupied')}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                  editTarget === 'occupied'
                    ? 'bg-white text-[#C2410C] shadow-sm'
                    : 'text-[#64748B] hover:text-[#111827]'
                }`}
              >
                標記已有課
              </button>
            </div>
          )}
          <span className="tabular-nums">可上課 {selectedSlots.length} 節</span>
          {selectedSlots.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[#64748B] hover:text-[#B91C1C] hover:underline whitespace-nowrap shrink-0"
            >
              清空可上課
            </button>
          )}
        </div>
      </div>

      {/* Occupied Timetable Status & Quick Actions */}
      {occupiedSlots.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md border border-[#FDBA74] bg-[#FFF7ED] text-xs text-[#9A3412]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium tabular-nums">
              已排課程 {occupiedSlots.length} 節
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[#7C2D12]">
              <input
                type="checkbox"
                checked={excludeOccupiedSlots}
                onChange={(e) => onExcludeOccupiedChange?.(e.target.checked)}
                className="rounded border-[#FDBA74] accent-[#C2410C]"
              />
              <span>自動排除衝堂課程</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleFillFreeSlots}
              className="px-2.5 py-1 rounded border border-[#0B3D6B] bg-white text-[#0B3D6B] font-medium hover:bg-[#EFF4F9] transition-colors whitespace-nowrap"
            >
              自動填入剩餘空堂
            </button>
            {onOpenImport && (
              <button
                type="button"
                onClick={onOpenImport}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#FDBA74] bg-white text-[#9A3412] hover:bg-[#FFEDD5] transition-colors whitespace-nowrap"
              >
                <ImageUp className="w-3 h-3" />
                <span>重新匯入</span>
              </button>
            )}
            {onOccupiedChange && (
              <button
                type="button"
                onClick={() => onOccupiedChange([])}
                className="text-[#B91C1C] hover:underline whitespace-nowrap"
              >
                清除已排
              </button>
            )}
          </div>
        </div>
      )}

      {/* Interactive Weekly Grid */}
      <div className="overflow-x-auto select-none border border-[#E2E6EC] rounded-md bg-white">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[#F8FAFC] border-b border-[#E2E6EC]">
              <th className="w-24 px-2 py-1.5 text-left font-medium text-[#64748B] border-r border-[#E2E6EC]">
                節次
              </th>
              {visibleDays.map((day) => {
                const dayAll = visiblePeriods.every((p) => selectedSet.has(`${day.code}${p}`));
                return (
                  <th key={day.code} className="p-0 border-r last:border-r-0 border-[#E2E6EC]">
                    <button
                      type="button"
                      onClick={() => toggleDay(day.code)}
                      aria-label={`全選或取消${day.label}`}
                      className={`w-full py-1.5 px-1 font-medium transition-colors ${
                        dayAll
                          ? 'bg-[#0B3D6B] text-white'
                          : 'text-[#334155] hover:bg-[#EFF4F9]'
                      }`}
                    >
                      {day.short}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visiblePeriods.map((period) => {
              const rowAll = visibleDays.every((d) => selectedSet.has(`${d.code}${period}`));
              const timeRange = timeMap.get(period) || DEFAULT_PERIOD_TIMES[period];
              return (
                <tr key={period} className="border-b last:border-b-0 border-[#EEF2F6]">
                  <th className="p-0 border-r border-[#E2E6EC] bg-[#F8FAFC]">
                    <button
                      type="button"
                      onClick={() => togglePeriodRow(period)}
                      aria-label={`全選或取消第 ${period.toUpperCase()} 節`}
                      className={`w-full flex items-center justify-between px-2 py-1 text-left transition-colors ${
                        rowAll
                          ? 'bg-[#0B3D6B] text-white'
                          : 'text-[#334155] hover:bg-[#EFF4F9]'
                      }`}
                    >
                      <span className="font-mono font-medium uppercase">{period}</span>
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          rowAll ? 'text-white/85' : 'text-[#64748B]'
                        }`}
                      >
                        {timeRange.split('~')[0]}
                      </span>
                    </button>
                  </th>
                  {visibleDays.map((day) => {
                    const key = `${day.code}${period}`;
                    const active = selectedSet.has(key);
                    const occupied = occupiedSet.has(key);
                    const occNames = occupiedSlotLabels[key] || [];
                    const isPressed = editTarget === 'occupied' ? occupied : active;
                    const tooltip = occupied
                      ? `${day.label} 第 ${period.toUpperCase()} 節 (${timeRange}) — 已排課${occNames.length > 0 ? `：${occNames.join(' / ')}` : ''}`
                      : `${day.label} 第 ${period.toUpperCase()} 節 (${timeRange})`;
                    return (
                      <td key={key} className="p-0.5 border-r last:border-r-0 border-[#EEF2F6]">
                        <button
                          type="button"
                          title={tooltip}
                          aria-label={tooltip}
                          aria-pressed={isPressed}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            const action = isPressed ? 'remove' : 'add';
                            setDragAction(action);
                            applySlot(key, action);
                          }}
                          onMouseEnter={() => {
                            if (dragAction) applySlot(key, dragAction);
                          }}
                          className={`w-full h-5 rounded-[3px] transition-colors flex items-center justify-center focus-visible:outline-2 focus-visible:outline-[#0B3D6B] text-[10px] ${
                            occupied && active
                              ? 'bg-[#B45309] text-white font-medium'
                              : occupied
                                ? 'bg-[#C2410C] text-white font-medium hover:bg-[#9A3412]'
                                : active
                                  ? 'bg-[#0B3D6B] text-white font-medium'
                                  : editTarget === 'occupied'
                                    ? 'bg-white hover:bg-[#FFF7ED] text-transparent'
                                    : 'bg-white hover:bg-[#EFF4F9] text-transparent'
                          }`}
                        >
                          {occupied ? '已' : active ? '✓' : '·'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Match mode & compact legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-[#475569]">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="時段符合模式"
            className="inline-flex items-center p-0.5 rounded-md bg-[#EEF2F6]"
          >
            <button
              type="button"
              onClick={() => onScheduleModeChange('subset')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                scheduleMode === 'subset'
                  ? 'bg-white text-[#0B3D6B] shadow-sm'
                  : 'text-[#475569] hover:text-[#111827]'
              }`}
            >
              完全符合
            </button>
            <button
              type="button"
              onClick={() => onScheduleModeChange('overlap')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                scheduleMode === 'overlap'
                  ? 'bg-white text-[#0B3D6B] shadow-sm'
                  : 'text-[#475569] hover:text-[#111827]'
              }`}
            >
              有重疊即列
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeUnscheduled}
              onChange={(e) => onIncludeUnscheduledChange(e.target.checked)}
              className="rounded border-[#CBD5E1] accent-[#0B3D6B]"
            />
            <span>含無固定節次</span>
          </label>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#64748B]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#0B3D6B]" />
            <span>可上課</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#C2410C]" />
            <span>已有課</span>
          </span>
        </div>
      </div>
    </div>
  );
}
