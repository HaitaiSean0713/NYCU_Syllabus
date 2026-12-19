import type {
  CampusCode,
  CourseAttribute,
  CourseRecord,
  DayCode,
  FilterState,
  GradingCategory,
  GradingItem,
  OnlineMode,
  ParsedGrading,
  PeriodCode,
  ScheduleSegment,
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
  /^(?:總計|合計|總分|總成績|總評|總共|共計?|滿分|評分總計|total|grand total|sum|overall)$/i;

const PROSE_SUB_LABEL_RE =
  /^(?:每次佔?|各佔?|每週佔?|每篇佔?|每份佔?|每個佔?|每題佔?|每次|其中|內含|包含|for each|each|per|of which)$/i;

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
  const cleaned = decodeHtmlEntities(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/％/g, '%')
    .replace(/：/g, ':')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/；/g, ';')
    .replace(/＆/g, '&')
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

  const hasMultiPartCourse =
    /part\s*(?:one|two|1|2)\s*[:：]|第一部分.*第二部分|兩門課/i.test(cleaned);

  // Split by newlines, semicolons, commas, periods, or '&' (when separating two % clauses) outside parentheses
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

  // Expand segments containing " & " or top-level "、" where multiple sides carry a '%'
  // (e.g. "Midterm (50%) & Final (50%)" or "作業30%、期中測驗20%")
  // Never split inside parentheses or after a top-level item like "3. 課中活動 50%：...、..."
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

  const expandedSegments: string[] = [];
  for (const seg of rawSegments) {
    let parts = [seg];
    if (seg.includes('&')) {
      const ampParts = splitAtTopLevel(seg, '&');
      if (ampParts.length >= 2 && ampParts.filter((p) => p.includes('%')).length >= 2) {
        parts = ampParts;
      }
    }
    for (const part of parts) {
      const isItemWithDescription =
        /^(?:\d+[.、)）]\s*|[一二三四五六七八九十]+[、.．]\s*|[-*•●▪◦‣·—–]\s*)?[^:%()]{1,30}\s*\d{1,3}(?:\.\d+)?\s*%\s*:/.test(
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

  const candidates: RawGradingCandidate[] = [];

  for (const seg of expandedSegments) {
    if (!seg.includes('%')) continue;

    // Detect whether this segment is a standalone header line like "展演 100%:" or "Exams (70%):"
    const hasTrailingColon = /[:：]\s*$/.test(seg);

    // Strip common prefixes and numbering/bullets
    let work = seg
      .replace(/^(評分比例|評量方式|評量方法|成績計算|配分方式|成績評量|grading|evaluation|score)\s*[:：]?\s*/i, '')
      .replace(/^(?:\(\s*[ivxlcdm]+\s*\)\s*|\(\s*\d+\s*\)\s*|\d+[.、)）]\s*|[一二三四五六七八九十]+[、.．]\s*|[-*•●▪◦‣·—–]\s*)+/i, '')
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

    // Standard "Label: 30%" or "Label (details): 30%" or "Label (30%)" or "Label 30%"
    const primaryMatch =
      work.match(/^([^:%]{1,55}?)\s*[:：]\s*(\d{1,3}(?:\.\d+)?)\s*%/) ||
      work.match(/^([^:%()]{1,45}?)\s*\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)/) ||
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
        )
      ) {
        items = cjkItems;
      }
    }
  }

  // Pass 4: Remove parent/group headers whose following contiguous children sum to the header's percent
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

  // Pass 5: Umbrella 100% fallback — if a single 100% item exists and all other items sum to ~100%
  if (!hasMultiPartCourse && sumPercents(items) > 105) {
    const idx100 = items.findIndex((it) => Math.abs(it.percent - 100) <= 0.5);
    if (idx100 !== -1) {
      const rest = items.filter((_, idx) => idx !== idx100);
      if (rest.length >= 2 && isNearHundred(sumPercents(rest))) {
        items = rest;
      }
    }
  }

  // Pass 6: Same-language repeated rubric (summary line followed by repeated detailed paragraphs, e.g. 200%)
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
