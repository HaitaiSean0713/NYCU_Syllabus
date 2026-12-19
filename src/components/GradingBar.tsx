import {
  GRADING_CATEGORY_LABELS,
  type CourseSyllabusSummary,
  type GradingCategory,
} from '../shared/types';

const CATEGORY_COLORS: Record<GradingCategory, string> = {
  exam: '#B91C1C',
  quiz: '#D97706',
  homework: '#0B3D6B',
  report: '#0F766E',
  attendance: '#475569',
  other: '#94A3B8',
};

const ORDER: GradingCategory[] = ['exam', 'quiz', 'homework', 'report', 'attendance', 'other'];

export function GradingBar({ syllabus }: { syllabus: CourseSyllabusSummary }) {
  if (syllabus.status === 'loading') {
    return (
      <div className="space-y-1.5 w-44">
        <div className="h-2 rounded-sm bg-[#E2E8F0] animate-pulse" />
        <div className="h-3 w-24 rounded-sm bg-[#F1F5F9] animate-pulse" />
      </div>
    );
  }

  if (syllabus.status === 'missing') {
    return (
      <div className="text-xs leading-snug">
        <span className="font-medium text-[#B45309]">無課程大綱</span>
        <p className="text-[11px] text-[#64748B]">時間符合，但尚未上傳大綱</p>
      </div>
    );
  }

  if (syllabus.status === 'file_only') {
    return (
      <div className="text-xs leading-snug">
        <span className="font-medium text-[#475569]">檔案型大綱</span>
        <p className="text-[11px] text-[#64748B]">需開啟官方 PDF／附件查看</p>
      </div>
    );
  }

  if (syllabus.status === 'loaded_no_grading') {
    return (
      <div className="text-xs leading-snug">
        <span className="font-medium text-[#B45309]">未填評量佔比</span>
        <p className="text-[11px] text-[#64748B]">已有大綱但未列配分</p>
      </div>
    );
  }

  if (syllabus.status === 'unloaded') {
    return (
      <div className="text-xs text-[#64748B]">尚未載入大綱</div>
    );
  }

  if (syllabus.status === 'error') {
    return (
      <div className="text-xs text-[#B91C1C]">大綱讀取失敗</div>
    );
  }

  const parsed = syllabus.parsedGrading;
  if (!parsed || !parsed.hasNumericBreakdown) {
    return (
      <div className="text-xs text-[#334155] leading-snug max-w-[220px] line-clamp-2" title={syllabus.rawExamScore}>
        {syllabus.rawExamScore || '無評量說明'}
      </div>
    );
  }

  const total = Math.max(parsed.totalPercent, 100);
  const nonZero = ORDER.filter((cat) => parsed.categoryTotals[cat] > 0);

  return (
    <div className="space-y-1.5 min-w-[180px] max-w-[240px]">
      <div
        className="flex h-2 w-full overflow-hidden rounded-[2px] bg-[#E2E8F0]"
        role="img"
        aria-label={nonZero
          .map((cat) => `${GRADING_CATEGORY_LABELS[cat]} ${parsed.categoryTotals[cat]}%`)
          .join('、')}
      >
        {nonZero.map((cat) => (
          <div
            key={cat}
            style={{
              width: `${(parsed.categoryTotals[cat] / total) * 100}%`,
              backgroundColor: CATEGORY_COLORS[cat],
            }}
            title={`${GRADING_CATEGORY_LABELS[cat]} ${parsed.categoryTotals[cat]}%`}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] tabular-nums leading-tight">
        {parsed.noExamDetected && (
          <span className="font-medium text-[#0F766E]">無考試</span>
        )}
        {nonZero.map((cat) => (
          <span key={cat} className="inline-flex items-center gap-1 text-[#334155]">
            <span
              className="inline-block w-1.5 h-1.5 rounded-[1px] shrink-0"
              style={{ backgroundColor: CATEGORY_COLORS[cat] }}
              aria-hidden="true"
            />
            <span>{shortCategoryLabel(cat)}</span>
            <span className="font-mono text-[#111827]">{parsed.categoryTotals[cat]}%</span>
          </span>
        ))}
      </div>
      {parsed.totalPercent > 105 && (
        <div className="text-[10px] text-[#64748B] tabular-nums">
          {parsed.isMultiPart
            ? `原綱含多單元／多段獨立評量（合計 ${parsed.totalPercent}%）`
            : `原綱含多軌或加分說明（合計 ${parsed.totalPercent}%）`}
        </div>
      )}
    </div>
  );
}

function shortCategoryLabel(cat: GradingCategory): string {
  switch (cat) {
    case 'exam':
      return '考試';
    case 'quiz':
      return '小考';
    case 'homework':
      return '作業';
    case 'report':
      return '報告';
    case 'attendance':
      return '參與';
    case 'other':
      return '其他';
  }
}
