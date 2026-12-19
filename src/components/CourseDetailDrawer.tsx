import { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Wifi,
  X,
} from 'lucide-react';
import {
  CAMPUS_LABELS,
  GRADING_CATEGORY_LABELS,
  ONLINE_MODE_LABELS,
  type CourseRecord,
  type CourseSyllabusDetail,
} from '../shared/types';
import { GradingBar } from './GradingBar';

interface CourseDetailDrawerProps {
  course: CourseRecord | null;
  onClose: () => void;
  isSaved: boolean;
  onToggleSave: (course: CourseRecord) => void;
  onExcludeDepartment: (depName: string) => void;
  onExcludeTeacher: (teacherName: string) => void;
  onDetailLoaded: (courseKey: string, detail: CourseSyllabusDetail) => void;
}

export function CourseDetailDrawer({
  course,
  onClose,
  isSaved,
  onToggleSave,
  onExcludeDepartment,
  onExcludeTeacher,
  onDetailLoaded,
}: CourseDetailDrawerProps) {
  const [detail, setDetail] = useState<CourseSyllabusDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onCloseRef = useRef(onClose);
  const onDetailLoadedRef = useRef(onDetailLoaded);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    onDetailLoadedRef.current = onDetailLoaded;
  }, [onDetailLoaded]);

  const courseKey = course?.key ?? null;
  const courseAcy = course?.acy ?? '';
  const courseSem = course?.sem ?? '';
  const courseCosId = course?.cosId ?? '';
  const courseOutlineType = course?.outlineType ?? 'none';

  // Separate Escape listener so it never triggers syllabus refetches
  useEffect(() => {
    if (!courseKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [courseKey]);

  // Fetch full syllabus ONLY when the selected course identity changes
  useEffect(() => {
    if (!courseKey) {
      setDetail(null);
      setLoading(false);
      setError(null);
      return;
    }

    if (courseOutlineType !== 'data') {
      setDetail(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setDetail(null);
    setLoading(true);
    setError(null);
    fetch(
      `/api/syllabus/${encodeURIComponent(courseAcy)}/${encodeURIComponent(courseSem)}/${encodeURIComponent(courseCosId)}`
    )
      .then(async (res) => {
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || '讀取大綱失敗');
        }
        return (await res.json()) as CourseSyllabusDetail;
      })
      .then((data) => {
        if (cancelled) return;
        setDetail(data);
        onDetailLoadedRef.current(courseKey, data);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '無法讀取完整大綱');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [courseKey, courseAcy, courseSem, courseCosId, courseOutlineType]);

  if (!course) return null;

  const campusText =
    course.campuses.length > 0
      ? course.campuses.map((c) => CAMPUS_LABELS[c]).join(' / ')
      : '線上 / 未定校區';

  const activeSyllabus = detail || course.syllabus;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`${course.cosName} 課程大綱詳情`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white h-full overflow-y-auto thin-scrollbar border-l border-[#E2E6EC] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Drawer Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-[#E2E6EC] px-6 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] tabular-nums">
              <span className="font-mono">{course.acy}-{course.sem}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{course.cosId}</span>
              {course.cosCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{course.cosCode}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{course.cosType}</span>
              <span aria-hidden="true">·</span>
              <span>{course.credit} 學分 / {course.hours} 小時</span>
            </div>
            <h2 className="mt-1 text-xl font-bold text-[#111827] leading-snug">
              {course.cosName}
            </h2>
            {course.cosEngName && (
              <p className="text-sm text-[#64748B]">{course.cosEngName}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉課程大綱詳情"
            className="p-1.5 rounded-md text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#111827] shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Strip */}
        <div className="px-6 py-3 bg-[#F8FAFC] border-b border-[#E2E6EC] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleSave(course)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors ${
                isSaved
                  ? 'bg-[#0B3D6B] border-[#0B3D6B] text-white'
                  : 'bg-white border-[#D8DEE6] text-[#111827] hover:border-[#0B3D6B] hover:text-[#0B3D6B]'
              }`}
            >
              {isSaved ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
              <span>{isSaved ? '已加入預排課表' : '加入預排課表'}</span>
            </button>

            <a
              href={course.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-[#D8DEE6] bg-white text-[#334155] hover:border-[#0B3D6B] hover:text-[#0B3D6B]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>官方時間表頁面</span>
            </a>
          </div>

          <button
            type="button"
            onClick={() => {
              onExcludeDepartment(course.depCname);
              onClose();
            }}
            className="inline-flex items-center gap-1 text-xs text-[#B91C1C] hover:underline"
          >
            <Ban className="w-3.5 h-3.5" />
            <span>排除「{course.depCname}」</span>
          </button>
        </div>

        {/* Body Content */}
        <div className="p-6 space-y-6 text-sm text-[#1E293B]">
          {/* Core Meta */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-5 border-b border-[#EEF2F6]">
            <div>
              <h3 className="text-xs font-medium text-[#64748B]">開課單位</h3>
              <p className="mt-1 font-medium text-[#111827]">{course.depCname}</p>
            </div>
            <div>
              <h3 className="text-xs font-medium text-[#64748B]">時間與上課地點</h3>
              <p className="mt-1 font-mono text-[#111827] tabular-nums">
                {course.cosTimeRaw || '無固定節次'}
              </p>
              <p className="mt-0.5 text-xs text-[#475569] flex items-center gap-1.5">
                <span>{campusText}</span>
                {course.onlineMode !== 'in_person' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-[#0F766E] font-medium">
                      <Wifi className="w-3 h-3" />
                      {ONLINE_MODE_LABELS[course.onlineMode]}
                    </span>
                  </>
                )}
              </p>
              {course.onlineReason && (
                <p className="mt-0.5 text-[11px] text-[#64748B]">{course.onlineReason}</p>
              )}
            </div>

            <div className="sm:col-span-2">
              <h3 className="text-xs font-medium text-[#64748B]">授課教師</h3>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {course.teachers.length > 0 ? (
                  course.teachers.map((t) => (
                    <span key={t} className="inline-flex items-center gap-1.5 text-[#111827]">
                      <span>{t}</span>
                      <button
                        type="button"
                        onClick={() => {
                          onExcludeTeacher(t);
                          onClose();
                        }}
                        aria-label={`排除教授「${t}」`}
                        className="text-[11px] text-[#94A3B8] hover:text-[#B91C1C]"
                        title={`排除教授「${t}」`}
                      >
                        (排除)
                      </button>
                    </span>
                  ))
                ) : (
                  <span className="text-[#64748B]">{course.teacherRaw || '未公布'}</span>
                )}
              </div>
            </div>

            {course.attributes.length > 0 && (
              <div className="sm:col-span-2">
                <h3 className="text-xs font-medium text-[#64748B]">課程屬性</h3>
                <p className="mt-1 text-xs text-[#0B3D6B] leading-relaxed">
                  {course.attributes.map((a) => a.name).join(' · ')}
                </p>
              </div>
            )}

            {(course.memo || course.brief) && (
              <div className="sm:col-span-2">
                <h3 className="text-xs font-medium text-[#64748B]">課程備註</h3>
                <p className="mt-1 text-xs text-[#334155] whitespace-pre-wrap leading-relaxed">
                  {[course.brief, course.memo].filter(Boolean).join('\n')}
                </p>
              </div>
            )}
          </section>

          {/* Grading section */}
          <section className="space-y-3 pb-5 border-b border-[#EEF2F6]">
            <h3 className="text-sm font-semibold text-[#111827]">評量方式與佔比</h3>
            {loading ? (
              <div className="space-y-2 py-2">
                <div className="h-3 w-2/3 bg-[#E2E8F0] rounded animate-pulse" />
                <div className="h-3 w-1/2 bg-[#F1F5F9] rounded animate-pulse" />
              </div>
            ) : error ? (
              <p className="text-xs text-[#B91C1C]">{error}</p>
            ) : (
              <>
                <GradingBar syllabus={activeSyllabus} />
                {activeSyllabus.parsedGrading?.items && activeSyllabus.parsedGrading.items.length > 0 && (
                  <div className="border border-[#E2E6EC] rounded-md overflow-hidden">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-[#475569]">
                        <tr>
                          <th className="py-2 px-3 text-left font-medium">項目</th>
                          <th className="py-2 px-3 text-left font-medium">分類</th>
                          <th className="py-2 px-3 text-right font-medium">佔比</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EEF2F6]">
                        {activeSyllabus.parsedGrading.items.map((item, i) => (
                          <tr key={i}>
                            <td className="py-2 px-3 text-[#111827]">
                              {item.label}
                              {item.note && (
                                <span className="block text-[11px] text-[#64748B] mt-0.5">
                                  {item.note}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-[#475569]">
                              {GRADING_CATEGORY_LABELS[item.category]}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-[#111827]">
                              {item.percent}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {activeSyllabus.rawExamScore && (
                  <div className="bg-[#F8FAFC] border border-[#E2E6EC] rounded-md p-3">
                    <div className="text-[11px] text-[#64748B] mb-1">官方原始配分說明</div>
                    <p className="text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                      {activeSyllabus.rawExamScore}
                    </p>
                  </div>
                )}

                {!activeSyllabus.rawExamScore && course.outlineType === 'none' && (
                  <p className="text-xs text-[#B45309]">
                    此課程於官方時間表尚未上傳課程大綱，但上課時間與其他篩選條件相符。
                  </p>
                )}
              </>
            )}
          </section>

          {/* Outline, textbook, prerequisite */}
          {detail && (
            <>
              {(detail.outlineFull || detail.prerequisite || detail.teachMethod || detail.textbook) && (
                <section className="space-y-4 pb-5 border-b border-[#EEF2F6]">
                  {detail.prerequisite && (
                    <div>
                      <h3 className="text-xs font-medium text-[#64748B]">先修科目或先備能力</h3>
                      <p className="mt-1 text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                        {detail.prerequisite}
                      </p>
                    </div>
                  )}
                  {detail.outlineFull && (
                    <div>
                      <h3 className="text-xs font-medium text-[#64748B]">課程大綱與目標</h3>
                      <p className="mt-1 text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                        {detail.outlineFull}
                      </p>
                    </div>
                  )}
                  {detail.teachMethod && (
                    <div>
                      <h3 className="text-xs font-medium text-[#64748B]">授課方式</h3>
                      <p className="mt-1 text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                        {detail.teachMethod}
                      </p>
                    </div>
                  )}
                  {detail.textbook && (
                    <div>
                      <h3 className="text-xs font-medium text-[#64748B]">教科書與參考書</h3>
                      <p className="mt-1 text-xs text-[#1E293B] whitespace-pre-wrap leading-relaxed">
                        {detail.textbook}
                      </p>
                    </div>
                  )}
                  {(detail.meetingTime || detail.meetingPlace || detail.contact) && (
                    <div>
                      <h3 className="text-xs font-medium text-[#64748B]">晤談與聯絡資訊</h3>
                      <p className="mt-1 text-xs text-[#334155] whitespace-pre-wrap leading-relaxed">
                        {[
                          detail.meetingTime && `時間：${detail.meetingTime}`,
                          detail.meetingPlace && `地點：${detail.meetingPlace}`,
                          detail.contact && `聯絡：${detail.contact}`,
                        ]
                          .filter(Boolean)
                          .join('\n')}
                      </p>
                    </div>
                  )}
                  {(detail.aiCompetencies || detail.aiGuidelines) && (
                    <div>
                      <h3 className="text-xs font-medium text-[#64748B]">生成式 AI 使用規範</h3>
                      <p className="mt-1 text-xs text-[#334155] whitespace-pre-wrap leading-relaxed">
                        {[detail.aiCompetencies, detail.aiGuidelines].filter(Boolean).join('\n')}
                      </p>
                    </div>
                  )}
                </section>
              )}

              {detail.weekly.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-[#111827]">每週課程進度</h3>
                  <div className="border border-[#E2E6EC] rounded-md overflow-hidden divide-y divide-[#EEF2F6]">
                    {detail.weekly.map((w, idx) => (
                      <div key={idx} className="px-3 py-2 text-xs flex gap-3">
                        <div className="w-20 shrink-0 text-[#64748B] font-mono tabular-nums">
                          <div>第 {w.week} 週</div>
                          {w.date && <div className="text-[10px]">{w.date}</div>}
                        </div>
                        <div className="text-[#1E293B] whitespace-pre-wrap leading-relaxed flex-1">
                          {w.content || '—'}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
