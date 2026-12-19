import type {
  CampusCode,
  CourseAttribute,
  CourseRecord,
  CourseRestrictionInfo,
  DayCode,
  FilterState,
  GradingCategory,
  GradingItem,
  ImportedCourseItem,
  ImportedTimetableResult,
  OnlineMode,
  ParsedGrading,
  PeriodCode,
  ScheduleSegment,
  StudentGrade,
  TimeSlot,
} from './types.ts';

const VALID_DAYS = new Set<string>(['M', 'T', 'W', 'R', 'F', 'S', 'U']);
const VALID_PERIODS = new Set<string>([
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
]);
const VALID_CAMPUSES = new Set<string>(['GF', 'YM', 'BA', 'BM', 'LJ', 'GR', 'KS']);

/**
 * Parse NYCU `cos_time` strings such as:
 * - "M1234-YT003[YM]"
 * - "T34W5-ED202[GF]"
 * - "M34-ED101[GF],W2-ED102[GF]"
 * - "M34W2-" (no classroom, often online)
 * - "Wn56-HA109[GF]"
 */
export function parseCosTime(cosTimeRaw: string): {
  segments: ScheduleSegment[];
  slots: TimeSlot[];
  slotKeys: string[];
  rooms: string[];
  campuses: CampusCode[];
} {
  const cleaned = (cosTimeRaw || '').trim();
  if (!cleaned) {
    return { segments: [], slots: [], slotKeys: [], rooms: [], campuses: [] };
  }

  const rawParts = cleaned
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);

  const segments: ScheduleSegment[] = [];
  const slotMap = new Map<string, TimeSlot>();
  const roomSet = new Set<string>();
  const campusSet = new Set<CampusCode>();

  for (const part of rawParts) {
    const dashIdx = part.indexOf('-');
    const timePart = (dashIdx >= 0 ? part.slice(0, dashIdx) : part).trim();
    const roomPart = (dashIdx >= 0 ? part.slice(dashIdx + 1) : '').trim();

    const segSlots: TimeSlot[] = [];
    let currentDay: DayCode | null = null;

    for (const ch of timePart) {
      if (VALID_DAYS.has(ch)) {
        currentDay = ch as DayCode;
      } else if (currentDay && VALID_PERIODS.has(ch.toLowerCase())) {
        const period = ch.toLowerCase() as PeriodCode;
        const key = `${currentDay}${period}`;
        const slot: TimeSlot = { day: currentDay, period, key };
        segSlots.push(slot);
        if (!slotMap.has(key)) {
          slotMap.set(key, slot);
        }
      }
    }

    let campus: CampusCode = 'UNKNOWN';
    let room = roomPart;

    const campusMatch = roomPart.match(/\[([A-Z]{2})\]/);
    if (campusMatch && VALID_CAMPUSES.has(campusMatch[1])) {
      campus = campusMatch[1] as CampusCode;
      campusSet.add(campus);
      room = roomPart.replace(/\[[A-Z]{2}\]/g, '').trim();
    } else if (roomPart) {
      // Infer campus from well-known NYCU building prefixes if bracket missing
      if (/^Y[A-Z]\d/i.test(roomPart)) {
        campus = 'YM';
        campusSet.add('YM');
      }
    }

    if (room) {
      roomSet.add(campus !== 'UNKNOWN' ? `${room}[${campus}]` : room);
    }

    segments.push({
      raw: part,
      slots: segSlots,
      room,
      campus,
    });
  }

  const slots = Array.from(slotMap.values());
  const slotKeys = slots.map((s) => s.key);
  const rooms = Array.from(roomSet);
  const campuses = Array.from(campusSet);

  return { segments, slots, slotKeys, rooms, campuses };
}

/**
 * Split NYCU teacher string into individual instructor names.
 */
export function splitTeachers(teacherRaw: string): string[] {
  if (!teacherRaw) return [];
  return Array.from(
    new Set(
      teacherRaw
        .split(/[、,，;；/]+/)
        .map((t) => t.replace(/\s*\([^)]*\)\s*/g, '').trim())
        .filter((t) => t && t !== '-' && t !== '無' && t !== '待聘')
    )
  );
}

/**
 * Detect online / distance learning status from course attributes, memo, brief, name, and classroom.
 */
export function detectOnlineMode(input: {
  attributes: CourseAttribute[];
  memo: string;
  brief: string;
  cosName: string;
  cosEngName: string;
  rooms: string[];
}): { onlineMode: OnlineMode; onlineReason: string } {
  const attrNames = input.attributes.map((a) => `${a.name} ${a.enName}`).join(' ');
  const combined = `${attrNames} ${input.memo} ${input.brief} ${input.cosName} ${input.cosEngName}`;
  const lower = combined.toLowerCase();

  const hasDistanceAttr = input.attributes.some(
    (a) => a.type === '4' || a.type === '28' || /遠距|distance|ocw/i.test(`${a.name} ${a.enName}`)
  );

  const combinedWithoutAsync = combined.replace(/非同步/g, '');
  const hasAsync =
    /非同步|預錄|錄影|錄播|asynchronous|ocw|開放式課程|自主學習|mooc|ewant/i.test(combined);
  const hasSync =
    /同步遠距|線上同步|同步教學|同步視訊|\bsynchronous\b|webex|microsoft teams|google meet|zoom/i.test(
      combinedWithoutAsync
    );
  const hasHybrid = /混成|混合|部分線上|部分遠距|隔週|雙軌|hybrid|blended|實體與線上|實體\+線上/i.test(
    combined
  );
  const hasOnlineKeyword =
    /線上課|線上授課|線上教學|遠距教學|遠距課程|全線上|distance learning|online course|online teaching|remote teaching/i.test(
      combined
    );
  const hasNoRoom = input.rooms.length === 0;

  if (hasHybrid) {
    return {
      onlineMode: 'hybrid',
      onlineReason: '課程備註或屬性含混成／部分線上說明',
    };
  }
  if (hasAsync && !hasSync) {
    return {
      onlineMode: 'async_online',
      onlineReason: hasDistanceAttr ? '屬性為遠距/OCW 且為非同步' : '備註標明非同步/預錄課程',
    };
  }
  if (hasSync) {
    return {
      onlineMode: 'sync_online',
      onlineReason: hasDistanceAttr ? '屬性為遠距且採線上同步教學' : '備註標明同步遠距/視訊授課',
    };
  }
  if (hasDistanceAttr || hasOnlineKeyword) {
    if (hasNoRoom) {
      return {
        onlineMode: 'sync_online',
        onlineReason: '遠距/線上課程且無實體教室',
      };
    }
    return {
      onlineMode: 'hybrid',
      onlineReason: hasDistanceAttr
        ? '具遠距課程屬性且列有實體教室'
        : '課程備註提及線上／遠距授課',
    };
  }
  if (lower.includes('online') && hasNoRoom) {
    return { onlineMode: 'sync_online', onlineReason: '標記 online 且無實體教室' };
  }
  return { onlineMode: 'in_person', onlineReason: '' };
}

/**
 * Clean NYCU attribute strings like "通識校基本素養_通識校基本" -> "通識校基本"
 */
export function cleanAttributeName(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split('_').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length >= 2) {
    // Prefer the shorter concise label if both exist
    return parts[1].length <= parts[0].length ? parts[1] : parts[0];
  }
  return parts[0];
}

/**
 * Classify a grading item label into one of our normalized categories.
 */
export function classifyGradingLabel(label: string): GradingCategory {
  const text = label.toLowerCase();

  // Check quiz before exam because "小考" shouldn't merge into major exams
  if (/小考|隨堂測驗|測驗|quiz|pop quiz|mini.?test|checkpoint/.test(text)) {
    return 'quiz';
  }
  // Explicit report / presentation / project (even if "期末發表" or "期中報告" or "final project")
  if (
    /報告|專題|發表|作品|海報|簡報|專案|設計|論文|書評|心得|影片|展演|展示|提案|口頭|essay|report|project|presentation|poster|portfolio|paper|demo|term paper|oral|video|proposal|reflection|showcase|pitch/.test(
      text
    )
  ) {
    // Only mark as exam if it explicitly says exam/筆試/考試 (e.g. "口試/筆試" -> exam)
    if (!/筆試|期中考|期末考|考試|\bexam\b|\bmidterm\b|\bfinal exam\b/.test(text)) {
      return 'report';
    }
  }
  // Attendance / participation / discussion / questionnaire
  if (
    /出席|出缺席|點名|參與|表現|討論|互動|問卷|互評|加分|學習態度|attendance|participation|discussion|engagement|in-class|activities|sharing|survey|peer review|bonus|attitude/.test(
      text
    )
  ) {
    return 'attendance';
  }
  // Major exams
  if (
    /期中考|期末考|筆試|考試|大考|會考|口試|上機考|測驗卷|midterm|mid-term|final exam|final test|written exam|examination|\bexams?\b|\bfinal\b/.test(
      text
    )
  ) {
    // Wait: bare "final" without report/project usually means final exam
    if (
      /report|project|presentation|paper|portfolio|發表|報告|專題|作品/.test(text) &&
      !/exam|筆試|考/.test(text)
    ) {
      return 'report';
    }
    return 'exam';
  }
  // Homework / labs / assignments / coding / exercises
  if (
    /作業|練習|實作|實驗|程式|習題|課題|問題集|學習單|筆記|翻譯|homework|\bhw\b|assignment|lab|exercise|coding|programming|practice|worksheet|problem set|ps\d|task/.test(
      text
    )
  ) {
    return 'homework';
  }
  return 'other';
}

function emptyCategoryTotals(): Record<GradingCategory, number> {
  return {
    exam: 0,
    quiz: 0,
    homework: 0,
    report: 0,
    attendance: 0,
    other: 0,
  };
}

interface RawGradingCandidate extends GradingItem {
  hasTrailingColon: boolean;
  isCjk: boolean;
  isBonus: boolean;
}

const TOTAL_LABEL_RE =
  /^(?:總計|合計|總分|總成績|總評|總共|共計?|滿分|評分總計|基本分數合計|基礎分數合計|合計最多|total|grand total|sum|overall)$/i;

const PROSE_SUB_LABEL_RE =
  /^(?:每次佔?|各佔?|每週佔?|每篇佔?|每份佔?|每個佔?|每題佔?|每次|其中|內含|包含|此部份佔|未報告者.*佔|比重各為|另給予|另加|另設|鼓勵性加分上限|for each|each|per|of which)$/i;

const PROSE_SENTENCE_SKIP_RE =
  /完成.{0,8}(?:即取得|得|滿分)|即可取得|另給予|另設鼓勵性|鼓勵性加分上限|合計最多|此部份佔|未報告者|課後評量比重各為|比重各為|moderator評分|penalty|subject to a\s*\d|late submission|deduct\w*\s*\d|第[一二三四五六七八九十\d]+次另加/i;

const BONUS_LABEL_RE = /加分|加減|額外加分|外加|\bbonus\b|extra credit/i;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function samePercentMultiset(a: number[], b: number[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.every((v, i) => Math.abs(v - sb[i]) <= 0.5);
}

function sumPercents(list: ReadonlyArray<{ percent: number }>): number {
  return Math.round(list.reduce((acc, x) => acc + x.percent, 0) * 10) / 10;
}

function isNearHundred(val: number): boolean {
  return val >= 95 && val <= 105;
}

/**
 * Deterministic, free parser for NYCU `crs_exam_score` text.
 * Handles Chinese/English formats and prevents double-counting of:
 * - Parent/group headers whose following child items sum to the header (e.g. "展演 100%:" + "期中專題 30%" + "期末專題 70%")
 * - Summary/total lines ("共100%", "合計 100%", "Total 100%")
 * - Bilingual Chinese + English repeated rubrics
 * - Same-language summary line followed by detailed repeats
 * - Prose sub-mentions ("每次佔10%", "35% for each")
 * - Bonus / plus-minus adjustment lines ("加減10%", "extra credit")
 */
export function parseGradingScore(rawText: string): ParsedGrading {
  let cleaned = decodeHtmlEntities(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Convert full-width ASCII letters/digits/symbols commonly used in NYCU syllabi
    .replace(/[\uff21-\uff3a\uff41-\uff5a\uff10-\uff19]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
    )
    .replace(/％/g, '%')
    .replace(/：/g, ':')
    .replace(/｜/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/；/g, ';')
    .replace(/＆/g, '&')
    .replace(/＋/g, '+')
    .replace(/\u3000/g, ' ')
    .trim();

  if (!cleaned) {
    return {
      rawText: '',
      items: [],
      totalPercent: 0,
      hasNumericBreakdown: false,
      categoryTotals: emptyCategoryTotals(),
      examTotal: 0,
      noExamDetected: false,
    };
  }

  // Drop whole-line alternate tracks or bonus-only breakdown lines before comma splitting
  cleaned = cleaned
    .split('\n')
    .filter((line) => !/(?:網路)?非同步班同學|鼓勵加分[:：]/.test(line))
    .join('\n');

  // Collapse inline numbered-item percentages like "3、散文...兩篇,共20%" or "5、期末讀書報告...,3600字以上,20%"
  // so comma splitting won't detach the percentage from its label (e.g. 561055).
  cleaned = cleaned
    .replace(/(\d+[.、)）][^。;\n%]{2,45}?),\s*共\s*(\d{1,3}(?:\.\d+)?)\s*%/g, '$1 $2%')
    .replace(
      /(\d+[.、)）][^。;\n%]{2,45}?)(?:,\s*(?:約?\d+\s*字以上|每篇約?\d+\s*字|含\s*Q&A))?,\s*(\d{1,3}(?:\.\d+)?)\s*%/g,
      '$1 $2%'
    )
    // Handle "林勇欣:100% 隨堂作業 (34%)" where 100% is that instructor's internal weight and (34%) is the course share
    .replace(/:\s*100%\s+([^;\n()]{1,25}\(\s*\d{1,3}(?:\.\d+)?\s*%\s*\))/g, ': $1');

  // Split inline "1、...20%。2、..." and "40%1. attending:" numbered items into separate lines
  cleaned = cleaned
    .replace(/(?<=[。%])\s*(?=\d+[.、)）]\s*)/g, '\n')
    // Split space-separated inline CJK rubric items like "出席10% 小考:20% 期中:30% 期末:40%"
    .replace(/(\d{1,3}(?:\.\d+)?%)\s+(?=[\u4e00-\u9fff]{1,12}\s*[:：]?\s*\d{1,3}(?:\.\d+)?%)/g, '$1\n');

  const hasMultiPartCourse =
    /part\s*(?:one|two|1|2)\s*[:：]|第一部分.*第二部分|兩門課|unit\s*\d+\s*[:：_\-]|單元\s*[一二三四五六七八九十\d]+\s*[:：_\-]|每位老師.*各佔|各佔三分之一|各佔二分之一|三個成績平均/i.test(
      cleaned
    );

  // Split by newlines, semicolons, commas, or Chinese period outside parentheses
  const rawSegments: string[] = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;

    if ((ch === '\n' || ch === ';' || ch === ',' || ch === '。') && depth === 0) {
      if (buf.trim()) rawSegments.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) rawSegments.push(buf.trim());

  const splitAtTopLevel = (text: string, sep: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let d = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '(') d++;
      else if (ch === ')' && d > 0) d--;
      if (ch === sep && d === 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };

  // Expand segments containing '&', '+', top-level '、', or concatenated ZH->EN bilingual repeats
  const expandedSegments: string[] = [];
  for (const seg of rawSegments) {
    // Split concatenated Chinese/English items like "課堂參與(30%)期末報告(70%)Class participation (30%) Final report (70%)"
    const hasConcatItems =
      /%\)\s*(?:[\u4e00-\u9fff]{2,}|[A-Z][a-z]{2,})/.test(seg) ||
      (/[\u4e00-\u9fff]/.test(seg) && /[A-Za-z]{4,}.*%/.test(seg));
    const zhEnSplit = hasConcatItems
      ? seg
          .split(/(?<=%\))\s*(?=[\u4e00-\u9fff]{2,}|[A-Z][a-z]{2,})|(?<=%)\s*(?=[A-Z][a-z]{2,})/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [seg];

    for (const subSeg of zhEnSplit) {
      let parts = [subSeg];
      for (const sep of ['&', '+']) {
        const nextParts: string[] = [];
        for (const p of parts) {
          if (p.includes(sep)) {
            const splitParts = splitAtTopLevel(p, sep);
            if (splitParts.length >= 2 && splitParts.filter((x) => x.includes('%')).length >= 2) {
              nextParts.push(...splitParts);
              continue;
            }
          }
          nextParts.push(p);
        }
        parts = nextParts;
      }

      for (const part of parts) {
        // Unwrap nested sub-rubric header like "小組學期報告:口頭報告30%、書面報告40%" BEFORE splitting on '、'
        const colonSub = part.match(
          /^([^:%]{2,18}):\s*([A-Za-z\u4e00-\u9fff][^:%]{1,19}\d{1,3}(?:\.\d+)?\s*%.*)$/
        );
        if (colonSub && !/\d{1,3}\s*%/.test(colonSub[1])) {
          const subEnum = splitAtTopLevel(colonSub[2], '、');
          if (subEnum.length >= 1) {
            expandedSegments.push(...subEnum);
            continue;
          }
        }
        const isItemWithDescription =
          /^(?:\d+[.、)）]\s*|[A-D][、.]\s*|[一二三四五六七八九十]+[、.．]\s*|[-*•●▪◦‣·—–+]\s*)?[^:%()]{1,30}\s*\d{1,3}(?:\.\d+)?\s*%\s*:/.test(
            part
          );
        if (
          !isItemWithDescription &&
          part.includes('、') &&
          !/各\s*\d{1,3}(?:\.\d+)?\s*%/.test(part)
        ) {
          const enumParts = splitAtTopLevel(part, '、');
          if (enumParts.length >= 2 && enumParts.filter((p) => p.includes('%')).length >= 2) {
            expandedSegments.push(...enumParts);
            continue;
          }
        }
        expandedSegments.push(part);
      }
    }
  }

  const candidates: RawGradingCandidate[] = [];

  for (const seg of expandedSegments) {
    if (!seg.includes('%')) continue;
    if (PROSE_SENTENCE_SKIP_RE.test(seg) && !/^[A-D][、.]\s*[^:]+:\s*\d/.test(seg)) {
      // Allow top-level "A、小組課前討論筆記:60%(另有5%鼓勵加分)" while skipping prose rules
      if (!/^(?:\d+[.、)）]|[A-D][、.])\s*[^:%]{1,30}[:(]?\s*\d{1,3}(?:\.\d+)?\s*%/.test(seg)) {
        continue;
      }
    }

    // Detect whether this segment is a standalone header line like "展演 100%:" or "Exams (70%):"
    const hasTrailingColon = /[:：]\s*$/.test(seg);

    // Strip common prefixes, numbering/bullets, and leading "+ " / "and "
    let work = seg
      .replace(
        /^(?:學期評量方式|學期評量|學期成績計算|學期成績|評分比例|評量方式|評量方法|評量比例|成績計算|配分方式|成績評量|grading|evaluation|score|assessment)\s*[:：]?\s*/i,
        ''
      )
      .replace(
        /^(?:\(\s*[ivxlcdm]+\s*\)\s*|\(\s*\d+\s*\)\s*|\d+[.、)）]\s*|[A-D][、.．\s]\s*|[一二三四五六七八九十]+[、.．]\s*|[-*•●▪◦‣·—–+]\s*)+/i,
        ''
      )
      .replace(/^and\s+/i, '')
      .trim();

    if (!work) continue;

    // Pattern: "Midterm 1 & 2: 30% each" or "期中、期末考各 30%"
    const eachPattern =
      /^(.+?)\s*[:：]?\s*(\d{1,3}(?:\.\d+)?)\s*%\s*(each|per|各|每項|每次|每個)/i;
    const eachMatch = work.match(eachPattern);
    if (eachMatch) {
      const labelPart = eachMatch[1].trim();
      const val = Number(eachMatch[2]);
      if (val > 0 && val <= 100 && !PROSE_SUB_LABEL_RE.test(labelPart)) {
        const twoExams = labelPart.match(/^(midterm|exam|quiz|期中|小考)\s*1\s*(?:&|and|\/|、|和|及)\s*2/i);
        const count =
          twoExams || /期中.{0,4}期末|midterm.{0,6}final/i.test(labelPart)
            ? 2
            : 1;
        for (let c = 0; c < count; c++) {
          const itemLabel = (count === 2 ? `${labelPart} (#${c + 1})` : labelPart).slice(0, 40);
          candidates.push({
            label: itemLabel,
            percent: val,
            category: classifyGradingLabel(labelPart),
            hasTrailingColon,
            isCjk: /[\u4e00-\u9fff]/.test(itemLabel),
            isBonus: BONUS_LABEL_RE.test(itemLabel),
          });
        }
        continue;
      }
    }

    // Pattern: "期中考、期末考各30%" (only before any ':' or '(' so parenthetical notes like "每次各10%" never hijack the item)
    const zhEachMatch = work.match(/^([^:()]+?)各\s*(\d{1,3}(?:\.\d+)?)\s*%/);
    if (zhEachMatch) {
      const rawLabels = zhEachMatch[1]
        .split(/[、/及與和]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const val = Number(zhEachMatch[2]);
      if (val > 0 && val <= 100 && rawLabels.length > 0 && rawLabels.length <= 6) {
        for (const lbl of rawLabels) {
          const itemLabel = lbl.slice(0, 40);
          candidates.push({
            label: itemLabel,
            percent: val,
            category: classifyGradingLabel(lbl),
            hasTrailingColon: false,
            isCjk: /[\u4e00-\u9fff]/.test(itemLabel),
            isBonus: BONUS_LABEL_RE.test(itemLabel),
          });
        }
        continue;
      }
    }

    // Standard "Label: 30%" or "Label (details): 30%" or "Label (30%)" or "Label (details) 30%" or "Label 30%"
    const primaryMatch =
      work.match(/^([^:%]{1,55}?)\s*[:：]\s*(\d{1,3}(?:\.\d+)?)\s*%/) ||
      work.match(/^([^:%()]{1,45}?)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)/) ||
      work.match(/^([^:%()]{1,45}?)\s*\([^)]*\)\s*(\d{1,3}(?:\.\d+)?)\s*%/) ||
      work.match(/^([^:%()]{1,45}?)\s+(\d{1,3}(?:\.\d+)?)\s*%/) ||
      work.match(/^([^:%()\d]{1,35}?)\s*(\d{1,3}(?:\.\d+)?)\s*%/);
    if (primaryMatch) {
      const rawLabel = primaryMatch[1]
        .replace(/\s*\([^)]*\)\s*/g, ' ')
        .trim()
        .replace(/[:：\-—]+$/, '')
        .trim();
      const val = Number(primaryMatch[2]);
      if (rawLabel && val > 0 && val <= 100) {
        if (PROSE_SUB_LABEL_RE.test(rawLabel)) continue;
        const after = work.slice(primaryMatch[0].length).replace(/^[:：\s\-—]+/, '').trim();
        const itemLabel = rawLabel.slice(0, 40);
        candidates.push({
          label: itemLabel,
          percent: val,
          category: classifyGradingLabel(rawLabel),
          note: after ? after.slice(0, 80) : undefined,
          hasTrailingColon,
          isCjk: /[\u4e00-\u9fff]/.test(itemLabel),
          isBonus: BONUS_LABEL_RE.test(itemLabel),
        });
        continue;
      }
    }

    // Reversed "30% Homework" format (skip prose like "35% for each")
    const reverseMatch = work.match(/^(\d{1,3}(?:\.\d+)?)\s*%\s*[:：\-—]?\s*(.{1,45})$/);
    if (reverseMatch) {
      const val = Number(reverseMatch[1]);
      const rawLabel = reverseMatch[2].trim();
      if (rawLabel && val > 0 && val <= 100 && !PROSE_SUB_LABEL_RE.test(rawLabel)) {
        const itemLabel = rawLabel.slice(0, 40);
        candidates.push({
          label: itemLabel,
          percent: val,
          category: classifyGradingLabel(rawLabel),
          hasTrailingColon,
          isCjk: /[\u4e00-\u9fff]/.test(itemLabel),
          isBonus: BONUS_LABEL_RE.test(itemLabel),
        });
      }
    }
  }

  // Fallback inline scan if multiline splitter found nothing
  if (candidates.length === 0) {
    const inlineRegex = /([A-Za-z\u4e00-\u9fff][\w\u4e00-\u9fff\s/&\-]{0,24}?)\s*[:：(]?\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)?/g;
    let m: RegExpExecArray | null;
    while ((m = inlineRegex.exec(cleaned)) !== null) {
      const lbl = m[1].trim();
      const val = Number(m[2]);
      if (lbl && val > 0 && val <= 100 && !PROSE_SUB_LABEL_RE.test(lbl)) {
        candidates.push({
          label: lbl.slice(0, 40),
          percent: val,
          category: classifyGradingLabel(lbl),
          hasTrailingColon: false,
          isCjk: /[\u4e00-\u9fff]/.test(lbl),
          isBonus: BONUS_LABEL_RE.test(lbl),
        });
      }
    }
  }

  // --- Deterministic deduplication passes ---
  let items = candidates.slice();

  // Pass 1: Remove explicit summary/total lines ("共100%", "合計 100%", "Total 100%") when other items exist
  const withoutTotals = items.filter((it) => !TOTAL_LABEL_RE.test(it.label));
  if (withoutTotals.length > 0) {
    items = withoutTotals;
  }

  // Pass 2: Remove bonus/adjustment lines (e.g. "出席與問答 加減10%") ONLY when non-bonus items already sum to ~100%
  if (items.some((it) => it.isBonus)) {
    const nonBonus = items.filter((it) => !it.isBonus);
    if (nonBonus.length > 0 && isNearHundred(sumPercents(nonBonus))) {
      items = nonBonus;
    }
  }

  // Pass 3: Remove bilingual duplicate (Chinese + English copies of the same rubric)
  if (!hasMultiPartCourse) {
    const cjkItems = items.filter((it) => it.isCjk);
    const latinItems = items.filter((it) => !it.isCjk);
    if (cjkItems.length > 0 && latinItems.length > 0) {
      const cjkSum = sumPercents(cjkItems);
      const latinSum = sumPercents(latinItems);
      if (
        (isNearHundred(cjkSum) && isNearHundred(latinSum)) ||
        samePercentMultiset(
          cjkItems.map((x) => x.percent),
          latinItems.map((x) => x.percent)
        ) ||
        (isNearHundred(cjkSum) && cjkItems.length >= 2 && latinItems.length >= 2 && latinSum >= 50)
      ) {
        items = cjkItems;
      } else if (
        isNearHundred(latinSum) &&
        cjkItems.length >= 2 &&
        latinItems.length >= 2 &&
        cjkSum >= 50
      ) {
        items = latinItems;
      }
    }
  }

  // Pass 4 (moved ahead of parent-header pass): Same-language repeated rubric (summary line or table repeating the rubric, e.g. 200%)
  if (!hasMultiPartCourse && sumPercents(items) > 150 && items.length % 2 === 0) {
    const half = items.length / 2;
    const firstHalf = items.slice(0, half);
    const secondHalf = items.slice(half);
    if (
      isNearHundred(sumPercents(firstHalf)) &&
      isNearHundred(sumPercents(secondHalf)) &&
      samePercentMultiset(
        firstHalf.map((x) => x.percent),
        secondHalf.map((x) => x.percent)
      )
    ) {
      // Keep the detailed half (second) when it has richer notes, otherwise first
      const firstNotes = firstHalf.filter((x) => x.note).length;
      const secondNotes = secondHalf.filter((x) => x.note).length;
      items = secondNotes > firstNotes ? secondHalf : firstHalf;
    }
  }

  // Pass 5: Remove parent/group headers whose following contiguous children sum to the header's percent
  // e.g. "展演 100%:" followed by "期中專題 30%" + "期末專題 70%"
  // e.g. "3. 期末專題 40%" followed by "期末專題 30%" + "組間互評 10%"
  if (!hasMultiPartCourse) {
    let changed = true;
    while (changed && sumPercents(items) > 105) {
      changed = false;
      const currentTotal = sumPercents(items);
      for (let i = 0; i < items.length; i++) {
        const parent = items[i];
        let running = 0;
        let matchEnd = -1;
        for (let j = i + 1; j < items.length; j++) {
          running = Math.round((running + items[j].percent) * 10) / 10;
          if (j >= i + 2 && Math.abs(running - parent.percent) <= 0.5) {
            matchEnd = j;
            break;
          }
          if (running > parent.percent + 0.5) break;
        }
        if (matchEnd !== -1) {
          const newTotal = Math.round((currentTotal - parent.percent) * 10) / 10;
          if (
            parent.hasTrailingColon ||
            parent.percent === 100 ||
            Math.abs(newTotal - 100) < Math.abs(currentTotal - 100)
          ) {
            items.splice(i, 1);
            changed = true;
            break;
          }
        }
      }
    }
  }

  // Pass 6: Umbrella 100% fallback — if a single 100% item exists and all other items sum to ~100%
  if (!hasMultiPartCourse && sumPercents(items) > 105) {
    const idx100 = items.findIndex((it) => Math.abs(it.percent - 100) <= 0.5);
    if (idx100 !== -1) {
      const rest = items.filter((_, idx) => idx !== idx100);
      if (rest.length >= 2 && isNearHundred(sumPercents(rest))) {
        items = rest;
      }
    }
  }

  // Pass 7: Leading complete 100% rubric followed by trailing sub-breakdown / alternate track prose
  if (!hasMultiPartCourse && sumPercents(items) > 105 && items.length >= 3) {
    let prefixSum = 0;
    for (let k = 0; k < items.length - 1; k++) {
      prefixSum = Math.round((prefixSum + items[k].percent) * 10) / 10;
      if (k >= 1 && Math.abs(prefixSum - 100) <= 0.5) {
        const rest = items.slice(k + 1);
        const restHasBonusOrTotal = rest.some(
          (r) => r.isBonus || /滿分|另|各為|佔|比重|互評|自評|簡報|書面/.test(r.label)
        );
        if (restHasBonusOrTotal || sumPercents(rest) <= 105) {
          items = items.slice(0, k + 1);
          break;
        }
      }
      if (prefixSum > 105) break;
    }
  }

  // Strip internal flags from returned items
  const finalItems: GradingItem[] = items.map(({ label, percent, category, note }) =>
    note ? { label, percent, category, note } : { label, percent, category }
  );

  const categoryTotals = emptyCategoryTotals();
  let totalPercent = 0;

  for (const item of finalItems) {
    categoryTotals[item.category] =
      Math.round((categoryTotals[item.category] + item.percent) * 10) / 10;
    totalPercent = Math.round((totalPercent + item.percent) * 10) / 10;
  }

  const examTotal = Math.round((categoryTotals.exam + categoryTotals.quiz) * 10) / 10;
  const hasNumericBreakdown = finalItems.length > 0 && totalPercent > 0;
  const hasExamKeyword =
    /期中考|期末考|筆試|考試|小考|隨堂測驗|\bexam\b|\bmidterm\b|\bquiz\b/i.test(cleaned);
  const noExamDetected = hasNumericBreakdown
    ? examTotal === 0
    : /無考試|無期中|無期末|不考試|no exam/i.test(cleaned) && !hasExamKeyword;

  return {
    rawText: rawText.trim(),
    items: finalItems,
    totalPercent,
    hasNumericBreakdown,
    categoryTotals,
    examTotal,
    noExamDetected,
    ...(hasMultiPartCourse ? { isMultiPart: true } : {}),
  };
}

/**
 * Determine whether a course fits the user's selected available time slots.
 */
export function matchesSchedule(
  course: Pick<CourseRecord, 'slotKeys'>,
  selectedSlots: string[],
  mode: 'subset' | 'overlap',
  includeUnscheduled: boolean
): boolean {
  if (selectedSlots.length === 0) return true;
  if (course.slotKeys.length === 0) return includeUnscheduled;

  const allowed = new Set(selectedSlots);
  if (mode === 'subset') {
    return course.slotKeys.every((key) => allowed.has(key));
  }
  return course.slotKeys.some((key) => allowed.has(key));
}

/**
 * Detect whether two courses have overlapping time slots.
 */
export function findTimeConflicts(
  courses: ReadonlyArray<Pick<CourseRecord, 'key' | 'slotKeys'>>
): Set<string> {
  const slotToCourses = new Map<string, string[]>();
  for (const c of courses) {
    for (const s of c.slotKeys) {
      const list = slotToCourses.get(s) || [];
      list.push(c.key);
      slotToCourses.set(s, list);
    }
  }
  const conflicted = new Set<string>();
  for (const list of slotToCourses.values()) {
    if (list.length > 1) {
      for (const k of list) conflicted.add(k);
    }
  }
  return conflicted;
}

/**
 * Apply all user filters (including include/exclude inverted selection for department & teacher,
 * and keeping courses without syllabus when `includeMissingSyllabus` is true).
 */
export function filterCourses(
  courses: ReadonlyArray<CourseRecord>,
  filters: FilterState
): CourseRecord[] {
  const kw = filters.keyword.trim().toLowerCase();
  const depSet = new Set(filters.departments);
  const teacherSet = new Set(filters.teachers);
  const campusSet = new Set(filters.campuses);
  const onlineSet = new Set(filters.onlineModes);
  const attrSet = new Set(filters.attributeTypes);
  const cosTypeSet = new Set(filters.courseTypes);

  const hasGradingFilter =
    filters.noExamOnly ||
    filters.maxExamPercent !== null ||
    filters.requiredCategories.length > 0 ||
    filters.minNonExamPercent !== null;

  return courses.filter((c) => {
    // 0. Exclude courses conflicting with the user's already-enrolled occupied slots
    if (
      filters.excludeOccupiedSlots &&
      filters.occupiedSlots.length > 0 &&
      hasOccupiedConflict(c, filters.occupiedSlots)
    ) {
      return false;
    }

    // 0.5 Exclude courses restricted away from user's department or grade
    if (
      filters.excludeRestrictedCourses &&
      (filters.studentDepartment.trim() || filters.studentGrade) &&
      !isEligibleForStudent(c, filters.studentDepartment, filters.studentGrade)
    ) {
      return false;
    }

    // 1. Schedule filter
    if (
      !matchesSchedule(
        c,
        filters.selectedSlots,
        filters.scheduleMode,
        filters.includeUnscheduled
      )
    ) {
      return false;
    }

    // 2. Campus filter
    if (campusSet.size > 0) {
      const courseCampuses: CampusCode[] = c.campuses.length > 0 ? c.campuses : ['UNKNOWN'];
      if (!courseCampuses.some((camp) => campusSet.has(camp))) {
        return false;
      }
    }

    // 3. Online mode filter
    if (onlineSet.size > 0 && !onlineSet.has(c.onlineMode)) {
      return false;
    }

    // 4. Course attribute (costype) filter
    if (attrSet.size > 0) {
      if (!c.attributeTypes.some((t) => attrSet.has(t))) {
        return false;
      }
    }

    // 5. Required / Elective filter
    if (cosTypeSet.size > 0 && !cosTypeSet.has(c.cosType)) {
      return false;
    }

    // 6. Credit range filter
    if (filters.minCredit !== null && c.credit < filters.minCredit) {
      return false;
    }
    if (filters.maxCredit !== null && c.credit > filters.maxCredit) {
      return false;
    }

    // 7. Department include / exclude (反向選取)
    if (depSet.size > 0) {
      const matched = depSet.has(c.depCname);
      if (filters.departmentMode === 'include' && !matched) return false;
      if (filters.departmentMode === 'exclude' && matched) return false;
    }

    // 8. Teacher include / exclude (反向選取)
    if (teacherSet.size > 0) {
      const matched = c.teachers.some((t) => teacherSet.has(t));
      if (filters.teacherMode === 'include' && !matched) return false;
      if (filters.teacherMode === 'exclude' && matched) return false;
    }

    // 9. Keyword filter (name, code, id, teacher, dep, memo, brief, attributes, grading)
    if (kw) {
      const haystack = [
        c.cosId,
        c.cosCode,
        c.cosName,
        c.cosEngName,
        c.depCname,
        c.depEname,
        c.teacherRaw,
        c.brief,
        c.memo,
        c.rooms.join(' '),
        c.attributes.map((a) => `${a.name} ${a.enName}`).join(' '),
        c.syllabus.rawExamScore,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(kw)) return false;
    }

    // 10. Grading & syllabus status filters
    const status = c.syllabus.status;
    if (status === 'missing' || status === 'loaded_no_grading') {
      if (!filters.includeMissingSyllabus) return false;
      // Keep visible when user wants missing syllabi included (explicitly flagged in UI)
      return true;
    }
    if (status === 'file_only') {
      if (!filters.includeFileOnlySyllabus) return false;
      return true;
    }
    if (status === 'unloaded' || status === 'loading' || status === 'error') {
      if (!filters.includeUnloadedSyllabus && hasGradingFilter) return false;
      return true;
    }

    // status === 'loaded' — apply strict grading criteria
    if (hasGradingFilter && c.syllabus.parsedGrading) {
      const g = c.syllabus.parsedGrading;
      if (filters.noExamOnly && !g.noExamDetected) {
        return false;
      }
      if (filters.maxExamPercent !== null && g.hasNumericBreakdown) {
        if (g.examTotal > filters.maxExamPercent) return false;
      }
      if (filters.minNonExamPercent !== null && g.hasNumericBreakdown) {
        const nonExam = Math.max(0, g.totalPercent - g.examTotal);
        if (nonExam < filters.minNonExamPercent) return false;
      }
      if (filters.requiredCategories.length > 0 && g.hasNumericBreakdown) {
        for (const cat of filters.requiredCategories) {
          if (g.categoryTotals[cat] <= 0) return false;
        }
      }
    }

    return true;
  });
}

/**
 * Utility to invert a selection against a universe of items.
 */
export function invertSelection(selected: string[], universe: string[]): string[] {
  const current = new Set(selected);
  return universe.filter((item) => !current.has(item));
}

const DAY_INDEX: Record<DayCode, number> = {
  M: 0,
  T: 1,
  W: 2,
  R: 3,
  F: 4,
  S: 5,
  U: 6,
};

const PERIOD_SORT_ORDER: readonly PeriodCode[] = [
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

const PERIOD_INDEX: Record<PeriodCode, number> = PERIOD_SORT_ORDER.reduce(
  (acc, code, idx) => {
    acc[code] = idx;
    return acc;
  },
  {} as Record<PeriodCode, number>
);

const ZH_DAY_MAP: Record<string, DayCode> = {
  一: 'M',
  二: 'T',
  三: 'W',
  四: 'R',
  五: 'F',
  六: 'S',
  日: 'U',
  天: 'U',
};

const EN_DAY_MAP: Record<string, DayCode> = {
  mon: 'M',
  monday: 'M',
  tue: 'T',
  tues: 'T',
  tuesday: 'T',
  wed: 'W',
  wednesday: 'W',
  thu: 'R',
  thur: 'R',
  thurs: 'R',
  thursday: 'R',
  fri: 'F',
  friday: 'F',
  sat: 'S',
  saturday: 'S',
  sun: 'U',
  sunday: 'U',
};

/**
 * Normalize a single timetable slot key into canonical NYCU format (e.g. "M3", "Wn", "Ra").
 */
export function normalizeSlotKey(raw: string): string | null {
  const cleaned = (raw || '').trim();
  if (!cleaned) return null;

  // Direct format like "M3", "m3", "WN", "ra"
  const direct = cleaned.match(/^([MTWRFSU])\s*([yz1-9nabcd])$/i);
  if (direct) {
    const day = direct[1].toUpperCase() as DayCode;
    const period = direct[2].toLowerCase() as PeriodCode;
    if (VALID_DAYS.has(day) && VALID_PERIODS.has(period)) {
      return `${day}${period}`;
    }
  }

  // Chinese day prefix like "週一3", "星期三N", "一 4", "五午"
  const zhMatch = cleaned.match(/^(?:星期|週|周)?([一二三四五六日天])\s*(?:第)?\s*([yz1-9nabcd午])\s*(?:節)?$/i);
  if (zhMatch) {
    const day = ZH_DAY_MAP[zhMatch[1]];
    const rawPeriod = zhMatch[2].toLowerCase();
    const period = (rawPeriod === '午' ? 'n' : rawPeriod) as PeriodCode;
    if (day && VALID_PERIODS.has(period)) {
      return `${day}${period}`;
    }
  }

  // English day prefix like "Tue 3", "Thursday n"
  const enMatch = cleaned.match(/^([A-Za-z]{3,9})\s*([yz1-9nabcd])$/i);
  if (enMatch) {
    const day = EN_DAY_MAP[enMatch[1].toLowerCase()];
    const period = enMatch[2].toLowerCase() as PeriodCode;
    if (day && VALID_PERIODS.has(period)) {
      return `${day}${period}`;
    }
  }

  return null;
}

/**
 * Deduplicate and sort NYCU slot keys by weekday then period order.
 */
export function sortSlotKeys(slots: ReadonlyArray<string>): string[] {
  const unique = new Set<string>();
  for (const s of slots) {
    const norm = normalizeSlotKey(s);
    if (norm) unique.add(norm);
  }
  return Array.from(unique).sort((a, b) => {
    const da = DAY_INDEX[a[0] as DayCode] ?? 99;
    const db = DAY_INDEX[b[0] as DayCode] ?? 99;
    if (da !== db) return da - db;
    const pa = PERIOD_INDEX[a[1] as PeriodCode] ?? 99;
    const pb = PERIOD_INDEX[b[1] as PeriodCode] ?? 99;
    return pa - pb;
  });
}

/**
 * Check whether a course conflicts with any of the user's already-enrolled occupied slots.
 */
export function hasOccupiedConflict(
  course: Pick<CourseRecord, 'slotKeys'>,
  occupiedSlots: ReadonlyArray<string>
): boolean {
  if (course.slotKeys.length === 0 || occupiedSlots.length === 0) return false;
  const blocked = new Set(occupiedSlots);
  return course.slotKeys.some((key) => blocked.has(key));
}

/**
 * Compute all free slots in the chosen weekly scope excluding already-occupied slots.
 */
export function computeAvailableSlotsFromOccupied(
  occupiedSlots: ReadonlyArray<string>,
  options?: {
    includeWeekend?: boolean;
    includeEarly?: boolean;
    includeEvening?: boolean;
  }
): string[] {
  const blocked = new Set(sortSlotKeys(occupiedSlots));
  const days: DayCode[] = options?.includeWeekend
    ? ['M', 'T', 'W', 'R', 'F', 'S', 'U']
    : ['M', 'T', 'W', 'R', 'F'];
  const periods: PeriodCode[] = [
    ...(options?.includeEarly ? (['y', 'z'] as PeriodCode[]) : []),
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
    ...(options?.includeEvening ? (['a', 'b', 'c', 'd'] as PeriodCode[]) : []),
  ];

  const available: string[] = [];
  for (const d of days) {
    for (const p of periods) {
      const key = `${d}${p}`;
      if (!blocked.has(key)) available.push(key);
    }
  }
  return available;
}

/**
 * Format slot keys concisely for display, e.g. ["M3","M4","Wn"] -> "M34, Wn"
 */
export function formatSlotKeysCompact(slots: ReadonlyArray<string>): string {
  const sorted = sortSlotKeys(slots);
  if (sorted.length === 0) return '無固定節次';
  const groups = new Map<string, string[]>();
  for (const k of sorted) {
    const day = k[0];
    const period = k[1];
    const list = groups.get(day) || [];
    list.push(period);
    groups.set(day, list);
  }
  return Array.from(groups.entries())
    .map(([day, periods]) => `${day}${periods.join('')}`)
    .join(', ');
}

/**
 * Strictly validate and normalize structured timetable extraction output (e.g. from Gemini Vision).
 * Uses deterministic parseCosTime whenever rawTime is present to prevent LLM slot drift.
 */
export function normalizeImportedTimetable(raw: unknown): ImportedTimetableResult {
  const warnings: string[] = [];
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const viewTypeRaw = typeof obj.viewType === 'string' ? obj.viewType : 'unknown';
  const viewType: ImportedTimetableResult['viewType'] =
    viewTypeRaw === 'grid' || viewTypeRaw === 'list' || viewTypeRaw === 'mixed'
      ? viewTypeRaw
      : 'unknown';

  if (Array.isArray(obj.warnings)) {
    for (const w of obj.warnings) {
      if (typeof w === 'string' && w.trim()) {
        warnings.push(w.trim().slice(0, 160));
      }
    }
  }

  const courses: ImportedCourseItem[] = [];
  const rawCourses = Array.isArray(obj.courses) ? obj.courses : [];
  rawCourses.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const item = entry as Record<string, unknown>;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : '';
    const cosIdRaw = typeof item.cosId === 'string' ? item.cosId.trim() : '';
    const cosId = /^[A-Za-z0-9]{4,12}$/.test(cosIdRaw) ? cosIdRaw : undefined;
    const rawTime = typeof item.rawTime === 'string' ? item.rawTime.trim().slice(0, 120) : '';
    const note = typeof item.note === 'string' ? item.note.trim().slice(0, 120) : undefined;

    const llmSlots: string[] = [];
    if (Array.isArray(item.slots)) {
      for (const s of item.slots) {
        if (typeof s !== 'string') continue;
        const norm = normalizeSlotKey(s);
        if (norm) llmSlots.push(norm);
        else if (s.trim()) {
          // Sometimes an LLM puts compact string like "M34" inside slots[]
          const parsedCompact = parseCosTime(s.trim()).slotKeys;
          if (parsedCompact.length > 0) llmSlots.push(...parsedCompact);
        }
      }
    }

    const parsedFromRawTime = rawTime ? parseCosTime(rawTime).slotKeys : [];
    // Prefer deterministic parseCosTime output whenever rawTime yields valid NYCU slots;
    // union only when viewType is 'grid' or 'mixed' and rawTime appears partial.
    let finalSlots: string[];
    if (parsedFromRawTime.length > 0 && llmSlots.length === 0) {
      finalSlots = sortSlotKeys(parsedFromRawTime);
    } else if (parsedFromRawTime.length > 0 && viewType === 'list') {
      finalSlots = sortSlotKeys(parsedFromRawTime);
    } else if (parsedFromRawTime.length > 0) {
      finalSlots = sortSlotKeys([...parsedFromRawTime, ...llmSlots]);
    } else {
      finalSlots = sortSlotKeys(llmSlots);
    }

    if (!name && finalSlots.length === 0 && !cosId) return;
    if (finalSlots.length === 0 && (rawTime || (Array.isArray(item.slots) && item.slots.length > 0))) {
      warnings.push(`「${name || `第 ${idx + 1} 筆`}」的節次格式無法自動解析，請手動確認。`);
    }

    courses.push({
      id: `img_${idx}_${cosId || name || 'course'}`.slice(0, 64),
      cosId,
      name: name || (cosId ? `課號 ${cosId}` : `課程 ${idx + 1}`),
      rawTime: rawTime || undefined,
      slots: finalSlots,
      note,
      source: 'image',
    });
  });

  const unscheduledCourses: Array<{ name: string; reason: string }> = [];
  if (Array.isArray(obj.unscheduledCourses)) {
    for (const u of obj.unscheduledCourses) {
      if (!u || typeof u !== 'object') continue;
      const uo = u as Record<string, unknown>;
      const uname = typeof uo.name === 'string' ? uo.name.trim().slice(0, 80) : '';
      const reason = typeof uo.reason === 'string' ? uo.reason.trim().slice(0, 120) : '無固定節次';
      if (uname) unscheduledCourses.push({ name: uname, reason });
    }
  }

  // Also include any top-level extraOccupiedSlots if detected cleanly
  const topLevelSlots: string[] = [];
  if (Array.isArray(obj.extraOccupiedSlots)) {
    for (const s of obj.extraOccupiedSlots) {
      if (typeof s === 'string') {
        const norm = normalizeSlotKey(s);
        if (norm) topLevelSlots.push(norm);
      }
    }
  }

  const allOccupiedSlots = sortSlotKeys([
    ...courses.flatMap((c) => c.slots),
    ...topLevelSlots,
  ]);

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 160)
      : `辨識到 ${courses.length} 門課程，共 ${allOccupiedSlots.length} 個已排節次。`;

  return {
    viewType,
    courses,
    unscheduledCourses,
    allOccupiedSlots,
    warnings: Array.from(new Set(warnings)),
    summary,
  };
}

/**
 * Pure deterministic parser for NYCU schedule text pasted from cos.nycu.edu.tw/#/checkcourse
 * or raw cos_time tokens like "M34-ED202[GF], T56W2, 514001".
 */
export function parsePastedTimetableText(text: string): ImportedTimetableResult {
  const cleaned = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) {
    return {
      viewType: 'unknown',
      courses: [],
      unscheduledCourses: [],
      allOccupiedSlots: [],
      warnings: ['請先貼上課程時間或課表文字。'],
      summary: '未偵測到任何課程資料。',
    };
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const courses: ImportedCourseItem[] = [];
  const timeTokenRe = /(?<=^|[\s,;|])([MTWRFSU][yz1-9nabcdYZ1-9NABCD]+(?:\s*-\s*[A-Za-z0-9\[\]()/_]+)?(?:\s*[,;]\s*[MTWRFSU][yz1-9nabcdYZ1-9NABCD]+(?:\s*-\s*[A-Za-z0-9\[\]()/_]+)?)*)(?=$|[\s,;|])/g;
  const cosIdRe = /\b(\d{6})\b/;

  lines.forEach((line, idx) => {
    const matches = Array.from(line.matchAll(timeTokenRe));
    if (matches.length === 0) return;

    const rawTimeCombined = matches.map((m) => m[1].trim()).join(',');
    const parsed = parseCosTime(rawTimeCombined);
    if (parsed.slotKeys.length === 0) return;

    const cosIdMatch = line.match(cosIdRe);
    const cosId = cosIdMatch ? cosIdMatch[1] : undefined;

    // Derive a clean label by removing time tokens, cosId, and table delimiters
    let label = line;
    for (const m of matches) {
      label = label.replace(m[1], ' ');
    }
    if (cosId) label = label.replace(cosId, ' ');
    label = label
      .replace(/[\t|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);

    courses.push({
      id: `txt_${idx}_${cosId || parsed.slotKeys.join('')}`.slice(0, 64),
      cosId,
      name: label || (cosId ? `課號 ${cosId}` : `已排時段 ${formatSlotKeysCompact(parsed.slotKeys)}`),
      rawTime: rawTimeCombined,
      slots: sortSlotKeys(parsed.slotKeys),
      source: 'text',
    });
  });

  const allOccupiedSlots = sortSlotKeys(courses.flatMap((c) => c.slots));
  const warnings: string[] = [];
  if (courses.length === 0) {
    warnings.push('未偵測到 NYCU 時間代碼（如 M34、T56W2、R78n-ED202[GF]）。');
  }

  return {
    viewType: 'list',
    courses,
    unscheduledCourses: [],
    allOccupiedSlots,
    warnings,
    summary: `從文字解析出 ${courses.length} 筆時段，共 ${allOccupiedSlots.length} 個已排節次。`,
  };
}

// --- Department & Grade Eligibility Restriction Parser ---

const DEPT_ALIAS_GROUPS: ReadonlyArray<readonly string[]> = [
  ['資工', '資訊工程', '資訊科學', 'cs'],
  ['電機', '電機工程', 'ece'],
  ['電物', '電子物理'],
  ['光電', '光電工程'],
  ['材料', '材料科學'],
  ['機械', '機械工程'],
  ['土木', '土木工程'],
  ['中醫', '中醫學'],
  ['醫學', '醫學系'],
  ['牙醫', '牙醫學'],
  ['藥學', '藥學系'],
  ['生科', '生命科學'],
  ['生技', '生物科技'],
  ['醫工', '生物醫學工程', '生醫工程'],
  ['人社', '人文社會'],
  ['外文', '外國語文'],
  ['傳科', '傳播與科技'],
  ['建築', '建築學'],
  ['工工', '工管', '工業工程與管理', '工業工程'],
  ['管科', '管理科學'],
  ['運管', '運輸與物流管理', '運輸物流'],
  ['資財', '資訊管理與財務金融'],
  ['應化', '應用化學'],
  ['應數', '應用數學'],
  ['百川', '百川學士'],
  ['數位醫療', '數位醫療學士'],
  ['管理學院', '管院'],
  ['資訊學院', '資院'],
  ['工學院'],
  ['理學院'],
  ['電機學院'],
  ['人社院'],
  ['生科院'],
];

const ALL_UNDERGRAD_GRADES: StudentGrade[] = ['u1', 'u2', 'u3', 'u4'];
const GRADE_ORDER: StudentGrade[] = ['u1', 'u2', 'u3', 'u4', 'master', 'phd'];

function normalizeDeptStem(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/學士學位學程|學士班|碩士班|博士班|研究所|學系|學程|系所|同學|學生|系|所/g, '')
    .trim();
}

function deptTokenMatchesUser(token: string, userDept: string): boolean {
  const normToken = normalizeDeptStem(token);
  const normUser = normalizeDeptStem(userDept);
  if (!normToken || !normUser) return false;
  if (normUser === normToken || normUser.includes(normToken) || normToken.includes(normUser)) {
    return true;
  }
  for (const group of DEPT_ALIAS_GROUPS) {
    const tokenInGroup = group.some(
      (alias) => normToken.includes(alias) || alias.includes(normToken)
    );
    const userInGroup = group.some(
      (alias) => normUser.includes(alias) || alias.includes(normUser)
    );
    if (tokenInGroup && userInGroup) return true;
  }
  return false;
}

function extractDeptTokens(clause: string): string[] {
  const cleaned = clause
    .replace(/相關科系|相關系所|相關學系|的同學|學生|同學|選修|選課|修讀|修習|為限|優先|班|等/g, '')
    .trim();
  const tokens: string[] = [];
  const rawParts = cleaned
    .split(/[、,，及和與/／]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of rawParts) {
    const trimmed = part
      .replace(/^(?:限|僅限|僅開放|只開放|只限|本課程|本系|外系|非|不接受|擋修)/, '')
      .replace(/(?:大[一二三四]|[一二三四1-4]年級)(?:以上|以下|學生|同學)?.*$/, '')
      .replace(/(?:碩士|博士|碩班|博班|碩|博)(?:一|二|三|四|1|2|3|4)?(?:年級)?.*$/, '')
      .trim();
    if (!trimmed) continue;
    if (/開放|加退選|外系|他系|跨系|初選|加簽|重複|科目|以上|以下|修課|免修|停修|退選/.test(trimmed)) {
      continue;
    }
    // Match known department/institute endings or short aliases
    const hasDeptSuffix = /(?:系|所|學院|學程|組)$/.test(trimmed);
    const knownAlias = DEPT_ALIAS_GROUPS.some((g) =>
      g.some((a) => trimmed.toLowerCase().includes(a))
    );
    if ((hasDeptSuffix || knownAlias) && trimmed.length >= 2 && trimmed.length <= 20) {
      tokens.push(trimmed);
    }
  }
  return Array.from(new Set(tokens));
}

function parseZhGradeNum(ch: string): number | null {
  switch (ch) {
    case '一':
    case '1':
      return 1;
    case '二':
    case '2':
      return 2;
    case '三':
    case '3':
      return 3;
    case '四':
    case '4':
      return 4;
    default:
      return null;
  }
}

function parseGradeClause(text: string): StudentGrade[] {
  const found = new Set<StudentGrade>();

  // Only inspect explicit restriction contexts (never "上限", "時限", "無限", "優先")
  const gradeCtxRe =
    /(?:僅限|只限|僅開放|只開放|(?<![上時年無不期受局有容權])限)[^。;\n]{0,36}/g;
  const matches = Array.from(text.matchAll(gradeCtxRe))
    .map((m) => m[0].replace(/[,，][^,，]*優先.*$/, '').trim())
    .filter((ctx) => ctx && !/^\s*(?:限|僅)?\s*(?:人數)?上限|優先$/.test(ctx));
  if (matches.length === 0) return [];

  for (const ctx of matches) {
    if (/優先/.test(ctx)) continue;
    // Master / PhD explicit restrictions
    const mentionsMaster = /碩士|碩班|碩一|碩二|研究生|研究所/.test(ctx);
    const mentionsPhd = /博士|博班|博一|博二|研究生|研究所/.test(ctx);
    if (mentionsMaster) found.add('master');
    if (mentionsPhd) found.add('phd');

    // "限2至3年級" / "限2-3年級" / "限1~2年級"
    const rangeMatch = ctx.match(/([一二三四1-4])\s*(?:至|到|~|～|-|－)\s*([一二三四1-4])\s*年級/);
    if (rangeMatch) {
      const start = parseZhGradeNum(rangeMatch[1]);
      const end = parseZhGradeNum(rangeMatch[2]);
      if (start && end && start <= end) {
        for (let g = start; g <= end; g++) {
          found.add(`u${g}` as StudentGrade);
        }
        continue;
      }
    }

    // "限大三以上" / "限三年級以上"
    const aboveMatch = ctx.match(/(?:大|(?<![碩博]))([一二三四1-4])(?:年級)?以上/);
    if (aboveMatch) {
      const start = parseZhGradeNum(aboveMatch[1]);
      if (start) {
        for (let g = start; g <= 4; g++) {
          found.add(`u${g}` as StudentGrade);
        }
        if (/含碩|含研究|及碩|及研究|碩博/.test(ctx)) {
          found.add('master');
          found.add('phd');
        }
        continue;
      }
    }

    // "限大一" / "限大一、大二" / "限大學部" (do not match undergrad years when context is purely graduate-level)
    const isGradOnlyCtx =
      (mentionsMaster || mentionsPhd) && !/大學部|學士|大[一二三四]/.test(ctx);
    if (!isGradOnlyCtx) {
      if (/大一|一年級/.test(ctx) && !/碩一|博一/.test(ctx)) found.add('u1');
      if (/大二|二年級/.test(ctx) && !/碩二|博二/.test(ctx)) found.add('u2');
      if (/大三|三年級/.test(ctx) && !/碩三|博三/.test(ctx)) found.add('u3');
      if (/大四|四年級/.test(ctx) && !/碩四|博四/.test(ctx)) found.add('u4');
    }
    if (
      /大學部|學士班/.test(ctx) &&
      !found.has('u1') &&
      !found.has('u2') &&
      !found.has('u3') &&
      !found.has('u4')
    ) {
      for (const g of ALL_UNDERGRAD_GRADES) found.add(g);
    }
  }

  return GRADE_ORDER.filter((g) => found.has(g));
}

const GRADE_SHORT_LABEL: Record<StudentGrade, string> = {
  u1: '大一',
  u2: '大二',
  u3: '大三',
  u4: '大四',
  master: '碩士',
  phd: '博士',
};

/**
 * Deterministically parse department and grade eligibility restrictions from NYCU course memo/brief.
 * Distinguishes hard restrictions ("限"/"僅開放"/"不接受"/"擋修") from soft priority ("優先").
 */
export function parseCourseRestrictions(
  course: Pick<CourseRecord, 'depCname' | 'memo' | 'brief'>
): CourseRestrictionInfo {
  const combined = `${course.memo || ''}\n${course.brief || ''}`.trim();
  if (!combined) {
    return { allowedDepts: [], excludedDepts: [], allowedGrades: [], summaryTags: [] };
  }

  const allowedDepts: string[] = [];
  const excludedDepts: string[] = [];
  const summaryTags: string[] = [];

  // 1. Self-department restriction: "限本系" / "限本系學生選修"
  if (/(?:僅限|只限|僅開放|(?<![上時年無不期受局有容權])限)本系(?:學生|同學)?(?:選修|選課|修讀|修習)?/.test(combined)) {
    allowedDepts.push(course.depCname);
    summaryTags.push(`限本系(${course.depCname})`);
  }

  // 2. Inverse restriction: "限非電機、資工相關科系選修"
  const nonDeptRe = /(?<![上時年無不期受局有容權])限非([^。;\n]{2,40}?)(?:相關)?(?:科系|系所|學系|學生|同學|選修|選課)/g;
  for (const m of combined.matchAll(nonDeptRe)) {
    const tokens = extractDeptTokens(m[1]);
    excludedDepts.push(...tokens);
    if (tokens.length > 0) summaryTags.push(`排除${tokens.join('、')}`);
  }

  // 3. Explicit rejection: "不接受生科系同學修讀" / "擋修已有重複科目之學系：..."
  const rejectRe =
    /(?:不接受|不得修讀|不得選修)([^。;\n]{2,45}?)(?:同學|學生)?(?:修讀|選修|選課|$)/g;
  for (const m of combined.matchAll(rejectRe)) {
    const tokens = extractDeptTokens(m[1]);
    excludedDepts.push(...tokens);
    if (tokens.length > 0) summaryTags.push(`不開放${tokens.join('、')}`);
  }
  const blockListRe = /擋修[^:：\n]{0,16}[:：]([^。;\n]{2,120})/g;
  for (const m of combined.matchAll(blockListRe)) {
    const tokens = extractDeptTokens(m[1]);
    excludedDepts.push(...tokens);
    if (tokens.length > 0) summaryTags.push(`擋修${tokens.length}系`);
  }

  // 4. Allowed specific departments: "初選階段限中醫系學生選修", "限人社系大三以上選修"
  // Skip "上限", "限20人", "限非...", "限本系", "優先" clauses
  const allowRe = /(?:初選[^。;\n]{0,8})?(?:僅限|只限|僅開放|只開放|(?<![上時年無不期受局有容權])限)([^。;\n]{2,40})/g;
  for (const m of combined.matchAll(allowRe)) {
    const rawClause = m[1].trim();
    // Truncate before soft priority / add-drop notes so "人數上限20人，跨域學程學生優先" never matches
    const clause = rawClause.replace(/[,，][^,，]*(?:優先|加退選|開放外系).*$/, '').trim();
    if (!clause || /優先/.test(clause)) continue;
    if (/^(?:非|本系|為?\d+\s*人|大[一二三四]|大學部|碩|博|[一二三四1-4]\s*(?:至|到|~|-|年級)|主修)/.test(clause)) {
      continue;
    }
    const tokens = extractDeptTokens(clause);
    // Filter out tokens already captured as excluded
    const cleanAllowed = tokens.filter((t) => !excludedDepts.includes(t));
    if (cleanAllowed.length > 0 && /選修|選課|修讀|修習|學生|同學|大[一二三四]|年級|系|所/.test(clause)) {
      allowedDepts.push(...cleanAllowed);
      summaryTags.push(`限${cleanAllowed.slice(0, 3).join('、')}`);
    }
  }

  // 5. Grade / degree restrictions
  const allowedGrades = parseGradeClause(combined);
  if (allowedGrades.length > 0) {
    summaryTags.push(`限${allowedGrades.map((g) => GRADE_SHORT_LABEL[g]).join('/')}`);
  }

  return {
    allowedDepts: Array.from(new Set(allowedDepts)),
    excludedDepts: Array.from(new Set(excludedDepts)),
    allowedGrades,
    summaryTags: Array.from(new Set(summaryTags)),
  };
}

/**
 * Determine whether a student with given department and grade is eligible to take the course.
 */
export function isEligibleForStudent(
  course: Pick<CourseRecord, 'depCname' | 'memo' | 'brief'>,
  studentDepartment: string,
  studentGrade: StudentGrade | ''
): boolean {
  const dept = (studentDepartment || '').trim();
  const grade = studentGrade || '';
  if (!dept && !grade) return true;

  const info = parseCourseRestrictions(course);

  if (dept) {
    // If explicitly excluded for this department (e.g. "不接受生科系" or "限非電機、資工")
    if (info.excludedDepts.some((t) => deptTokenMatchesUser(t, dept))) {
      return false;
    }
    // If restricted to specific department(s) and student's department isn't one of them
    if (
      info.allowedDepts.length > 0 &&
      !info.allowedDepts.some((t) => deptTokenMatchesUser(t, dept))
    ) {
      return false;
    }
  }

  if (grade && info.allowedGrades.length > 0) {
    if (!info.allowedGrades.includes(grade)) {
      return false;
    }
  }

  return true;
}


