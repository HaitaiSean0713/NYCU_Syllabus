export type DayCode = 'M' | 'T' | 'W' | 'R' | 'F' | 'S' | 'U';

export type PeriodCode =
  | 'y'
  | 'z'
  | '1'
  | '2'
  | '3'
  | '4'
  | 'n'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'a'
  | 'b'
  | 'c'
  | 'd';

export type CampusCode = 'GF' | 'YM' | 'BA' | 'BM' | 'LJ' | 'GR' | 'KS' | 'UNKNOWN';

export type OnlineMode = 'in_person' | 'sync_online' | 'async_online' | 'hybrid';

export type GradingCategory =
  | 'exam'
  | 'quiz'
  | 'homework'
  | 'report'
  | 'attendance'
  | 'other';

export type SyllabusStatus =
  | 'unloaded'
  | 'loading'
  | 'loaded'
  | 'loaded_no_grading'
  | 'file_only'
  | 'missing'
  | 'error';

export type IncludeExcludeMode = 'include' | 'exclude';

export type ScheduleMatchMode = 'subset' | 'overlap';

export interface TimeSlot {
  day: DayCode;
  period: PeriodCode;
  key: string; // e.g., "M3"
}

export interface ScheduleSegment {
  raw: string;
  slots: TimeSlot[];
  room: string;
  campus: CampusCode;
}

export interface CourseAttribute {
  type: string;
  name: string;
  enName: string;
  geCategory: string;
}

export interface GradingItem {
  label: string;
  percent: number;
  category: GradingCategory;
  note?: string;
}

export interface ParsedGrading {
  rawText: string;
  items: GradingItem[];
  totalPercent: number;
  hasNumericBreakdown: boolean;
  categoryTotals: Record<GradingCategory, number>;
  examTotal: number; // exam + quiz
  noExamDetected: boolean;
  isMultiPart?: boolean;
}

export interface CourseSyllabusSummary {
  status: SyllabusStatus;
  rawExamScore: string;
  parsedGrading: ParsedGrading | null;
  outlineSnippet: string;
  teachMethod: string;
  prerequisite: string;
  aiCompetencies: string;
}

export interface CourseWeeklyItem {
  week: string;
  date: string;
  content: string;
}

export interface CourseSyllabusDetail extends CourseSyllabusSummary {
  acy: string;
  sem: string;
  cosId: string;
  cosCode: string;
  cosName: string;
  cosEngName: string;
  depName: string;
  instructors: string;
  teacherHours: string;
  outlineFull: string;
  textbook: string;
  meetingTime: string;
  meetingPlace: string;
  contact: string;
  aiGuidelines: string;
  weekly: CourseWeeklyItem[];
  officialUrl: string;
}

export interface CourseRecord {
  key: string; // `${acy}${sem}_${cosId}`
  importedUnverified?: boolean;
  acy: string;
  sem: string;
  cosId: string;
  cosCode: string;
  cosName: string;
  cosEngName: string;
  depId: string;
  depCname: string;
  depEname: string;
  degree: string;
  depType: string;
  cosType: string; // 必修 / 選修 / 通識 ...
  cosTypeE: string;
  credit: number;
  hours: number;
  numLimit: string;
  regNum: string;
  teachers: string[];
  teacherRaw: string;
  cosTimeRaw: string;
  slots: TimeSlot[];
  slotKeys: string[];
  segments: ScheduleSegment[];
  rooms: string[];
  campuses: CampusCode[];
  onlineMode: OnlineMode;
  onlineReason: string;
  brief: string;
  memo: string;
  attributes: CourseAttribute[];
  attributeTypes: string[];
  outlineType: 'data' | 'file' | 'none';
  officialUrl: string;
  syllabus: CourseSyllabusSummary;
}

export interface FilterState {
  selectedSlots: string[];
  scheduleMode: ScheduleMatchMode;
  includeUnscheduled: boolean;
  campuses: CampusCode[];
  onlineModes: OnlineMode[];
  attributeTypes: string[];
  courseTypes: string[]; // 必修 / 選修 ...
  keyword: string;
  departmentMode: IncludeExcludeMode;
  departments: string[]; // depCname values
  teacherMode: IncludeExcludeMode;
  teachers: string[]; // individual teacher names
  // Grading preferences
  noExamOnly: boolean;
  maxExamPercent: number | null; // 0..100 or null for unlimited
  requiredCategories: GradingCategory[]; // course must have > 0% in each selected
  minNonExamPercent: number | null;
  includeMissingSyllabus: boolean;
  includeUnloadedSyllabus: boolean;
  includeFileOnlySyllabus: boolean;
  // Credit range
  minCredit: number | null;
  maxCredit: number | null;
  // User's already-enrolled / confirmed timetable slots to exclude
  occupiedSlots: string[];
  excludeOccupiedSlots: boolean;
  // User's department & grade eligibility filter
  studentDepartment: string;
  studentGrade: StudentGrade | '';
  excludeRestrictedCourses: boolean;
}

export type StudentGrade = 'u1' | 'u2' | 'u3' | 'u4' | 'master' | 'phd';

export interface CourseRestrictionInfo {
  allowedDepts: string[];
  excludedDepts: string[];
  allowedGrades: StudentGrade[];
  summaryTags: string[];
}

export interface ImportedCourseItem {
  id: string;
  cosId?: string;
  name: string;
  rawTime?: string;
  slots: string[];
  note?: string;
  candidateIds?: string[];
  source: 'image' | 'text' | 'saved' | 'manual';
}

export interface ImportedTimetableResult {
  viewType: 'grid' | 'list' | 'mixed' | 'unknown';
  courses: ImportedCourseItem[];
  unscheduledCourses: Array<{ name: string; reason: string }>;
  allOccupiedSlots: string[];
  warnings: string[];
  summary: string;
}

export interface CourseAttributeOption {
  type: string;
  name: string;
  enName: string;
  group: string;
}

export interface SemesterOption {
  code: string; // e.g. "1151"
  acy: string;
  sem: string;
  label: string;
}

export interface TimeCodeInfo {
  code: PeriodCode;
  time: string;
}

export interface MetaResponse {
  semesters: SemesterOption[];
  defaultSemester: string;
  timeCodes: TimeCodeInfo[];
  campuses: Array<{ code: CampusCode; label: string; shortLabel: string }>;
  attributes: CourseAttributeOption[];
}

export interface CoursesQueryResponse {
  acy: string;
  sem: string;
  courses: CourseRecord[];
  totalFetched: number;
  queryNote: string;
  sourceUrl: string;
  fetchedAt: string;
}

export const DAY_OPTIONS: ReadonlyArray<{ code: DayCode; label: string; short: string }> = [
  { code: 'M', label: '星期一', short: '一' },
  { code: 'T', label: '星期二', short: '二' },
  { code: 'W', label: '星期三', short: '三' },
  { code: 'R', label: '星期四', short: '四' },
  { code: 'F', label: '星期五', short: '五' },
  { code: 'S', label: '星期六', short: '六' },
  { code: 'U', label: '星期日', short: '日' },
];

export const PERIOD_ORDER: readonly PeriodCode[] = [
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

export const DEFAULT_PERIOD_TIMES: Record<PeriodCode, string> = {
  y: '06:00~06:50',
  z: '07:00~07:50',
  '1': '08:00~08:50',
  '2': '09:00~09:50',
  '3': '10:10~11:00',
  '4': '11:10~12:00',
  n: '12:20~13:10',
  '5': '13:20~14:10',
  '6': '14:20~15:10',
  '7': '15:30~16:20',
  '8': '16:30~17:20',
  '9': '17:30~18:20',
  a: '18:30~19:20',
  b: '19:30~20:20',
  c: '20:30~21:20',
  d: '21:30~22:20',
};

export const CAMPUS_OPTIONS: ReadonlyArray<{
  code: CampusCode;
  label: string;
  shortLabel: string;
}> = [
  { code: 'GF', label: '新竹光復校區', shortLabel: '光復 GF' },
  { code: 'YM', label: '台北陽明校區', shortLabel: '陽明 YM' },
  { code: 'BA', label: '新竹博愛校區', shortLabel: '博愛 BA' },
  { code: 'BM', label: '台北北門校區', shortLabel: '北門 BM' },
  { code: 'LJ', label: '新竹六家校區', shortLabel: '六家 LJ' },
  { code: 'GR', label: '台南歸仁校區', shortLabel: '歸仁 GR' },
  { code: 'KS', label: '高雄校區', shortLabel: '高雄 KS' },
  { code: 'UNKNOWN', label: '線上 / 未定校區', shortLabel: '未定/線上' },
];

export const CAMPUS_LABELS: Record<CampusCode, string> = {
  GF: '光復',
  YM: '陽明',
  BA: '博愛',
  BM: '北門',
  LJ: '六家',
  GR: '歸仁',
  KS: '高雄',
  UNKNOWN: '線上/未定',
};

export const ONLINE_MODE_LABELS: Record<OnlineMode, string> = {
  in_person: '實體授課',
  sync_online: '同步遠距',
  async_online: '非同步遠距',
  hybrid: '混成/線上',
};

export const GRADING_CATEGORY_LABELS: Record<GradingCategory, string> = {
  exam: '期中/期末考',
  quiz: '小考/測驗',
  homework: '作業/實作',
  report: '報告/專題',
  attendance: '出席/參與',
  other: '其他',
};

export const INITIAL_FILTERS: FilterState = {
  selectedSlots: [],
  scheduleMode: 'subset',
  includeUnscheduled: true,
  campuses: [],
  onlineModes: [],
  attributeTypes: [],
  courseTypes: [],
  keyword: '',
  departmentMode: 'include',
  departments: [],
  teacherMode: 'include',
  teachers: [],
  noExamOnly: false,
  maxExamPercent: null,
  requiredCategories: [],
  minNonExamPercent: null,
  includeMissingSyllabus: true,
  includeUnloadedSyllabus: true,
  includeFileOnlySyllabus: true,
  minCredit: null,
  maxCredit: null,
  occupiedSlots: [],
  excludeOccupiedSlots: true,
  studentDepartment: '',
  studentGrade: '',
  excludeRestrictedCourses: true,
};

export const STUDENT_GRADE_OPTIONS: ReadonlyArray<{
  value: StudentGrade | '';
  label: string;
}> = [
  { value: '', label: '不指定年級' },
  { value: 'u1', label: '大一' },
  { value: 'u2', label: '大二' },
  { value: 'u3', label: '大三' },
  { value: 'u4', label: '大四（含延畢）' },
  { value: 'master', label: '碩士班' },
  { value: 'phd', label: '博士班' },
];

export const COMMON_NYCU_DEPTS: readonly string[] = [
  '資訊工程學系',
  '電機工程學系',
  '中醫學系',
  '醫學系',
  '牙醫學系',
  '藥學系',
  '生命科學系',
  '生物科技學系',
  '生物醫學工程學系',
  '人文社會學系',
  '光電工程學系',
  '材料科學與工程學系',
  '機械工程學系',
  '土木工程學系',
  '電子物理學系',
  '應用化學系',
  '應用數學系',
  '工業工程與管理學系',
  '管理科學系',
  '運輸與物流管理學系',
  '資訊管理與財務金融學系',
  '外國語文學系',
  '傳播與科技學系',
  '建築學系',
  '百川學士學位學程',
];
