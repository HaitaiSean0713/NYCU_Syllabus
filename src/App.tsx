import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSearch,
  Filter,
  Loader2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import {
  CAMPUS_LABELS,
  CAMPUS_OPTIONS,
  GRADING_CATEGORY_LABELS,
  INITIAL_FILTERS,
  ONLINE_MODE_LABELS,
  type CampusCode,
  type CourseRecord,
  type CourseSyllabusDetail,
  type CourseSyllabusSummary,
  type CoursesQueryResponse,
  type FilterState,
  type GradingCategory,
  type MetaResponse,
  type OnlineMode,
} from './shared/types';
import { filterCourses, findTimeConflicts } from './shared/parser';
import { TimeGridSelector } from './components/TimeGridSelector';
import { IncludeExcludeFilter, type FacetOption } from './components/IncludeExcludeFilter';
import { CourseTable } from './components/CourseTable';
import { CourseDetailDrawer } from './components/CourseDetailDrawer';
import { TimetableView } from './components/TimetableView';

type ActiveTab = 'search' | 'timetable';
type SortKey = 'default' | 'exam_asc' | 'credit_desc' | 'credit_asc' | 'verified_first';

const STORAGE_SAVED_KEY = 'nycu_course_filter_saved_v1';
const STORAGE_SLOTS_KEY = 'nycu_course_filter_slots_v1';
const PAGE_SIZE = 40;

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('search');
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [selectedSemester, setSelectedSemester] = useState<string>('1151');

  // Raw courses returned from NYCU server
  const [rawCourses, setRawCourses] = useState<CourseRecord[]>([]);
  const [queryNote, setQueryNote] = useState<string>('');
  const [fetchedAt, setFetchedAt] = useState<string>('');
  const [loadingCourses, setLoadingCourses] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Remote query attribute / keyword inputs
  const [remoteCostype, setRemoteCostype] = useState<string>('');
  const [remoteKeyword, setRemoteKeyword] = useState<string>('');

  // Client-side filter state
  const [filters, setFilters] = useState<FilterState>(() => ({
    ...INITIAL_FILTERS,
    selectedSlots: loadFromStorage<string[]>(STORAGE_SLOTS_KEY, []),
  }));
  const [sortBy, setSortBy] = useState<SortKey>('verified_first');
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);

  // UI layout toggles
  const [showTimeGrid, setShowTimeGrid] = useState<boolean>(true);
  const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);

  // Detail drawer
  const [activeCourseKey, setActiveCourseKey] = useState<string | null>(null);

  // Saved timetable (persisted locally)
  const [savedCourses, setSavedCourses] = useState<CourseRecord[]>(() =>
    loadFromStorage<CourseRecord[]>(STORAGE_SAVED_KEY, [])
  );

  // Batch syllabus loader state
  const [syllabusBatchProgress, setSyllabusBatchProgress] = useState<{
    running: boolean;
    done: number;
    total: number;
  }>({ running: false, done: 0, total: 0 });
  const batchCancelRef = useRef<boolean>(false);
  const autoLoadedQueryRef = useRef<string>('');

  // Persist saved courses and preferred time slots
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify(savedCourses));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedCourses]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SLOTS_KEY, JSON.stringify(filters.selectedSlots));
    } catch {
      // Ignore storage quota errors
    }
  }, [filters.selectedSlots]);

  const savedKeys = useMemo(() => new Set(savedCourses.map((c) => c.key)), [savedCourses]);
  const conflictKeys = useMemo(() => findTimeConflicts(savedCourses), [savedCourses]);

  // Helper to update syllabus summaries on both rawCourses and savedCourses
  const applySyllabusSummaries = useCallback(
    (summaries: Record<string, CourseSyllabusSummary>) => {
      setRawCourses((prev) =>
        prev.map((c) => (summaries[c.key] ? { ...c, syllabus: summaries[c.key] } : c))
      );
      setSavedCourses((prev) =>
        prev.map((c) => (summaries[c.key] ? { ...c, syllabus: summaries[c.key] } : c))
      );
    },
    []
  );

  // Batch load syllabi for a given list of courses (max 30 per HTTP request)
  const loadSyllabiForCourses = useCallback(
    async (targets: CourseRecord[]) => {
      const pending = targets.filter(
        (c) => c.outlineType === 'data' && (c.syllabus.status === 'unloaded' || c.syllabus.status === 'error')
      );
      if (pending.length === 0) return;

      batchCancelRef.current = false;
      setSyllabusBatchProgress({ running: true, done: 0, total: pending.length });

      // Mark first chunk loading smoothly
      const acy = pending[0].acy;
      const sem = pending[0].sem;
      const chunkSize = 24;
      let done = 0;

      try {
        for (let i = 0; i < pending.length; i += chunkSize) {
          if (batchCancelRef.current) break;
          const chunk = pending.slice(i, i + chunkSize);
          const loadingPatch: Record<string, CourseSyllabusSummary> = {};
          for (const c of chunk) {
            loadingPatch[c.key] = { ...c.syllabus, status: 'loading' };
          }
          applySyllabusSummaries(loadingPatch);

          const res = await fetch('/api/syllabi/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              acy,
              sem,
              cosIds: chunk.map((c) => c.cosId),
            }),
          });

          if (!res.ok) {
            const errPatch: Record<string, CourseSyllabusSummary> = {};
            for (const c of chunk) {
              errPatch[c.key] = { ...c.syllabus, status: 'error' };
            }
            applySyllabusSummaries(errPatch);
          } else {
            const data = (await res.json()) as {
              summaries: Record<string, CourseSyllabusSummary>;
            };
            if (data.summaries) {
              applySyllabusSummaries(data.summaries);
            }
          }

          done += chunk.length;
          setSyllabusBatchProgress({ running: true, done, total: pending.length });
        }
      } finally {
        setSyllabusBatchProgress({ running: false, done, total: pending.length });
      }
    },
    [applySyllabusSummaries]
  );

  // Load metadata (semesters, time codes, attributes)
  useEffect(() => {
    const sem = selectedSemester.slice(-1);
    const acy = selectedSemester.slice(0, -1);
    let cancelled = false;
    fetch(`/api/meta?acy=${encodeURIComponent(acy)}&sem=${encodeURIComponent(sem)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: MetaResponse | null) => {
        if (cancelled || !data) return;
        setMeta(data);
      })
      .catch(() => {
        // Non-fatal; fallback options remain available
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSemester]);

  // Query live courses from our Express proxy
  const fetchCourses = useCallback(
    async (opts?: {
      semester?: string;
      slots?: string[];
      campuses?: CampusCode[];
      costype?: string;
      keyword?: string;
    }) => {
      batchCancelRef.current = true;
      const semCode = opts?.semester ?? selectedSemester;
      const sem = semCode.slice(-1);
      const acy = semCode.slice(0, -1);
      const slots = opts?.slots ?? filters.selectedSlots;
      const campuses = (opts?.campuses ?? filters.campuses).filter((c) => c !== 'UNKNOWN');
      const costype = opts?.costype ?? remoteCostype;
      const keyword = (opts?.keyword ?? remoteKeyword).trim();

      const params = new URLSearchParams({ acy, sem });
      if (keyword) {
        params.set('mode', 'keyword');
        params.set('keyword', keyword);
      } else if (costype) {
        params.set('costype', costype);
      } else if (slots.length > 0) {
        params.set('timeSlots', slots.join(','));
      }
      if (campuses.length > 0) {
        params.set('campuses', campuses.join(','));
      }

      setLoadingCourses(true);
      setErrorMsg(null);
      setVisibleLimit(PAGE_SIZE);

      try {
        const res = await fetch(`/api/courses?${params.toString()}`);
        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || '讀取課程失敗');
        }
        const data = (await res.json()) as CoursesQueryResponse;
        setRawCourses(data.courses);
        setQueryNote(data.queryNote);
        setFetchedAt(data.fetchedAt);
        autoLoadedQueryRef.current = '';
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '無法連線至課程伺服器');
        setRawCourses([]);
      } finally {
        setLoadingCourses(false);
      }
    },
    [selectedSemester, filters.selectedSlots, filters.campuses, remoteCostype, remoteKeyword]
  );

  // Initial fetch on mount
  useEffect(() => {
    void fetchCourses({ semester: '1151' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically load syllabi for the first 24 courses once a fresh query returns
  useEffect(() => {
    if (loadingCourses || rawCourses.length === 0) return;
    const signature = `${selectedSemester}:${fetchedAt}`;
    if (autoLoadedQueryRef.current === signature) return;
    autoLoadedQueryRef.current = signature;
    const firstBatch = rawCourses
      .filter((c) => c.outlineType === 'data' && c.syllabus.status === 'unloaded')
      .slice(0, 24);
    if (firstBatch.length > 0) {
      void loadSyllabiForCourses(firstBatch);
    }
  }, [loadingCourses, rawCourses, selectedSemester, fetchedAt, loadSyllabiForCourses]);

  // Facets for departments & professors from current fetched courses
  const departmentOptions = useMemo<FacetOption[]>(() => {
    const map = new Map<string, number>();
    for (const c of rawCourses) {
      map.set(c.depCname, (map.get(c.depCname) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'zh-Hant'));
  }, [rawCourses]);

  const teacherOptions = useMemo<FacetOption[]>(() => {
    const map = new Map<string, number>();
    for (const c of rawCourses) {
      for (const t of c.teachers) {
        map.set(t, (map.get(t) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, 'zh-Hant'));
  }, [rawCourses]);

  const courseTypeOptions = useMemo<FacetOption[]>(() => {
    const map = new Map<string, number>();
    for (const c of rawCourses) {
      map.set(c.cosType, (map.get(c.cosType) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count);
  }, [rawCourses]);

  // Filtered and sorted courses
  const filteredCourses = useMemo(() => {
    const base = filterCourses(rawCourses, filters);
    const copy = [...base];
    switch (sortBy) {
      case 'exam_asc':
        copy.sort((a, b) => {
          const ae =
            a.syllabus.status === 'loaded' && a.syllabus.parsedGrading?.hasNumericBreakdown
              ? a.syllabus.parsedGrading.examTotal
              : 999;
          const be =
            b.syllabus.status === 'loaded' && b.syllabus.parsedGrading?.hasNumericBreakdown
              ? b.syllabus.parsedGrading.examTotal
              : 999;
          return ae - be;
        });
        break;
      case 'credit_desc':
        copy.sort((a, b) => b.credit - a.credit);
        break;
      case 'credit_asc':
        copy.sort((a, b) => a.credit - b.credit);
        break;
      case 'verified_first':
        copy.sort((a, b) => {
          const rank = (c: CourseRecord) => {
            if (c.syllabus.status === 'loaded') return 0;
            if (c.syllabus.status === 'loaded_no_grading') return 1;
            if (c.syllabus.status === 'unloaded' || c.syllabus.status === 'loading') return 2;
            if (c.syllabus.status === 'file_only') return 3;
            return 4; // missing
          };
          return rank(a) - rank(b);
        });
        break;
      default:
        break;
    }
    return copy;
  }, [rawCourses, filters, sortBy]);

  const visibleCourses = useMemo(
    () => filteredCourses.slice(0, visibleLimit),
    [filteredCourses, visibleLimit]
  );

  // Syllabus coverage stats across filtered results
  const stats = useMemo(() => {
    let loaded = 0;
    let missing = 0;
    let fileOnly = 0;
    let unloaded = 0;
    for (const c of filteredCourses) {
      if (c.syllabus.status === 'loaded') loaded++;
      else if (c.syllabus.status === 'missing' || c.syllabus.status === 'loaded_no_grading') missing++;
      else if (c.syllabus.status === 'file_only') fileOnly++;
      else unloaded++;
    }
    return { loaded, missing, fileOnly, unloaded };
  }, [filteredCourses]);

  const activeCourse = useMemo(() => {
    if (!activeCourseKey) return null;
    return (
      rawCourses.find((c) => c.key === activeCourseKey) ||
      savedCourses.find((c) => c.key === activeCourseKey) ||
      null
    );
  }, [activeCourseKey, rawCourses, savedCourses]);

  const handleToggleSave = useCallback((course: CourseRecord) => {
    setSavedCourses((prev) => {
      if (prev.some((c) => c.key === course.key)) {
        return prev.filter((c) => c.key !== course.key);
      }
      return [...prev, course];
    });
  }, []);

  // Quick one-click exclude department (switches to exclude mode smoothly)
  const handleQuickExcludeDepartment = useCallback((depName: string) => {
    setFilters((prev) => {
      if (prev.departmentMode === 'exclude') {
        const next = new Set(prev.departments);
        next.add(depName);
        return { ...prev, departments: Array.from(next) };
      }
      // If previously in include mode, switch to exclude mode with this dept
      return {
        ...prev,
        departmentMode: 'exclude',
        departments: [depName],
      };
    });
  }, []);

  // Quick one-click exclude teacher
  const handleQuickExcludeTeacher = useCallback((teacherName: string) => {
    setFilters((prev) => {
      if (prev.teacherMode === 'exclude') {
        const next = new Set(prev.teachers);
        next.add(teacherName);
        return { ...prev, teachers: Array.from(next) };
      }
      return {
        ...prev,
        teacherMode: 'exclude',
        teachers: [teacherName],
      };
    });
  }, []);

  const handleDetailLoaded = useCallback(
    (courseKey: string, detail: CourseSyllabusDetail) => {
      applySyllabusSummaries({
        [courseKey]: {
          status: detail.status,
          rawExamScore: detail.rawExamScore,
          parsedGrading: detail.parsedGrading,
          outlineSnippet: detail.outlineSnippet,
          teachMethod: detail.teachMethod,
          prerequisite: detail.prerequisite,
          aiCompetencies: detail.aiCompetencies,
        },
      });
    },
    [applySyllabusSummaries]
  );

  const toggleCampus = (code: CampusCode) => {
    setFilters((prev) => {
      const next = new Set(prev.campuses);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return { ...prev, campuses: Array.from(next) };
    });
  };

  const toggleOnlineMode = (mode: OnlineMode) => {
    setFilters((prev) => {
      const next = new Set(prev.onlineModes);
      if (next.has(mode)) next.delete(mode);
      else next.add(mode);
      return { ...prev, onlineModes: Array.from(next) };
    });
  };

  const toggleRequiredCategory = (cat: GradingCategory) => {
    setFilters((prev) => {
      const next = new Set(prev.requiredCategories);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return { ...prev, requiredCategories: Array.from(next) };
    });
  };

  const toggleCourseType = (type: string) => {
    setFilters((prev) => {
      const next = new Set(prev.courseTypes);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return { ...prev, courseTypes: Array.from(next) };
    });
  };

  const handleResetFilters = () => {
    setFilters(INITIAL_FILTERS);
    setRemoteCostype('');
    setRemoteKeyword('');
  };

  const hasActiveExclusions =
    (filters.departmentMode === 'exclude' && filters.departments.length > 0) ||
    (filters.teacherMode === 'exclude' && filters.teachers.length > 0);

  const semesterOptions = meta?.semesters || [
    { code: '1151', acy: '115', sem: '1', label: '115 學年度 第 1 學期' },
    { code: '1142', acy: '114', sem: '2', label: '114 學年度 第 2 學期' },
    { code: '1141', acy: '114', sem: '1', label: '114 學年度 第 1 學期' },
  ];

  const unloadedInFiltered = filteredCourses.filter(
    (c) => c.outlineType === 'data' && c.syllabus.status === 'unloaded'
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F8FA] text-[#111827]">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-[#E2E6EC]">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-8">
          {/* Zone 1: Single wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('search')}
            className="text-base sm:text-lg font-bold tracking-tight text-[#0B3D6B] whitespace-nowrap shrink-0"
          >
            NYCU 課程篩選器
          </button>

          {/* Zone 2: Clean single-line text nav */}
          <nav className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm font-medium" aria-label="主要導覽">
            <button
              type="button"
              onClick={() => setActiveTab('search')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'search'
                  ? 'border-[#0B3D6B] text-[#0B3D6B]'
                  : 'border-transparent text-[#475569] hover:text-[#111827]'
              }`}
            >
              課程搜尋
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('timetable')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === 'timetable'
                  ? 'border-[#0B3D6B] text-[#0B3D6B]'
                  : 'border-transparent text-[#475569] hover:text-[#111827]'
              }`}
            >
              預排課表 ({savedCourses.length})
            </button>
            <a
              href="https://timetable.nycu.edu.tw/"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden md:inline-flex items-center gap-1 py-1 border-b-2 border-transparent text-[#475569] hover:text-[#111827] whitespace-nowrap shrink-0"
            >
              <span>官方時間表</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </nav>

          {/* Zone 3: 1 primary action */}
          <button
            type="button"
            aria-label="查詢課程"
            onClick={() => {
              setActiveTab('search');
              void fetchCourses();
            }}
            disabled={loadingCourses}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-4 py-1.5 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {loadingCourses ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">查詢課程</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
        {activeTab === 'timetable' ? (
          <TimetableView
            savedCourses={savedCourses}
            onRemove={(key) => setSavedCourses((prev) => prev.filter((c) => c.key !== key))}
            onClearAll={() => setSavedCourses([])}
            onSelectCourse={(c) => setActiveCourseKey(c.key)}
            onBackToSearch={() => setActiveTab('search')}
          />
        ) : (
          <div className="space-y-5">
            {/* Compact Workspace Query Intro */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-[#111827] tracking-tight">
                  依時間與評量方式篩選陽明交大課程
                </h1>
                <p className="mt-1 text-sm text-[#475569]">
                  即時免費讀取 timetable.nycu.edu.tw 官方資料；無課程大綱但時間符合的課程會保留並另外標註。
                </p>
              </div>

              {/* Mobile filter drawer toggle */}
              <button
                type="button"
                onClick={() => setShowMobileFilters((v) => !v)}
                className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#D8DEE6] bg-white text-xs font-medium text-[#111827]"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{showMobileFilters ? '隱藏篩選面板' : '顯示篩選面板'}</span>
              </button>
            </div>

            {/* Two-Column Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-6 items-start">
              {/* Left Filter Rail */}
              <aside
                aria-label="課程篩選條件"
                className={`${
                  showMobileFilters ? 'block' : 'hidden'
                } lg:block bg-white border border-[#E2E6EC] rounded-md p-4 space-y-5`}
              >
                {/* Header & Reset */}
                <div className="flex items-center justify-between pb-3 border-b border-[#EEF2F6]">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#111827]">
                    <Filter className="w-4 h-4 text-[#0B3D6B]" />
                    <span>篩選條件</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1 text-xs text-[#64748B] hover:text-[#111827]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>重設</span>
                  </button>
                </div>

                {/* 1. Semester & Remote NYCU Query */}
                <section className="space-y-3 pb-4 border-b border-[#EEF2F6]">
                  <div>
                    <label
                      htmlFor="semester-select"
                      className="block text-xs font-medium text-[#475569] mb-1"
                    >
                      學年度 / 學期
                    </label>
                    <select
                      id="semester-select"
                      value={selectedSemester}
                      onChange={(e) => {
                        const next = e.target.value;
                        setSelectedSemester(next);
                        void fetchCourses({ semester: next });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D8DEE6] rounded-md text-[#111827] focus:outline-none focus:border-[#0B3D6B]"
                    >
                      {semesterOptions.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="remote-attr-select"
                      className="block text-xs font-medium text-[#475569] mb-1"
                    >
                      官方課程屬性查詢
                    </label>
                    <select
                      id="remote-attr-select"
                      value={remoteCostype}
                      onChange={(e) => {
                        const next = e.target.value;
                        setRemoteCostype(next);
                        void fetchCourses({ costype: next, keyword: '' });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D8DEE6] rounded-md text-[#111827] focus:outline-none focus:border-[#0B3D6B]"
                    >
                      <option value="">不限（依勾選時段查詢）</option>
                      <option value="4">遠距課程 (Distance Learning)</option>
                      <option value="28">OCW 開放式課程</option>
                      <option value="17">通識核心課程</option>
                      <option value="15">通識校基本素養</option>
                      <option value="57">跨校區課程</option>
                      <option value="7">服務學習</option>
                      {meta?.attributes
                        .filter((a) => !['4', '28', '17', '15', '57', '7'].includes(a.type))
                        .slice(0, 45)
                        .map((a) => (
                          <option key={a.type} value={a.type}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void fetchCourses({ keyword: remoteKeyword });
                    }}
                    className="space-y-1.5"
                  >
                    <label
                      htmlFor="remote-keyword-input"
                      className="block text-xs font-medium text-[#475569]"
                    >
                      課名關鍵字向官方查詢
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        id="remote-keyword-input"
                        type="text"
                        value={remoteKeyword}
                        onChange={(e) => setRemoteKeyword(e.target.value)}
                        placeholder="例：機器學習、微積分、日文"
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-[#D8DEE6] rounded-md placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0B3D6B]"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-md bg-[#F1F5F9] border border-[#D8DEE6] text-xs font-medium text-[#111827] hover:bg-[#E2E8F0] whitespace-nowrap shrink-0"
                      >
                        查
                      </button>
                    </div>
                  </form>
                </section>

                {/* 2. Evaluation / Grading Criteria */}
                <section className="space-y-3 pb-4 border-b border-[#EEF2F6]">
                  <h2 className="text-sm font-semibold text-[#111827]">期望的評量方式</h2>

                  <label className="flex items-center gap-2 text-xs text-[#1E293B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={filters.noExamOnly}
                      onChange={(e) =>
                        setFilters((prev) => ({ ...prev, noExamOnly: e.target.checked }))
                      }
                      className="rounded border-[#CBD5E1] accent-[#0B3D6B]"
                    />
                    <span>無考試（不含期中／期末考與小考）</span>
                  </label>

                  <div>
                    <div className="flex items-center justify-between text-xs text-[#475569] mb-1">
                      <label htmlFor="max-exam-slider">考試最高佔比</label>
                      <span className="font-mono tabular-nums text-[#111827]">
                        {filters.maxExamPercent === null ? '不限' : `≤ ${filters.maxExamPercent}%`}
                      </span>
                    </div>
                    <input
                      id="max-exam-slider"
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={filters.maxExamPercent ?? 100}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setFilters((prev) => ({
                          ...prev,
                          maxExamPercent: val >= 100 ? null : val,
                        }));
                      }}
                      className="w-full accent-[#0B3D6B]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs text-[#475569]">必須包含以下評量項目</div>
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      {(['homework', 'report', 'attendance', 'quiz'] as GradingCategory[]).map(
                        (cat) => {
                          const checked = filters.requiredCategories.includes(cat);
                          return (
                            <label
                              key={cat}
                              className={`flex items-center gap-1.5 px-2 py-1.5 rounded border cursor-pointer transition-colors ${
                                checked
                                  ? 'border-[#0B3D6B] bg-[#EFF4F9] text-[#0B3D6B]'
                                  : 'border-[#E2E6EC] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleRequiredCategory(cat)}
                                className="accent-[#0B3D6B]"
                              />
                              <span className="truncate">{GRADING_CATEGORY_LABELS[cat]}</span>
                            </label>
                          );
                        }
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1 text-xs text-[#475569]">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={filters.includeMissingSyllabus}
                        onChange={(e) =>
                          setFilters((prev) => ({
                            ...prev,
                            includeMissingSyllabus: e.target.checked,
                          }))
                        }
                        className="mt-0.5 accent-[#B45309]"
                      />
                      <span>保留無課程大綱／未填評量佔比的課程（另外標註）</span>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={filters.includeFileOnlySyllabus}
                        onChange={(e) =>
                          setFilters((prev) => ({
                            ...prev,
                            includeFileOnlySyllabus: e.target.checked,
                          }))
                        }
                        className="mt-0.5 accent-[#475569]"
                      />
                      <span>保留檔案型大綱 (PDF/附件)</span>
                    </label>
                  </div>
                </section>

                {/* 3. Department Include / Exclude (反向選取) */}
                <section className="pb-4 border-b border-[#EEF2F6]">
                  <IncludeExcludeFilter
                    title="開課單位"
                    placeholder="搜尋系所或學院…"
                    mode={filters.departmentMode}
                    onModeChange={(mode) =>
                      setFilters((prev) => ({ ...prev, departmentMode: mode }))
                    }
                    selected={filters.departments}
                    onChange={(next) =>
                      setFilters((prev) => ({ ...prev, departments: next }))
                    }
                    options={departmentOptions}
                  />
                </section>

                {/* 4. Teacher Include / Exclude (反向選取) */}
                <section className="pb-4 border-b border-[#EEF2F6]">
                  <IncludeExcludeFilter
                    title="授課教師"
                    placeholder="搜尋教授姓名…"
                    mode={filters.teacherMode}
                    onModeChange={(mode) =>
                      setFilters((prev) => ({ ...prev, teacherMode: mode }))
                    }
                    selected={filters.teachers}
                    onChange={(next) =>
                      setFilters((prev) => ({ ...prev, teachers: next }))
                    }
                    options={teacherOptions}
                  />
                </section>

                {/* 5. Campus & Online Mode */}
                <section className="space-y-3 pb-4 border-b border-[#EEF2F6]">
                  <h2 className="text-sm font-semibold text-[#111827]">上課地點與校區</h2>
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    {CAMPUS_OPTIONS.map((camp) => {
                      const active = filters.campuses.includes(camp.code);
                      return (
                        <button
                          key={camp.code}
                          type="button"
                          onClick={() => toggleCampus(camp.code)}
                          aria-pressed={active}
                          className={`px-2 py-1.5 rounded border text-left transition-colors truncate ${
                            active
                              ? 'border-[#0B3D6B] bg-[#EFF4F9] text-[#0B3D6B] font-medium'
                              : 'border-[#E2E6EC] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          {camp.shortLabel}
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-1 space-y-1.5">
                    <div className="text-xs font-medium text-[#475569]">是否為線上課</div>
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      {(['in_person', 'sync_online', 'async_online', 'hybrid'] as OnlineMode[]).map(
                        (mode) => {
                          const active = filters.onlineModes.includes(mode);
                          return (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => toggleOnlineMode(mode)}
                              aria-pressed={active}
                              className={`px-2 py-1.5 rounded border text-left transition-colors truncate ${
                                active
                                  ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] font-medium'
                                  : 'border-[#E2E6EC] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                              }`}
                            >
                              {ONLINE_MODE_LABELS[mode]}
                            </button>
                          );
                        }
                      )}
                    </div>
                  </div>
                </section>

                {/* 6. Course type & Credits */}
                <section className="space-y-3">
                  <h2 className="text-sm font-semibold text-[#111827]">選別與學分</h2>
                  {courseTypeOptions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {courseTypeOptions.slice(0, 8).map((opt) => {
                        const active = filters.courseTypes.includes(opt.value);
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => toggleCourseType(opt.value)}
                            aria-pressed={active}
                            className={`px-2.5 py-1 rounded border transition-colors ${
                              active
                                ? 'border-[#0B3D6B] bg-[#0B3D6B] text-white'
                                : 'border-[#E2E6EC] bg-white text-[#334155] hover:border-[#0B3D6B]'
                            }`}
                          >
                            {opt.value} ({opt.count})
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label htmlFor="min-credit" className="block text-[#475569] mb-1">
                        最低學分
                      </label>
                      <input
                        id="min-credit"
                        type="number"
                        min={0}
                        max={12}
                        step={0.5}
                        value={filters.minCredit ?? ''}
                        onChange={(e) =>
                          setFilters((prev) => ({
                            ...prev,
                            minCredit: e.target.value === '' ? null : Number(e.target.value),
                          }))
                        }
                        placeholder="0"
                        className="w-full px-2.5 py-1.5 border border-[#D8DEE6] rounded-md font-mono tabular-nums focus:outline-none focus:border-[#0B3D6B]"
                      />
                    </div>
                    <div>
                      <label htmlFor="max-credit" className="block text-[#475569] mb-1">
                        最高學分
                      </label>
                      <input
                        id="max-credit"
                        type="number"
                        min={0}
                        max={12}
                        step={0.5}
                        value={filters.maxCredit ?? ''}
                        onChange={(e) =>
                          setFilters((prev) => ({
                            ...prev,
                            maxCredit: e.target.value === '' ? null : Number(e.target.value),
                          }))
                        }
                        placeholder="不限"
                        className="w-full px-2.5 py-1.5 border border-[#D8DEE6] rounded-md font-mono tabular-nums focus:outline-none focus:border-[#0B3D6B]"
                      />
                    </div>
                  </div>
                </section>
              </aside>

              {/* Right Main Workspace */}
              <div className="min-w-0 space-y-4">
                {/* Interactive Time Grid Panel */}
                <section className="bg-white border border-[#E2E6EC] rounded-md overflow-hidden">
                  <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#EEF2F6]">
                    <button
                      type="button"
                      onClick={() => setShowTimeGrid((v) => !v)}
                      aria-expanded={showTimeGrid}
                      className="inline-flex items-center gap-2 text-sm font-semibold text-[#111827] hover:text-[#0B3D6B]"
                    >
                      <span>勾選可以上課的時段</span>
                      <span className="text-xs font-normal text-[#64748B] tabular-nums">
                        {filters.selectedSlots.length > 0
                          ? `已選 ${filters.selectedSlots.length} 節`
                          : '目前不限時段'}
                      </span>
                      {showTimeGrid ? (
                        <ChevronUp className="w-4 h-4 text-[#64748B]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#64748B]" />
                      )}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRemoteCostype('');
                          setRemoteKeyword('');
                          void fetchCourses({
                            costype: '',
                            keyword: '',
                            slots: filters.selectedSlots,
                          });
                        }}
                        disabled={loadingCourses}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52] disabled:opacity-60 whitespace-nowrap shrink-0"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>
                          {filters.selectedSlots.length > 0
                            ? '依勾選時段查詢官方課表'
                            : '重新載入代表課程'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {showTimeGrid && (
                    <div className="p-4 bg-[#FCFDFE]">
                      <TimeGridSelector
                        selectedSlots={filters.selectedSlots}
                        onChange={(slots) =>
                          setFilters((prev) => ({ ...prev, selectedSlots: slots }))
                        }
                        scheduleMode={filters.scheduleMode}
                        onScheduleModeChange={(mode) =>
                          setFilters((prev) => ({ ...prev, scheduleMode: mode }))
                        }
                        includeUnscheduled={filters.includeUnscheduled}
                        onIncludeUnscheduledChange={(val) =>
                          setFilters((prev) => ({ ...prev, includeUnscheduled: val }))
                        }
                        timeCodes={meta?.timeCodes || []}
                      />
                    </div>
                  )}
                </section>

                {/* Results Toolbar & Inline Local Search */}
                <section className="bg-white border border-[#E2E6EC] rounded-md px-4 py-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span className="text-base font-bold text-[#111827] tabular-nums">
                        符合 {filteredCourses.length} 門課程
                      </span>
                      <span className="text-xs text-[#64748B] tabular-nums">
                        （已抓回 {rawCourses.length} 門 · 已解析大綱 {stats.loaded} ·{' '}
                        <span className="text-[#B45309]">無大綱/未填 {stats.missing}</span>
                        {stats.fileOnly > 0 && ` · 檔案型 ${stats.fileOnly}`}
                        {stats.unloaded > 0 && ` · 待讀取 ${stats.unloaded}`}）
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {syllabusBatchProgress.running ? (
                        <button
                          type="button"
                          onClick={() => {
                            batchCancelRef.current = true;
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#D8DEE6] bg-[#F8FAFC] text-xs font-medium text-[#111827] tabular-nums"
                        >
                          <Square className="w-3 h-3 fill-current text-[#B91C1C]" />
                          <span>
                            停止讀取 ({syllabusBatchProgress.done}/{syllabusBatchProgress.total})
                          </span>
                        </button>
                      ) : (
                        unloadedInFiltered.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void loadSyllabiForCourses(unloadedInFiltered.slice(0, 200))}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#0B3D6B] bg-white text-xs font-medium text-[#0B3D6B] hover:bg-[#EFF4F9] whitespace-nowrap shrink-0 tabular-nums"
                          >
                            <FileSearch className="w-3.5 h-3.5" />
                            <span>
                              批次載入剩餘大綱 ({Math.min(unloadedInFiltered.length, 200)})
                            </span>
                          </button>
                        )
                      )}

                      <select
                        aria-label="排序方式"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value as SortKey)}
                        className="px-2.5 py-1.5 text-xs bg-white border border-[#D8DEE6] rounded-md text-[#111827] focus:outline-none focus:border-[#0B3D6B]"
                      >
                        <option value="verified_first">排序：已解析大綱優先</option>
                        <option value="exam_asc">排序：考試佔比由低到高</option>
                        <option value="credit_desc">排序：學分由高到低</option>
                        <option value="credit_asc">排序：學分由低到高</option>
                        <option value="default">排序：依系所與課名</option>
                      </select>
                    </div>
                  </div>

                  {/* Quick client-side search inside loaded courses */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={filters.keyword}
                        onChange={(e) =>
                          setFilters((prev) => ({ ...prev, keyword: e.target.value }))
                        }
                        placeholder="在結果中即時篩選課名、課號、教師、屬性、備註或評量說明…"
                        aria-label="在結果中即時篩選"
                        className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#F8FAFC] border border-[#E2E6EC] rounded-md text-[#111827] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#0B3D6B]"
                      />
                      {filters.keyword && (
                        <button
                          type="button"
                          onClick={() => setFilters((prev) => ({ ...prev, keyword: '' }))}
                          aria-label="清除即時篩選文字"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {queryNote && (
                      <span className="text-[11px] text-[#64748B] truncate max-w-full">
                        {queryNote}
                      </span>
                    )}
                  </div>

                  {/* Active filter/exclusion summary line */}
                  {(hasActiveExclusions ||
                    filters.campuses.length > 0 ||
                    filters.onlineModes.length > 0 ||
                    filters.noExamOnly ||
                    filters.maxExamPercent !== null ||
                    (filters.departmentMode === 'include' && filters.departments.length > 0) ||
                    (filters.teacherMode === 'include' && filters.teachers.length > 0)) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-[#F1F5F9] text-xs">
                      <span className="text-[#64748B]">目前條件：</span>
                      {filters.noExamOnly && (
                        <button
                          type="button"
                          onClick={() => setFilters((p) => ({ ...p, noExamOnly: false }))}
                          className="inline-flex items-center gap-1 text-[#0F766E] hover:underline"
                        >
                          <span>無考試</span>
                          <X className="w-3 h-3" />
                        </button>
                      )}
                      {filters.maxExamPercent !== null && (
                        <button
                          type="button"
                          onClick={() => setFilters((p) => ({ ...p, maxExamPercent: null }))}
                          className="inline-flex items-center gap-1 text-[#0B3D6B] hover:underline tabular-nums"
                        >
                          <span>考試 ≤ {filters.maxExamPercent}%</span>
                          <X className="w-3 h-3" />
                        </button>
                      )}
                      {filters.campuses.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => toggleCampus(c)}
                          className="inline-flex items-center gap-1 text-[#0B3D6B] hover:underline"
                        >
                          <span>校區:{CAMPUS_LABELS[c]}</span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                      {filters.onlineModes.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => toggleOnlineMode(m)}
                          className="inline-flex items-center gap-1 text-[#0F766E] hover:underline"
                        >
                          <span>{ONLINE_MODE_LABELS[m]}</span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                      {filters.departments.map((d) => (
                        <button
                          key={`dep-${d}`}
                          type="button"
                          onClick={() =>
                            setFilters((p) => ({
                              ...p,
                              departments: p.departments.filter((x) => x !== d),
                            }))
                          }
                          className={`inline-flex items-center gap-1 hover:underline ${
                            filters.departmentMode === 'exclude'
                              ? 'text-[#B91C1C] font-medium'
                              : 'text-[#0B3D6B]'
                          }`}
                        >
                          <span>
                            {filters.departmentMode === 'exclude' ? '排除單位:' : '單位:'}
                            {d}
                          </span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                      {filters.teachers.map((t) => (
                        <button
                          key={`tea-${t}`}
                          type="button"
                          onClick={() =>
                            setFilters((p) => ({
                              ...p,
                              teachers: p.teachers.filter((x) => x !== t),
                            }))
                          }
                          className={`inline-flex items-center gap-1 hover:underline ${
                            filters.teacherMode === 'exclude'
                              ? 'text-[#B91C1C] font-medium'
                              : 'text-[#0B3D6B]'
                          }`}
                        >
                          <span>
                            {filters.teacherMode === 'exclude' ? '排除教師:' : '教師:'}
                            {t}
                          </span>
                          <X className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                {/* Error Alert */}
                {errorMsg && (
                  <div className="border border-[#FCA5A5] bg-[#FEF2F2] rounded-md px-4 py-3 flex items-center justify-between gap-3 text-sm text-[#991B1B]">
                    <span>{errorMsg}</span>
                    <button
                      type="button"
                      onClick={() => void fetchCourses()}
                      className="px-3 py-1 rounded border border-[#FCA5A5] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] whitespace-nowrap shrink-0"
                    >
                      重試
                    </button>
                  </div>
                )}

                {/* Course Table */}
                <CourseTable
                  courses={visibleCourses}
                  loading={loadingCourses}
                  savedKeys={savedKeys}
                  conflictKeys={conflictKeys}
                  onToggleSave={handleToggleSave}
                  onSelectCourse={(c) => setActiveCourseKey(c.key)}
                  onExcludeDepartment={handleQuickExcludeDepartment}
                  onExcludeTeacher={handleQuickExcludeTeacher}
                  onLoadSingleSyllabus={(c) => void loadSyllabiForCourses([c])}
                />

                {/* Pagination */}
                {!loadingCourses && filteredCourses.length > visibleLimit && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                      className="px-5 py-2 rounded-md border border-[#D8DEE6] bg-white text-xs font-medium text-[#111827] hover:border-[#0B3D6B] hover:text-[#0B3D6B] tabular-nums"
                    >
                      顯示更多課程（尚有 {filteredCourses.length - visibleLimit} 門）
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2E6EC] bg-white mt-10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <span>
            資料來源：
            <a
              href="https://timetable.nycu.edu.tw/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#0B3D6B] hover:underline"
            >
              國立陽明交通大學 課程時間表
            </a>
            （全程免費，不需帳號或付費 API）
          </span>
          <span>實際加退選與課綱內容請以學校官方公告為準</span>
        </div>
      </footer>

      {/* Syllabus Detail Slide-Over Drawer */}
      <CourseDetailDrawer
        course={activeCourse}
        onClose={() => setActiveCourseKey(null)}
        isSaved={activeCourse ? savedKeys.has(activeCourse.key) : false}
        onToggleSave={handleToggleSave}
        onExcludeDepartment={handleQuickExcludeDepartment}
        onExcludeTeacher={handleQuickExcludeTeacher}
        onDetailLoaded={handleDetailLoaded}
      />
    </div>
  );
}
