import {
  Ban,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  FileText,
  Wifi,
} from 'lucide-react';
import {
  CAMPUS_LABELS,
  ONLINE_MODE_LABELS,
  type CourseRecord,
} from '../shared/types';
import { GradingBar } from './GradingBar';
import { parseCourseRestrictions } from '../shared/parser';

interface CourseTableProps {
  courses: CourseRecord[];
  loading: boolean;
  savedKeys: Set<string>;
  conflictKeys: Set<string>;
  onToggleSave: (course: CourseRecord) => void;
  onSelectCourse: (course: CourseRecord) => void;
  onExcludeDepartment: (depName: string) => void;
  onExcludeTeacher: (teacherName: string) => void;
  onLoadSingleSyllabus: (course: CourseRecord) => void;
}

export function CourseTable({
  courses,
  loading,
  savedKeys,
  conflictKeys,
  onToggleSave,
  onSelectCourse,
  onExcludeDepartment,
  onExcludeTeacher,
  onLoadSingleSyllabus,
}: CourseTableProps) {
  if (loading) {
    return (
      <div className="border border-[#E2E6EC] rounded-md bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E6EC] bg-[#F8FAFC] text-xs text-[#64748B]">
          正在從陽明交大官方課程時間表讀取課程…
        </div>
        <div className="divide-y divide-[#EEF2F6]">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="px-4 py-4 flex items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                <div className="h-4 w-56 bg-[#E2E8F0] rounded animate-pulse" />
                <div className="h-3 w-80 bg-[#F1F5F9] rounded animate-pulse" />
              </div>
              <div className="h-3 w-32 bg-[#F1F5F9] rounded animate-pulse hidden md:block" />
              <div className="h-3 w-40 bg-[#E2E8F0] rounded animate-pulse hidden lg:block" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (courses.length === 0) {
    return (
      <div className="border border-[#E2E6EC] rounded-md bg-white px-6 py-16 text-center">
        <p className="text-base font-medium text-[#111827]">目前篩選條件下沒有符合的課程</p>
        <p className="mt-1.5 text-sm text-[#64748B]">
          你可以放寬評量方式限制、勾選更多可上課時段、取消部分排除條件，或開啟「包含無課程大綱」選項後再試。
        </p>
      </div>
    );
  }

  return (
    <div className="border border-[#E2E6EC] rounded-md bg-white overflow-x-auto">
      <table className="w-full min-w-[820px] border-collapse text-left">
        <thead>
          <tr className="bg-[#F8FAFC] border-b border-[#E2E6EC] text-xs font-medium text-[#475569]">
            <th className="py-2.5 pl-4 pr-3 w-[31%]">課程與屬性</th>
            <th className="py-2.5 px-3 w-[19%]">開課單位與教師</th>
            <th className="py-2.5 px-3 w-[19%]">時間・校區・授課方式</th>
            <th className="py-2.5 px-3 w-[23%]">評量方式與佔比</th>
            <th className="py-2.5 pl-3 pr-4 w-[8%] text-right">操作</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#EEF2F6] text-sm">
          {courses.map((course) => {
            const isSaved = savedKeys.has(course.key);
            const hasConflict = conflictKeys.has(course.key);
            const isMissing =
              course.syllabus.status === 'missing' ||
              course.syllabus.status === 'loaded_no_grading';
            const campusText =
              course.campuses.length > 0
                ? course.campuses.map((c) => CAMPUS_LABELS[c]).join(' / ')
                : '線上 / 未定校區';

            return (
              <tr
                key={course.key}
                className={`transition-colors hover:bg-[#F8FAFC] ${
                  isMissing ? 'bg-[#FFFBEB]/35' : 'bg-white'
                }`}
              >
                {/* Course name, metadata, attributes */}
                <td className="py-3 pl-4 pr-3 align-top">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectCourse(course)}
                      className="text-left group focus-visible:outline-2 focus-visible:outline-[#0B3D6B] rounded"
                    >
                      <span className="font-semibold text-[#111827] group-hover:text-[#0B3D6B] group-hover:underline leading-snug block">
                        {course.cosName}
                      </span>
                      {course.cosEngName && (
                        <span className="text-xs text-[#64748B] block leading-tight mt-0.5 line-clamp-1">
                          {course.cosEngName}
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Unboxed metadata line */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#475569] tabular-nums">
                    <span className="font-mono text-[#334155]">{course.cosId}</span>
                    {course.cosCode && (
                      <>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <span className="font-mono">{course.cosCode}</span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                    <span>{course.cosType}</span>
                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                    <span>{course.credit} 學分</span>
                    {(course.regNum || course.numLimit) && (
                      <>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <span>
                          {course.regNum || '0'}/{course.numLimit === '9999' ? '不限' : course.numLimit || '-'} 人
                        </span>
                      </>
                    )}
                  </div>

                  {/* Attributes as clean unboxed inline text */}
                  {course.attributes.length > 0 && (
                    <div className="mt-1 text-[11px] text-[#0B3D6B] leading-snug line-clamp-2">
                      {course.attributes.map((a) => a.name).join(' · ')}
                    </div>
                  )}

                  {isMissing && (
                    <div className="mt-1 text-[11px] font-medium text-[#B45309]">
                      ※ 時間符合，此課程{course.syllabus.status === 'missing' ? '目前無課程大綱' : '尚未填寫評量佔比'}
                    </div>
                  )}
                </td>

                {/* Department & teachers with quick exclude */}
                <td className="py-3 px-3 align-top text-xs">
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="font-medium text-[#1E293B] leading-snug">
                      {course.depCname}
                    </span>
                    <button
                      type="button"
                      onClick={() => onExcludeDepartment(course.depCname)}
                      aria-label={`排除開課單位「${course.depCname}」`}
                      title={`反向排除「${course.depCname}」`}
                      className="text-[#94A3B8] hover:text-[#B91C1C] transition-colors shrink-0 p-0.5 rounded focus-visible:outline-2 focus-visible:outline-[#B91C1C]"
                    >
                      <Ban className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="mt-1.5 space-y-1 text-[#475569]">
                    {course.teachers.length === 0 ? (
                      <span className="text-[#94A3B8]">{course.teacherRaw || '未公布教師'}</span>
                    ) : (
                      <>
                        {course.teachers.slice(0, 3).map((teacher) => (
                          <div key={teacher} className="flex items-center justify-between gap-1.5">
                            <span className="truncate">{teacher}</span>
                            <button
                              type="button"
                              onClick={() => onExcludeTeacher(teacher)}
                              aria-label={`排除授課教師「${teacher}」`}
                              title={`反向排除教授「${teacher}」`}
                              className="text-[#94A3B8] hover:text-[#B91C1C] transition-colors shrink-0 p-0.5 rounded focus-visible:outline-2 focus-visible:outline-[#B91C1C]"
                            >
                              <Ban className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        {course.teachers.length > 3 && (
                          <span className="text-[11px] text-[#64748B] tabular-nums">
                            等共 {course.teachers.length} 位教師
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </td>

                {/* Schedule, Campus, Online status */}
                <td className="py-3 px-3 align-top text-xs tabular-nums">
                  <div className="font-mono text-[#111827] leading-snug break-all">
                    {course.cosTimeRaw || '無固定上課時間'}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[#475569]">
                    <span>{campusText}</span>
                    {course.onlineMode !== 'in_person' && (
                      <>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <span className="inline-flex items-center gap-1 font-medium text-[#0F766E]">
                          <Wifi className="w-3 h-3" aria-hidden="true" />
                          {ONLINE_MODE_LABELS[course.onlineMode]}
                        </span>
                      </>
                    )}
                  </div>
                  {(() => {
                    const restriction = parseCourseRestrictions(course);
                    if (restriction.summaryTags.length === 0) return null;
                    return (
                      <div className="mt-1 text-[11px] font-medium text-[#B45309] leading-snug">
                        {restriction.summaryTags.join(' · ')}
                      </div>
                    );
                  })()}
                  {course.memo && (
                    <p
                      className="mt-1 text-[11px] text-[#64748B] line-clamp-2 leading-snug"
                      title={course.memo}
                    >
                      {course.memo}
                    </p>
                  )}
                </td>

                {/* Grading & syllabus */}
                <td className="py-3 px-3 align-top">
                  <GradingBar syllabus={course.syllabus} />
                  {course.syllabus.status === 'unloaded' && (
                    <button
                      type="button"
                      onClick={() => onLoadSingleSyllabus(course)}
                      className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#0B3D6B] hover:underline"
                    >
                      <FileText className="w-3 h-3" />
                      讀取此課大綱
                    </button>
                  )}
                  {course.syllabus.status === 'file_only' && (
                    <a
                      href={course.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#0B3D6B] hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      開啟官方附件
                    </a>
                  )}
                </td>

                {/* Actions */}
                <td className="py-3 pl-3 pr-4 align-top text-right">
                  <div className="flex flex-col items-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => onToggleSave(course)}
                      aria-label={isSaved ? `從預排課表移除「${course.cosName}」` : `加入預排課表「${course.cosName}」`}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        isSaved
                          ? hasConflict
                            ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
                            : 'bg-[#0B3D6B] border-[#0B3D6B] text-white'
                          : 'bg-white border-[#D8DEE6] text-[#334155] hover:border-[#0B3D6B] hover:text-[#0B3D6B]'
                      }`}
                    >
                      {isSaved ? (
                        <BookmarkCheck className="w-3.5 h-3.5" />
                      ) : (
                        <Bookmark className="w-3.5 h-3.5" />
                      )}
                      <span>{isSaved ? (hasConflict ? '衝堂' : '已排') : '加入'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectCourse(course)}
                      className="text-[11px] text-[#475569] hover:text-[#0B3D6B] hover:underline whitespace-nowrap shrink-0"
                    >
                      大綱詳情
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
