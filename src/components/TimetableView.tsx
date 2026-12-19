import { AlertTriangle, Download, Trash2 } from 'lucide-react';
import {
  CAMPUS_LABELS,
  DAY_OPTIONS,
  DEFAULT_PERIOD_TIMES,
  ONLINE_MODE_LABELS,
  type CourseRecord,
  type PeriodCode,
} from '../shared/types';
import { findTimeConflicts } from '../shared/parser';

interface TimetableViewProps {
  savedCourses: CourseRecord[];
  onRemove: (courseKey: string) => void;
  onClearAll: () => void;
  onSelectCourse: (course: CourseRecord) => void;
  onBackToSearch: () => void;
}

const DISPLAY_PERIODS: PeriodCode[] = [
  'y',
  'z',
  '1',
  '2',
  '3',
  '4',
  'n',
  '5',
  '6',
  '7',
  '8',
  '9',
  'a',
  'b',
  'c',
  'd',
];

export function TimetableView({
  savedCourses,
  onRemove,
  onClearAll,
  onSelectCourse,
  onBackToSearch,
}: TimetableViewProps) {
  const conflicts = findTimeConflicts(savedCourses);
  const totalCredits = savedCourses.reduce((sum, c) => sum + c.credit, 0);

  const slotMap = new Map<string, CourseRecord[]>();
  const unscheduled: CourseRecord[] = [];
  for (const c of savedCourses) {
    if (c.slotKeys.length === 0) {
      unscheduled.push(c);
    } else {
      for (const k of c.slotKeys) {
        const list = slotMap.get(k) || [];
        list.push(c);
        slotMap.set(k, list);
      }
    }
  }

  const handleExportCsv = () => {
    const header = [
      '學期',
      '課號',
      '永久課號',
      '課程名稱',
      '開課單位',
      '教師',
      '選別',
      '學分',
      '時間地點',
      '校區',
      '授課模式',
      '評量方式與佔比',
      '官方連結',
    ];
    const escapeCell = (v: string | number) =>
      `"${String(v ?? '').replace(/"/g, '""')}"`;

    const rows = savedCourses.map((c) => [
      `${c.acy}${c.sem}`,
      c.cosId,
      c.cosCode,
      c.cosName,
      c.depCname,
      c.teacherRaw,
      c.cosType,
      c.credit,
      c.cosTimeRaw,
      c.campuses.map((x) => CAMPUS_LABELS[x]).join('/'),
      ONLINE_MODE_LABELS[c.onlineMode],
      c.syllabus.rawExamScore || (c.syllabus.status === 'missing' ? '無課程大綱' : ''),
      c.officialUrl,
    ]);

    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escapeCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nycu-timetable-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (savedCourses.length === 0) {
    return (
      <div className="border border-[#E2E6EC] rounded-md bg-white px-6 py-20 text-center">
        <p className="text-lg font-semibold text-[#111827]">尚未加入任何預排課程</p>
        <p className="mt-2 text-sm text-[#64748B]">
          回到「課程搜尋」點擊任意課程旁的「加入」，系統會自動整理週課表、計算總學分並偵測衝堂。
        </p>
        <button
          type="button"
          onClick={onBackToSearch}
          className="mt-5 px-4 py-2 rounded-md bg-[#0B3D6B] text-white text-sm font-medium hover:bg-[#082E52] transition-colors"
        >
          前往課程搜尋
        </button>
      </div>
    );
  }

  const hasWeekend = savedCourses.some((c) =>
    c.slotKeys.some((k) => k.startsWith('S') || k.startsWith('U'))
  );
  const days = hasWeekend ? DAY_OPTIONS : DAY_OPTIONS.slice(0, 5);

  return (
    <div className="space-y-6">
      {/* Summary Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E2E6EC]">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <h1 className="text-xl font-bold text-[#111827]">預排課表</h1>
          <div className="flex items-center gap-3 text-sm text-[#475569] tabular-nums">
            <span>共 {savedCourses.length} 門課</span>
            <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
            <span>已知學分 {totalCredits.toFixed(1).replace(/\.0$/, '')}{savedCourses.some(c => c.importedUnverified) ? '（部分未確認）' : ''}</span>
            {conflicts.size > 0 && (
              <>
                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                <span className="inline-flex items-center gap-1 font-medium text-[#B91C1C]">
                  <AlertTriangle className="w-4 h-4" />
                  偵測到 {conflicts.size} 門課程衝堂
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#D8DEE6] bg-white text-xs font-medium text-[#111827] hover:border-[#0B3D6B] hover:text-[#0B3D6B]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>匯出 CSV</span>
          </button>
          <button
            type="button"
            onClick={onClearAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#FECACA] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>清空課表</span>
          </button>
        </div>
      </div>

      {/* Weekly Calendar Grid */}
      <div className="border border-[#E2E6EC] rounded-md bg-white overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse table-fixed">
          <thead>
            <tr className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-xs font-medium text-[#475569]">
              <th className="w-24 py-2.5 px-2 text-left border-r border-[#E2E6EC]">節次</th>
              {days.map((d) => (
                <th key={d.code} className="py-2.5 px-2 text-center border-r last:border-r-0 border-[#E2E6EC]">
                  {d.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DISPLAY_PERIODS.map((period) => (
              <tr key={period} className="border-b last:border-b-0 border-[#EEF2F6]">
                <th className="py-2 px-2 text-left bg-[#F8FAFC] border-r border-[#E2E6EC] align-top">
                  <span className="font-mono text-xs font-semibold uppercase text-[#334155] block">
                    {period}
                  </span>
                  <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                    {DEFAULT_PERIOD_TIMES[period]}
                  </span>
                </th>
                {days.map((day) => {
                  const key = `${day.code}${period}`;
                  const items = slotMap.get(key) || [];
                  const isConflict = items.length > 1;
                  return (
                    <td
                      key={key}
                      className={`p-1.5 align-top border-r last:border-r-0 border-[#EEF2F6] min-h-[52px] ${
                        isConflict ? 'bg-[#FEF2F2]' : ''
                      }`}
                    >
                      <div className="space-y-1">
                        {items.map((c) => (
                          <button
                            key={c.key}
                            type="button"
                            disabled={c.importedUnverified}
                            onClick={() => onSelectCourse(c)}
                            className={`w-full text-left p-1.5 rounded text-xs transition-colors border ${
                              isConflict
                                ? 'bg-white border-[#FCA5A5] text-[#991B1B] hover:border-[#DC2626]'
                                : 'bg-[#EFF4F9] border-[#CBD5E1] text-[#0B3D6B] hover:border-[#0B3D6B]'
                            }`}
                          >
                            <div className="font-medium leading-tight line-clamp-2">
                              {c.cosName}
                            </div>
                            <div className="text-[10px] opacity-80 mt-0.5 truncate font-mono">
                              {c.importedUnverified ? '既有自訂課程' : c.rooms[0] || ONLINE_MODE_LABELS[c.onlineMode]}
                            </div>
                          </button>
                        ))}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Saved List (including unscheduled courses) */}
      <div className="border border-[#E2E6EC] rounded-md bg-white overflow-x-auto">
        <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E6EC] text-xs font-medium text-[#475569]">
          已預排課程清單
          {unscheduled.length > 0 && `（含 ${unscheduled.length} 門無固定節次課程）`}
        </div>
        <div className="divide-y divide-[#EEF2F6]">
          {savedCourses.map((c) => {
            const isConf = conflicts.has(c.key);
            return (
              <div
                key={c.key}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={c.importedUnverified}
                      onClick={() => onSelectCourse(c)}
                      className="font-semibold text-[#111827] hover:text-[#0B3D6B] hover:underline truncate"
                    >
                      {c.cosName}
                    </button>
                    {isConf && (
                      <span className="text-xs font-medium text-[#B91C1C]">衝堂</span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-[#64748B] tabular-nums">
                    {c.importedUnverified ? '既有自訂課程（學分、教師未確認）' : `${c.cosId} · ${c.depCname} · ${c.teacherRaw || '未公布'} · ${c.credit} 學分`} ·{' '}
                    <span className="font-mono">{c.cosTimeRaw || '無固定節次'}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(c.key)}
                  aria-label={`移除「${c.cosName}」`}
                  className="text-xs text-[#B91C1C] hover:underline whitespace-nowrap shrink-0"
                >
                  移除
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
