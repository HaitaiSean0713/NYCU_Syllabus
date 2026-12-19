import { useState, useCallback, useEffect } from 'react';
import {
  DAY_OPTIONS,
  DEFAULT_PERIOD_TIMES,
  type DayCode,
  type PeriodCode,
  type ScheduleMatchMode,
  type TimeCodeInfo,
} from '../shared/types';

interface TimeGridSelectorProps {
  selectedSlots: string[];
  onChange: (slots: string[]) => void;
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
  scheduleMode,
  onScheduleModeChange,
  includeUnscheduled,
  onIncludeUnscheduledChange,
  timeCodes,
}: TimeGridSelectorProps) {
  const [showEarly, setShowEarly] = useState(false);
  const [showEvening, setShowEvening] = useState(false);
  const [showWeekend, setShowWeekend] = useState(false);
  const [dragAction, setDragAction] = useState<'add' | 'remove' | null>(null);

  const selectedSet = new Set(selectedSlots);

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
      const next = new Set(selectedSlots);
      if (action === 'add') next.add(key);
      else next.delete(key);
      onChange(Array.from(next));
    },
    [selectedSlots, onChange]
  );

  const toggleDay = (day: DayCode) => {
    const dayKeys = visiblePeriods.map((p) => `${day}${p}`);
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
    const allSelected = rowKeys.every((k) => selectedSet.has(k));
    const next = new Set(selectedSlots);
    for (const k of rowKeys) {
      if (allSelected) next.delete(k);
      else next.add(k);
    }
    onChange(Array.from(next));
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

        <div className="flex items-center gap-3 text-xs text-[#475569]">
          <span className="tabular-nums">已選 {selectedSlots.length} 節</span>
          {selectedSlots.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[#B91C1C] hover:underline whitespace-nowrap shrink-0"
            >
              清空時段
            </button>
          )}
        </div>
      </div>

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
                    return (
                      <td key={key} className="p-0.5 border-r last:border-r-0 border-[#EEF2F6]">
                        <button
                          type="button"
                          aria-label={`${day.label} 第 ${period.toUpperCase()} 節 (${timeRange})`}
                          aria-pressed={active}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            const action = active ? 'remove' : 'add';
                            setDragAction(action);
                            applySlot(key, action);
                          }}
                          onMouseEnter={() => {
                            if (dragAction) applySlot(key, dragAction);
                          }}
                          className={`w-full h-5 rounded-[3px] transition-colors flex items-center justify-center focus-visible:outline-2 focus-visible:outline-[#0B3D6B] ${
                            active
                              ? 'bg-[#0B3D6B] text-white font-medium'
                              : 'bg-white hover:bg-[#EFF4F9] text-transparent'
                          }`}
                        >
                          {active ? '✓' : '·'}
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

      {/* Match mode options */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5 text-xs text-[#475569]">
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
            完全不衝堂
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
            有重疊即列出
          </button>
        </div>

        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeUnscheduled}
            onChange={(e) => onIncludeUnscheduledChange(e.target.checked)}
            className="rounded border-[#CBD5E1] text-[#0B3D6B] focus:ring-[#0B3D6B]"
          />
          <span>包含無固定節次／非同步遠距課</span>
        </label>
      </div>
    </div>
  );
}
