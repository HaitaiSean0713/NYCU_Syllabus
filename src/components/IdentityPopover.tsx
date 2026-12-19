import { useEffect, useRef, useState } from 'react';
import { GraduationCap, X } from 'lucide-react';
import {
  COMMON_NYCU_DEPTS,
  STUDENT_GRADE_OPTIONS,
  type StudentGrade,
} from '../shared/types';

interface IdentityPopoverProps {
  department: string;
  grade: StudentGrade | '';
  excludeRestricted: boolean;
  onChange: (patch: {
    studentDepartment?: string;
    studentGrade?: StudentGrade | '';
    excludeRestrictedCourses?: boolean;
  }) => void;
}

export function IdentityPopover({
  department,
  grade,
  excludeRestricted,
  onChange,
}: IdentityPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const hasIdentity = department.trim() !== '' || grade !== '';
  const gradeLabel =
    STUDENT_GRADE_OPTIONS.find((g) => g.value === grade && g.value !== '')?.label || '';
  const summaryLabel = hasIdentity
    ? [department.trim().replace(/學系$/, '系'), gradeLabel].filter(Boolean).join(' · ')
    : '身分';

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={hasIdentity ? `身分設定：${summaryLabel}` : '設定科系與年級'}
        className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap shrink-0 max-w-[160px] sm:max-w-[200px] ${
          hasIdentity && excludeRestricted
            ? 'border-[#F59E0B]/60 bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
            : 'border-[#D8DEE6] bg-white text-[#334155] hover:border-[#0B3D6B] hover:text-[#0B3D6B]'
        }`}
      >
        <GraduationCap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate hidden sm:inline">{summaryLabel}</span>
        <span className="sm:hidden">{hasIdentity ? '已設' : '身分'}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="設定科系與年級"
          className="absolute right-0 mt-2 w-[290px] sm:w-[310px] rounded-md border border-[#E2E6EC] bg-white shadow-lg p-4 z-50 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#111827]">科系與年級</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="關閉身分設定"
              className="p-0.5 text-[#64748B] hover:text-[#111827]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2.5 text-xs">
            <div>
              <label htmlFor="identity-dept-input" className="block text-[#475569] mb-1">
                系所
              </label>
              <input
                id="identity-dept-input"
                type="text"
                list="nycu-common-depts"
                value={department}
                onChange={(e) => onChange({ studentDepartment: e.target.value })}
                placeholder="例：資訊工程學系、資工系"
                className="w-full px-2.5 py-1.5 bg-white border border-[#D8DEE6] rounded-md text-[#111827] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0B3D6B]"
              />
              <datalist id="nycu-common-depts">
                {COMMON_NYCU_DEPTS.map((dep) => (
                  <option key={dep} value={dep} />
                ))}
              </datalist>
            </div>

            <div>
              <label htmlFor="identity-grade-select" className="block text-[#475569] mb-1">
                年級
              </label>
              <select
                id="identity-grade-select"
                value={grade}
                onChange={(e) =>
                  onChange({ studentGrade: e.target.value as StudentGrade | '' })
                }
                className="w-full px-2.5 py-1.5 bg-white border border-[#D8DEE6] rounded-md text-[#111827] focus:outline-none focus:border-[#0B3D6B]"
              >
                {STUDENT_GRADE_OPTIONS.map((opt) => (
                  <option key={opt.value || 'none'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-start gap-2 cursor-pointer text-[#334155] pt-0.5">
              <input
                type="checkbox"
                checked={excludeRestricted}
                onChange={(e) => onChange({ excludeRestrictedCourses: e.target.checked })}
                className="mt-0.5 accent-[#B45309]"
              />
              <span>
                排除不符資格課程
                <span className="block text-[11px] text-[#64748B]">
                  保留「優先」與人數上限課程
                </span>
              </span>
            </label>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#F1F5F9]">
            <button
              type="button"
              onClick={() =>
                onChange({ studentDepartment: '', studentGrade: '' })
              }
              disabled={!hasIdentity}
              className="text-xs text-[#64748B] hover:text-[#B91C1C] disabled:opacity-40"
            >
              清除
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3 py-1.5 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52]"
            >
              套用
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
