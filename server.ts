import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  CAMPUS_OPTIONS,
  DEFAULT_PERIOD_TIMES,
  PERIOD_ORDER,
} from './src/shared/types.ts';
import type {
  CampusCode,
  CourseAttribute,
  CourseAttributeOption,
  CourseRecord,
  CourseSyllabusDetail,
  CourseSyllabusSummary,
  CourseWeeklyItem,
  CoursesQueryResponse,
  MetaResponse,
  PeriodCode,
  SemesterOption,
  TimeCodeInfo,
} from './src/shared/types.ts';
import {
  cleanAttributeName,
  detectOnlineMode,
  parseCosTime,
  parseGradingScore,
  splitTeachers,
} from './src/shared/parser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const NYCU_ORIGIN = 'https://timetable.nycu.edu.tw';
const PORT = Number(process.env.PORT || 3000);
const FETCH_TIMEOUT_MS = 25000;

// Simple bounded TTL cache
class TtlCache<T> {
  private map = new Map<string, { value: T; expiresAt: number }>();
  private maxSize: number;
  private ttlMs: number;

  constructor(maxSize: number, ttlMs: number) {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
  }

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    // Refresh insertion order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T, customTtlMs?: number): void {
    if (this.map.has(key)) this.map.delete(key);
    while (this.map.size >= this.maxSize) {
      const firstKey = this.map.keys().next().value;
      if (firstKey !== undefined) this.map.delete(firstKey);
      else break;
    }
    this.map.set(key, {
      value,
      expiresAt: Date.now() + (customTtlMs ?? this.ttlMs),
    });
  }
}

const metaCache = new TtlCache<MetaResponse>(12, 6 * 60 * 60 * 1000);
const semesterListCache = new TtlCache<SemesterOption[]>(2, 6 * 60 * 60 * 1000);
const timeCodeCache = new TtlCache<TimeCodeInfo[]>(2, 24 * 60 * 60 * 1000);
const queryCache = new TtlCache<CoursesQueryResponse>(60, 15 * 60 * 1000);
const importCatalogCache = new TtlCache<CourseRecord[]>(6, 30 * 60 * 1000);
const importCatalogPending = new Map<string, Promise<CourseRecord[]>>();
const syllabusSummaryCache = new TtlCache<CourseSyllabusSummary>(4000, 6 * 60 * 60 * 1000);
const syllabusDetailCache = new TtlCache<CourseSyllabusDetail>(500, 6 * 60 * 60 * 1000);

// Validation helpers
const RE_ACY = /^\d{2,3}$/;
const RE_SEM = /^[12X]$/;
const RE_COS_ID = /^[A-Za-z0-9]{1,20}$/;
const RE_SLOT = /^[MTWRFSU][yz1-9nabcd]$/;
const RE_COSTYPE = /^\d{1,4}$/;
const ALLOWED_CAMPUSES = new Set<string>(['GF', 'YM', 'BA', 'BM', 'LJ', 'GR', 'KS']);

function buildOfficialOutlineUrl(
  acy: string,
  sem: string,
  cosId: string,
  outlineType: 'data' | 'file' | 'none'
): string {
  if (outlineType === 'file') {
    return `${NYCU_ORIGIN}/?r=main/crsoutlinefile&Acy=${encodeURIComponent(acy)}&Sem=${encodeURIComponent(sem)}&CrsNo=${encodeURIComponent(cosId)}&lang=zh-tw`;
  }
  return `${NYCU_ORIGIN}/?r=main/crsoutline&Acy=${encodeURIComponent(acy)}&Sem=${encodeURIComponent(sem)}&CrsNo=${encodeURIComponent(cosId)}&lang=zh-tw`;
}

async function fetchNycu(
  endpointPath: string,
  body?: URLSearchParams,
  timeoutMs = FETCH_TIMEOUT_MS
): Promise<string> {
  if (!endpointPath.startsWith('/?r=main/')) {
    throw new Error('Blocked non-allowlisted endpoint');
  }
  const url = `${NYCU_ORIGIN}${endpointPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NYCUCourseFilter/1.0)',
        Referer: `${NYCU_ORIGIN}/`,
        ...(body
          ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
          : {}),
      },
      body: body ? body.toString() : undefined,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`NYCU returned HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function safeJsonParse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function formatSemesterLabel(code: string): SemesterOption | null {
  if (!/^\d{2,3}[12X]$/.test(code)) return null;
  const sem = code.slice(-1);
  const acy = code.slice(0, -1);
  const semLabel = sem === '1' ? '第 1 學期' : sem === '2' ? '第 2 學期' : '暑修';
  return {
    code,
    acy,
    sem,
    label: `${acy} 學年度 ${semLabel}`,
  };
}

async function getSemesters(): Promise<SemesterOption[]> {
  const cached = semesterListCache.get('all');
  if (cached) return cached;

  const text = await fetchNycu('/?r=main/get_acysem');
  const parsed = safeJsonParse<Array<{ T?: string }>>(text);
  const items: SemesterOption[] = [];
  if (Array.isArray(parsed)) {
    for (const row of parsed) {
      if (row && typeof row.T === 'string') {
        const opt = formatSemesterLabel(row.T);
        if (opt) items.push(opt);
      }

    }
  }
  if (items.length === 0) throw new Error('Official semester list unavailable');
  const termOrder: Record<string, number> = { '1': 1, '2': 2, X: 3 };
  items.sort((a, b) => Number(b.acy) - Number(a.acy) || termOrder[b.sem] - termOrder[a.sem]);
  semesterListCache.set('all', items);
  return items;
}

async function getTimeCodes(): Promise<TimeCodeInfo[]> {
  const cached = timeCodeCache.get('all');
  if (cached) return cached;

  try {
    const text = await fetchNycu('/?r=main/get_time_code');
    const parsed = safeJsonParse<{
      time_code?: Record<string, { code: string; time: string }>;
    }>(text);
    const list: TimeCodeInfo[] = PERIOD_ORDER.map((code) => ({
      code,
      time: parsed?.time_code?.[code]?.time?.replace(/\s+/g, '') || DEFAULT_PERIOD_TIMES[code],
    }));
    timeCodeCache.set('all', list);
    return list;
  } catch {
    return PERIOD_ORDER.map((code) => ({
      code,
      time: DEFAULT_PERIOD_TIMES[code],
    }));
  }
}

function classifyAttrGroup(name: string, type: string): string {
  if (/通識|領域課程|基本素養|語言與溝通|公民|社會參與|人文關懷|人權|品德|生命教育|媒體資訊/.test(name)) {
    return '通識與共同領域';
  }
  if (/遠距|OCW|EMI|英語|全英|跨校區|校際合開/.test(name) || ['4', '28', '57', '70'].includes(type)) {
    return '授課方式與跨校';
  }
  if (/程式|實驗|專題|服務學習|臨床|音樂|寫作|書報/.test(name)) {
    return '實作與特殊課程';
  }
  return '其他屬性';
}

async function getMeta(acy: string, sem: string): Promise<MetaResponse> {
  const cacheKey = `${acy}${sem}`;
  const cached = metaCache.get(cacheKey);
  if (cached) return cached;

  const [semesters, timeCodes, attrText] = await Promise.all([
    getSemesters(),
    getTimeCodes(),
    fetchNycu(
      '/?r=main/getCouserTypeCampus',
      new URLSearchParams({ flanguage: 'zh-tw', acysem: cacheKey })
    ).catch(() => '{}'),
  ]);

  const rawAttrs = safeJsonParse<
    Record<
      string,
      {
        param_type?: string;
        param_name?: string[];
        memo1?: string[];
      }
    >
  >(attrText);

  const seenTypes = new Set<string>();
  const attributes: CourseAttributeOption[] = [];

  if (rawAttrs && typeof rawAttrs === 'object') {
    for (const val of Object.values(rawAttrs)) {
      if (!val || !val.param_type) continue;
      if (seenTypes.has(val.param_type)) continue;
      const rawName = Array.isArray(val.param_name) ? val.param_name[0] || val.param_name[1] || '' : '';
      const name = cleanAttributeName(rawName);
      if (!name) continue;
      seenTypes.add(val.param_type);
      attributes.push({
        type: String(val.param_type),
        name,
        enName: Array.isArray(val.memo1) ? val.memo1[0] || '' : '',
        group: classifyAttrGroup(name, String(val.param_type)),
      });
    }
  }

  attributes.sort((a, b) => {
    const order = ['授課方式與跨校', '通識與共同領域', '實作與特殊課程', '其他屬性'];
    const diff = order.indexOf(a.group) - order.indexOf(b.group);
    return diff !== 0 ? diff : Number(a.type) - Number(b.type);
  });

  // Latest regular semester listed by the official source (not hard-coded).
  const preferredDefault = semesters.find(s => s.sem !== 'X')?.code || semesters[0].code;

  const result: MetaResponse = {
    semesters,
    defaultSemester: preferredDefault,
    timeCodes,
    campuses: Array.from(CAMPUS_OPTIONS),
    attributes,
  };
  metaCache.set(cacheKey, result);
  return result;
}

interface RawNycuCourse {
  acy?: string;
  sem?: string;
  cos_id?: string;
  cos_code?: string;
  num_limit?: string;
  reg_num?: string;
  cos_cname?: string;
  cos_ename?: string;
  cos_credit?: string;
  cos_hours?: string;
  teacher?: string;
  cos_time?: string;
  memo?: string;
  brief?: string;
  degree?: string;
  dep_id?: string;
  dep_cname?: string;
  dep_ename?: string;
  cos_type?: string;
  cos_type_e?: string;
  crsoutline_type?: string;
  depType?: string;
}

interface RawNycuDepGroup {
  dep_id?: string;
  dep_cname?: string;
  dep_ename?: string;
  costype?: Record<
    string,
    Record<
      string,
      {
        course_category_cname?: string;
        course_category_ename?: string;
        course_category_type?: string;
        GECIName?: string;
      }
    >
  >;
  [k: string]: unknown;
}

function normalizeNycuCourseList(
  rawData: Record<string, RawNycuDepGroup>,
  fallbackAcy: string,
  fallbackSem: string
): CourseRecord[] {
  const byKey = new Map<string, CourseRecord>();

  for (const depObj of Object.values(rawData)) {
    if (!depObj || typeof depObj !== 'object') continue;
    const costypeMap = depObj.costype || {};

    for (const [bucketKey, bucketVal] of Object.entries(depObj)) {
      if (bucketKey !== '1' && bucketKey !== '2') continue;
      if (!bucketVal || typeof bucketVal !== 'object') continue;

      for (const [courseKey, raw] of Object.entries(bucketVal as Record<string, RawNycuCourse>)) {
        if (!raw || typeof raw !== 'object' || !raw.cos_id) continue;
        const acy = String(raw.acy || fallbackAcy);
        const sem = String(raw.sem || fallbackSem);
        const cosId = String(raw.cos_id).trim();
        const key = `${acy}${sem}_${cosId}`;

        // Parse attributes from depObj.costype[courseKey]
        const rawAttrDict = costypeMap[courseKey] || costypeMap[key];
        const attrSeen = new Set<string>();
        const attributes: CourseAttribute[] = [];
        if (rawAttrDict && typeof rawAttrDict === 'object') {
          for (const a of Object.values(rawAttrDict)) {
            if (!a || !a.course_category_type) continue;
            const cleanedName = cleanAttributeName(a.course_category_cname || '');
            if (!cleanedName && !a.GECIName) continue;
            const dedupeKey = `${a.course_category_type}:${cleanedName}`;
            if (attrSeen.has(dedupeKey)) continue;
            attrSeen.add(dedupeKey);
            attributes.push({
              type: String(a.course_category_type),
              name: cleanedName || a.GECIName || '',
              enName: cleanAttributeName(a.course_category_ename || ''),
              geCategory: (a.GECIName || '').trim(),
            });
          }
        }

        // Deduplicate: merge attributes if same course appears under multiple departments
        const existing = byKey.get(key);
        if (existing) {
          for (const attr of attributes) {
            if (!existing.attributes.some((x) => x.type === attr.type && x.name === attr.name)) {
              existing.attributes.push(attr);
              if (!existing.attributeTypes.includes(attr.type)) {
                existing.attributeTypes.push(attr.type);
              }
            }
          }
          continue;
        }

        const timeParsed = parseCosTime(raw.cos_time || '');
        const teacherRaw = (raw.teacher || '').trim();
        const teachers = splitTeachers(teacherRaw);
        const memo = (raw.memo || '').trim();
        const brief = (raw.brief || '').trim();
        const cosName = (raw.cos_cname || '').trim();
        const cosEngName = (raw.cos_ename || '').trim();

        const { onlineMode, onlineReason } = detectOnlineMode({
          attributes,
          memo,
          brief,
          cosName,
          cosEngName,
          rooms: timeParsed.rooms,
        });

        const outlineTypeRaw = (raw.crsoutline_type || '').trim();
        const outlineType: 'data' | 'file' | 'none' =
          outlineTypeRaw === 'data'
            ? 'data'
            : outlineTypeRaw === 'file'
              ? 'file'
              : 'none';

        const cachedSyllabus = syllabusSummaryCache.get(key);
        let initialSyllabus: CourseSyllabusSummary;
        if (cachedSyllabus) {
          initialSyllabus = cachedSyllabus;
        } else if (outlineType === 'none') {
          initialSyllabus = {
            status: 'missing',
            rawExamScore: '',
            parsedGrading: null,
            outlineSnippet: '',
            teachMethod: '',
            prerequisite: '',
            aiCompetencies: '',
          };
        } else if (outlineType === 'file') {
          initialSyllabus = {
            status: 'file_only',
            rawExamScore: '',
            parsedGrading: null,
            outlineSnippet: '此課程提供檔案型大綱（PDF/附件），請開啟官方連結查看。',
            teachMethod: '',
            prerequisite: '',
            aiCompetencies: '',
          };
        } else {
          initialSyllabus = {
            status: 'unloaded',
            rawExamScore: '',
            parsedGrading: null,
            outlineSnippet: '',
            teachMethod: '',
            prerequisite: '',
            aiCompetencies: '',
          };
        }

        const creditNum = Number.parseFloat(raw.cos_credit || '0');
        const hoursNum = Number.parseFloat(raw.cos_hours || '0');

        byKey.set(key, {
          key,
          acy,
          sem,
          cosId,
          cosCode: (raw.cos_code || '').trim(),
          cosName,
          cosEngName,
          depId: (raw.dep_id || depObj.dep_id || '').trim(),
          depCname: (raw.dep_cname || depObj.dep_cname || '未分類單位').trim(),
          depEname: (raw.dep_ename || depObj.dep_ename || '').trim(),
          degree: String(raw.degree || '').trim(),
          depType: String(raw.depType || '').trim(),
          cosType: (raw.cos_type || '其他').trim(),
          cosTypeE: (raw.cos_type_e || '').trim(),
          credit: Number.isFinite(creditNum) ? creditNum : 0,
          hours: Number.isFinite(hoursNum) ? hoursNum : 0,
          numLimit: String(raw.num_limit || '').trim(),
          regNum: String(raw.reg_num || '').trim(),
          teachers,
          teacherRaw,
          cosTimeRaw: (raw.cos_time || '').trim(),
          slots: timeParsed.slots,
          slotKeys: timeParsed.slotKeys,
          segments: timeParsed.segments,
          rooms: timeParsed.rooms,
          campuses: timeParsed.campuses as CampusCode[],
          onlineMode,
          onlineReason,
          brief,
          memo,
          attributes,
          attributeTypes: Array.from(new Set(attributes.map((a) => a.type))),
          outlineType,
          officialUrl: buildOfficialOutlineUrl(acy, sem, cosId, outlineType),
          syllabus: initialSyllabus,
        });
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const depCmp = a.depCname.localeCompare(b.depCname, 'zh-Hant');
    if (depCmp !== 0) return depCmp;
    return a.cosName.localeCompare(b.cosName, 'zh-Hant');
  });
}

async function fetchNycuCourseList(params: {
  acy: string;
  sem: string;
  option: string;
  crsname?: string;
  teaname?: string;
  crstime?: string;
  costype?: string;
  selcampus?: string;
}): Promise<CourseRecord[]> {
  const form = new URLSearchParams({
    m_acy: params.acy,
    m_sem: params.sem,
    m_acyend: params.acy,
    m_semend: params.sem,
    m_dep_uid: '**',
    m_group: '**',
    m_grade: '**',
    m_class: '**',
    m_option: params.option || '**',
    m_crsname: params.crsname || '**',
    m_teaname: params.teaname || '**',
    m_cos_id: '**',
    m_cos_code: '**',
    m_crstime: params.crstime || '**',
    m_crsoutline: '**',
    m_costype: params.costype || '**',
    m_selcampus: params.selcampus || '**',
  });

  const text = await fetchNycu('/?r=main/get_cos_list', form);
  if (!text || text.trim() === '' || text.trim() === '[]' || text.trim() === '{}') {
    return [];
  }
  const parsed = safeJsonParse<Record<string, RawNycuDepGroup>>(text);
  if (!parsed || typeof parsed !== 'object') {
    return [];
  }
  return normalizeNycuCourseList(parsed, params.acy, params.sem);
}

// The public timetable API rejects the whole-week query. Query one weekday at a time,
// deduplicate overlapping sections and share concurrent requests for the same semester.
async function getImportCatalog(acy:string, sem:string):Promise<CourseRecord[]> {
  const key=acy+sem;
  const cached=importCatalogCache.get(key);
  if(cached) return cached;
  const pending=importCatalogPending.get(key);
  if(pending) return pending;
  const request=(async()=>{
    const result=new Map<string,CourseRecord>();
    let failures=0;
    const days=['M','T','W','R','F','S','U'];
    for (let i=0;i<days.length;i+=3) {
      const batch=await Promise.allSettled(days.slice(i,i+3).map(day=>fetchNycuCourseList({
        acy,sem,option:'crstime',crstime:PERIOD_ORDER.map(p=>day+p).join(','),selcampus:'**'
      })));
      for(const entry of batch) {
        if(entry.status==='fulfilled') for(const c of entry.value) result.set(c.key,c);
        else failures++;
      }
    }
    const courses=[...result.values()];
    if(courses.length) importCatalogCache.set(key,courses,failures?120000:30*60*1000);
    return courses;
  })();
  importCatalogPending.set(key,request);
  try{return await request;} finally{importCatalogPending.delete(key);}
}

interface RawOutlineDescription {
  crs_prerequisite?: string;
  crs_outline?: string;
  crs_textbook?: string;
  crs_exam_score?: string;
  crs_teach_method?: string;
  crs_meeting_time?: string;
  crs_meeting_place?: string;
  crs_contact?: string;
  crs_ai_competencies_text?: string;
  crs_ai_guidelines_text?: string;
}

interface RawOutlineBase {
  acy?: string;
  semester?: string;
  cos_id?: string;
  cos_code?: string;
  cos_name?: string;
  cos_eng_name?: string;
  dep_name?: string;
  Instructors?: string;
  tea_name?: string;
  teacher_hours?: string;
}

interface RawWeeklyRow {
  week_id?: string;
  week_order?: string;
  class_date?: string;
  class_data?: string;
}

async function fetchSyllabusSummary(
  acy: string,
  sem: string,
  cosId: string
): Promise<CourseSyllabusSummary> {
  const key = `${acy}${sem}_${cosId}`;
  const cached = syllabusSummaryCache.get(key);
  if (cached) return cached;

  try {
    const text = await fetchNycu(
      '/?r=main/getCrsOutlineDescription',
      new URLSearchParams({ acy, sem, cos_id: cosId, user: '', _token: '' }),
      12000
    );
    const data = safeJsonParse<RawOutlineDescription>(text);
    if (!data || typeof data !== 'object') {
      const missing: CourseSyllabusSummary = {
        status: 'missing',
        rawExamScore: '',
        parsedGrading: null,
        outlineSnippet: '',
        teachMethod: '',
        prerequisite: '',
        aiCompetencies: '',
      };
      syllabusSummaryCache.set(key, missing, 30 * 60 * 1000);
      return missing;
    }

    const rawExamScore = (data.crs_exam_score || '').trim();
    const outlineFull = (data.crs_outline || '').trim();
    const teachMethod = (data.crs_teach_method || '').trim();
    const prerequisite = (data.crs_prerequisite || '').trim();
    const aiCompetencies = (data.crs_ai_competencies_text || '').trim();

    if (!rawExamScore && !outlineFull && !teachMethod) {
      const missing: CourseSyllabusSummary = {
        status: 'missing',
        rawExamScore: '',
        parsedGrading: null,
        outlineSnippet: '',
        teachMethod: '',
        prerequisite,
        aiCompetencies,
      };
      syllabusSummaryCache.set(key, missing, 60 * 60 * 1000);
      return missing;
    }

    const summary: CourseSyllabusSummary = {
      status: rawExamScore ? 'loaded' : 'loaded_no_grading',
      rawExamScore,
      parsedGrading: rawExamScore ? parseGradingScore(rawExamScore) : null,
      outlineSnippet: outlineFull.replace(/\s+/g, ' ').slice(0, 180),
      teachMethod,
      prerequisite,
      aiCompetencies,
    };
    syllabusSummaryCache.set(key, summary);
    return summary;
  } catch {
    return {
      status: 'error',
      rawExamScore: '',
      parsedGrading: null,
      outlineSnippet: '',
      teachMethod: '',
      prerequisite: '',
      aiCompetencies: '',
    };
  }
}

async function fetchSyllabusDetail(
  acy: string,
  sem: string,
  cosId: string
): Promise<CourseSyllabusDetail> {
  const key = `${acy}${sem}_${cosId}`;
  const cached = syllabusDetailCache.get(key);
  if (cached) return cached;

  const body = new URLSearchParams({ acy, sem, cos_id: cosId, user: '', _token: '' });
  const [baseText, descText, weeklyText] = await Promise.all([
    fetchNycu('/?r=main/getCrsOutlineBase', body, 15000).catch(() => '{}'),
    fetchNycu('/?r=main/getCrsOutlineDescription', body, 15000).catch(() => '{}'),
    fetchNycu('/?r=main/getCrsOutlineSyllabuses', body, 15000).catch(() => '[]'),
  ]);

  const base = safeJsonParse<RawOutlineBase>(baseText) || {};
  const desc = safeJsonParse<RawOutlineDescription>(descText) || {};
  const weeklyRaw = safeJsonParse<RawWeeklyRow[]>(weeklyText);

  const rawExamScore = (desc.crs_exam_score || '').trim();
  const outlineFull = (desc.crs_outline || '').trim();
  const teachMethod = (desc.crs_teach_method || '').trim();

  const summary: CourseSyllabusSummary = {
    status:
      !rawExamScore && !outlineFull && !teachMethod
        ? 'missing'
        : rawExamScore
          ? 'loaded'
          : 'loaded_no_grading',
    rawExamScore,
    parsedGrading: rawExamScore ? parseGradingScore(rawExamScore) : null,
    outlineSnippet: outlineFull.replace(/\s+/g, ' ').slice(0, 180),
    teachMethod,
    prerequisite: (desc.crs_prerequisite || '').trim(),
    aiCompetencies: (desc.crs_ai_competencies_text || '').trim(),
  };
  syllabusSummaryCache.set(key, summary);

  const weekly: CourseWeeklyItem[] = Array.isArray(weeklyRaw)
    ? weeklyRaw
        .map((row) => ({
          week: String(row.week_id || row.week_order || '').trim(),
          date: String(row.class_date || '').trim(),
          content: String(row.class_data || '').trim(),
        }))
        .filter((w) => w.week || w.content)
        .slice(0, 24)
    : [];

  const detail: CourseSyllabusDetail = {
    ...summary,
    acy,
    sem,
    cosId,
    cosCode: (base.cos_code || '').trim(),
    cosName: (base.cos_name || '').trim(),
    cosEngName: (base.cos_eng_name || '').trim(),
    depName: (base.dep_name || '').trim(),
    instructors: (base.Instructors || base.tea_name || '').trim(),
    teacherHours: (base.teacher_hours || '').trim(),
    outlineFull,
    textbook: (desc.crs_textbook || '').trim(),
    meetingTime: (desc.crs_meeting_time || '').trim(),
    meetingPlace: (desc.crs_meeting_place || '').trim(),
    contact: (desc.crs_contact || '').trim(),
    aiGuidelines: (desc.crs_ai_guidelines_text || '').trim(),
    weekly,
    officialUrl: buildOfficialOutlineUrl(acy, sem, cosId, 'data'),
  };

  syllabusDetailCache.set(key, detail);
  return detail;
}

function mergeCachedSyllabi(courses: CourseRecord[]): CourseRecord[] {
  return courses.map((c) => {
    const cached = syllabusSummaryCache.get(c.key);
    if (cached) {
      return { ...c, syllabus: cached };
    }
    return c;
  });
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  async function next() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

async function startServer() {
  const app = express();
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use(express.json({ limit: '256kb' }));

  // API: Metadata (semesters, time codes, campuses, attributes)
  app.get('/api/meta', async (req: Request, res: Response) => {
    try {
      const semesters = await getSemesters();
      const latest = semesters.find(s => s.sem !== 'X') || semesters[0];
      const acy = typeof req.query.acy === 'string' && RE_ACY.test(req.query.acy) ? req.query.acy : latest.acy;
      const sem = typeof req.query.sem === 'string' && RE_SEM.test(req.query.sem) ? req.query.sem : latest.sem;
      const meta = await getMeta(acy, sem);
      res.json(meta);
    } catch (err) {
      console.error('Failed to fetch NYCU meta:', err);
      res.status(502).json({
        error: '目前無法連線至陽明交大課程時間表網站，請稍後再試。',
      });
    }
  });

  // API: Fetch live courses from NYCU
  app.get('/api/courses', async (req: Request, res: Response) => {
    const acyRaw = typeof req.query.acy === 'string' ? req.query.acy.trim() : '115';
    const semRaw = typeof req.query.sem === 'string' ? req.query.sem.trim() : '1';
    if (!RE_ACY.test(acyRaw) || !RE_SEM.test(semRaw)) {
      res.status(400).json({ error: '學年度或學期格式不正確。' });
      return;
    }

    const rawSlots = typeof req.query.timeSlots === 'string' ? req.query.timeSlots : '';
    const validSlots = Array.from(
      new Set(
        rawSlots
          .split(',')
          .map((s) => s.trim())
          .filter((s) => RE_SLOT.test(s))
      )
    ).slice(0, 112);

    const rawCampuses = typeof req.query.campuses === 'string' ? req.query.campuses : '';
    const validCampuses = Array.from(
      new Set(
        rawCampuses
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => ALLOWED_CAMPUSES.has(s))
      )
    );
    const selcampus = validCampuses.length > 0 ? validCampuses.join(',') : '**';

    const rawCostype = typeof req.query.costype === 'string' ? req.query.costype.trim() : '';
    const costype = RE_COSTYPE.test(rawCostype) ? rawCostype : '';

    const rawKeyword = typeof req.query.keyword === 'string' ? req.query.keyword.trim() : '';
    const keyword = rawKeyword.slice(0, 40);

    const rawTeacher = typeof req.query.teacher === 'string' ? req.query.teacher.trim() : '';
    const teacher = rawTeacher.slice(0, 30);

    const mode = typeof req.query.mode === 'string' ? req.query.mode : 'auto';

    // Choose optimal official NYCU query strategy
    let queryOption = '**';
    let queryParams: {
      option: string;
      crsname?: string;
      teaname?: string;
      crstime?: string;
      costype?: string;
      selcampus: string;
    };
    let queryNote = '';

    if (mode === 'import_catalog') {
      try {
        const courses=await getImportCatalog(acyRaw,semRaw);
        res.json({acy:acyRaw,sem:semRaw,courses,totalFetched:courses.length,queryNote:'匯入課表用公開課程目錄',sourceUrl:NYCU_ORIGIN,fetchedAt:new Date().toISOString()} satisfies CoursesQueryResponse);
      } catch {res.status(502).json({error:'課程目錄暫時無法載入'});}
      return;
    }
    if (mode === 'keyword' && keyword) {
      queryOption = 'crsname';
      queryParams = { option: 'crsname', crsname: keyword, selcampus };
      queryNote = `依課程關鍵字「${keyword}」從官方時間表即時查詢`;
    } else if (mode === 'teacher' && teacher) {
      queryOption = 'teaname';
      queryParams = { option: 'teaname', teaname: teacher, selcampus };
      queryNote = `依教師「${teacher}」從官方時間表即時查詢`;
    } else if (costype) {
      queryOption = 'costype';
      queryParams = { option: 'costype', costype, selcampus };
      queryNote = `依課程屬性代碼 ${costype} 從官方時間表即時查詢`;
    } else if (validSlots.length > 0) {
      queryOption = 'crstime';
      queryParams = {
        option: 'crstime',
        crstime: validSlots.join(','),
        selcampus,
      };
      queryNote = `依已選 ${validSlots.length} 個可上課節次即時查詢`;
    } else if (keyword) {
      queryOption = 'crsname';
      queryParams = { option: 'crsname', crsname: keyword, selcampus };
      queryNote = `依課程關鍵字「${keyword}」即時查詢`;
    } else {
      // Broad default fetch: query popular core daytime slots (M/T/W/R/F periods 3,4,5,6)
      // so users immediately see a rich real dataset on landing without overloading NYCU.
      queryOption = 'default_sample';
      queryParams = {
        option: 'crstime',
        crstime: 'M3,T3,W5,R6,F3',
        selcampus,
      };
      queryNote = '已載入本學期多時段代表課程；選擇特定時段、屬性或關鍵字可查詢完整對應課程。';
    }

    const cacheKey = JSON.stringify({
      acy: acyRaw,
      sem: semRaw,
      queryOption,
      queryParams,
    });

    const cached = queryCache.get(cacheKey);
    if (cached) {
      res.json({
        ...cached,
        courses: mergeCachedSyllabi(cached.courses),
      });
      return;
    }

    try {
      const courses = await fetchNycuCourseList({
        acy: acyRaw,
        sem: semRaw,
        ...queryParams,
      });

      const responsePayload: CoursesQueryResponse = {
        acy: acyRaw,
        sem: semRaw,
        courses,
        totalFetched: courses.length,
        queryNote,
        sourceUrl: `${NYCU_ORIGIN}/`,
        fetchedAt: new Date().toISOString(),
      };

      queryCache.set(cacheKey, responsePayload);
      res.json(responsePayload);
    } catch (err) {
      console.error('Failed to query NYCU courses:', err);
      res.status(502).json({
        error: '向陽明交大課程時間表查詢失敗，可能是官方網站暫時忙碌，請稍後重試。',
      });
    }
  });

  // API: Batch fetch syllabus summaries (grading breakdown + status)
  app.post('/api/syllabi/batch', async (req: Request, res: Response) => {
    const body = req.body as { acy?: unknown; sem?: unknown; cosIds?: unknown };
    const acy = typeof body?.acy === 'string' ? body.acy.trim() : '';
    const sem = typeof body?.sem === 'string' ? body.sem.trim() : '';
    if (!RE_ACY.test(acy) || !RE_SEM.test(sem) || !Array.isArray(body?.cosIds)) {
      res.status(400).json({ error: '參數格式錯誤。' });
      return;
    }

    const validIds = Array.from(
      new Set(
        body.cosIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.trim())
          .filter((id) => RE_COS_ID.test(id))
      )
    ).slice(0, 30);

    if (validIds.length === 0) {
      res.json({ summaries: {} });
      return;
    }

    try {
      const entries = await runWithConcurrency(validIds, 6, async (cosId) => {
        const summary = await fetchSyllabusSummary(acy, sem, cosId);
        return [`${acy}${sem}_${cosId}`, summary] as const;
      });
      const summaries: Record<string, CourseSyllabusSummary> = {};
      for (const [k, v] of entries) {
        summaries[k] = v;
      }
      res.json({ summaries });
    } catch (err) {
      console.error('Batch syllabus error:', err);
      res.status(502).json({ error: '批次讀取課程大綱時發生錯誤。' });
    }
  });

  // API: Single full syllabus detail
  app.get('/api/syllabus/:acy/:sem/:cosId', async (req: Request, res: Response) => {
    const acy = String(req.params.acy || '').trim();
    const sem = String(req.params.sem || '').trim();
    const cosId = String(req.params.cosId || '').trim();
    if (!RE_ACY.test(acy) || !RE_SEM.test(sem) || !RE_COS_ID.test(cosId)) {
      res.status(400).json({ error: '課程識別碼格式不正確。' });
      return;
    }

    try {
      const detail = await fetchSyllabusDetail(acy, sem, cosId);
      res.json(detail);
    } catch (err) {
      console.error('Single syllabus error:', err);
      res.status(502).json({ error: '無法讀取該課程的完整大綱。' });
    }
  });

  // Mount Vite in dev, static dist/ in prod
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NYCU Course Filter server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
