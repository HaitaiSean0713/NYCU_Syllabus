import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAvailableSlotsFromOccupied,
  detectOnlineMode,
  filterCourses,
  findTimeConflicts,
  formatSlotKeysCompact,
  hasOccupiedConflict,
  invertSelection,
  isEligibleForStudent,
  matchesSchedule,
  normalizeImportedTimetable,
  normalizeSlotKey,
  parseCosTime,
  parseCourseRestrictions,
  parseGradingScore,
  parsePastedTimetableText,
  sortSlotKeys,
} from './parser';
import { INITIAL_FILTERS, type CourseRecord } from './types';

function makeCourse(overrides: Partial<CourseRecord>): CourseRecord {
  return {
    key: '1151_100001',
    acy: '115',
    sem: '1',
    cosId: '100001',
    cosCode: 'CS1001',
    cosName: '測試課程',
    cosEngName: 'Test Course',
    depId: 'CS',
    depCname: '資訊工程學系',
    depEname: 'Dept of CS',
    degree: '1',
    depType: 'U',
    cosType: '選修',
    cosTypeE: 'Elective',
    credit: 3,
    hours: 3,
    numLimit: '60',
    regNum: '40',
    teachers: ['王小明'],
    teacherRaw: '王小明',
    cosTimeRaw: 'M34-EC114[GF]',
    slots: [
      { day: 'M', period: '3', key: 'M3' },
      { day: 'M', period: '4', key: 'M4' },
    ],
    slotKeys: ['M3', 'M4'],
    segments: [],
    rooms: ['EC114[GF]'],
    campuses: ['GF'],
    onlineMode: 'in_person',
    onlineReason: '',
    brief: '',
    memo: '',
    attributes: [],
    attributeTypes: [],
    outlineType: 'data',
    officialUrl: 'https://timetable.nycu.edu.tw/',
    syllabus: {
      status: 'loaded',
      rawExamScore: '作業 40%、專題報告 60%',
      parsedGrading: parseGradingScore('作業 40%、專題報告 60%'),
      outlineSnippet: '',
      teachMethod: '',
      prerequisite: '',
      aiCompetencies: '',
    },
    ...overrides,
  };
}

test('parseCosTime handles multi-day segments, lunch period n, and campuses', () => {
  const res = parseCosTime('Wn56-HA109[GF],R7-YT003[YM]');
  assert.deepEqual(res.slotKeys, ['Wn', 'W5', 'W6', 'R7']);
  assert.deepEqual(res.campuses, ['GF', 'YM']);
  assert.deepEqual(res.rooms, ['HA109[GF]', 'YT003[YM]']);
});

test('parseCosTime handles courses with no room code', () => {
  const res = parseCosTime('M34W2-');
  assert.deepEqual(res.slotKeys, ['M3', 'M4', 'W2']);
  assert.deepEqual(res.campuses, []);
  assert.deepEqual(res.rooms, []);
});

test('detectOnlineMode distinguishes sync, async, hybrid, and in_person', () => {
  assert.equal(
    detectOnlineMode({
      attributes: [],
      memo: '同步遠距課程',
      brief: '',
      cosName: '尼采慢慢讀',
      cosEngName: '',
      rooms: [],
    }).onlineMode,
    'sync_online'
  );
  assert.equal(
    detectOnlineMode({
      attributes: [{ type: '4', name: '遠距', enName: 'Distance', geCategory: '' }],
      memo: '預錄影片非同步教學',
      brief: '',
      cosName: '基礎概論',
      cosEngName: '',
      rooms: [],
    }).onlineMode,
    'async_online'
  );
  assert.equal(
    detectOnlineMode({
      attributes: [{ type: '4', name: '遠距', enName: 'Distance', geCategory: '' }],
      memo: '隔週實體與線上混成',
      brief: '',
      cosName: '導論',
      cosEngName: '',
      rooms: ['ED101[GF]'],
    }).onlineMode,
    'hybrid'
  );
  assert.equal(
    detectOnlineMode({
      attributes: [],
      memo: '限本系',
      brief: '',
      cosName: '資料結構',
      cosEngName: '',
      rooms: ['EC114[GF]'],
    }).onlineMode,
    'in_person'
  );
});

test('parseGradingScore parses Chinese and English NYCU syllabus grading texts', () => {
  const g1 = parseGradingScore('期末筆試:100%');
  assert.equal(g1.hasNumericBreakdown, true);
  assert.equal(g1.examTotal, 100);
  assert.equal(g1.noExamDetected, false);

  const g2 = parseGradingScore('評分比例:課程參與 40%，期末作品 60%。');
  assert.equal(g2.categoryTotals.attendance, 40);
  assert.equal(g2.categoryTotals.report, 60);
  assert.equal(g2.examTotal, 0);
  assert.equal(g2.noExamDetected, true);

  const g3 = parseGradingScore(
    'Homework: 10% \nMidterm 1 ＆ 2: 30% each (10 extra pts)\nFinal: 30%'
  );
  assert.equal(g3.categoryTotals.homework, 10);
  assert.equal(g3.examTotal, 90);
  assert.equal(g3.totalPercent, 100);

  const g4 = parseGradingScore('學生參與課程程度(30%)\n課堂問卷(30%)\n分組專題報告(40%)');
  assert.equal(g4.categoryTotals.attendance, 60);
  assert.equal(g4.categoryTotals.report, 40);
  assert.equal(g4.noExamDetected, true);

  const g5 = parseGradingScore(
    '1. 課堂作業（30%）：需依進度完成。\n2. 期中發表（25%）：口頭報告。\n3. 課堂討論（10%）：參與討論。\n4. 期末發表（25%）：實體模型。\n5. 學期作品集（10%）：電子作品集。'
  );
  assert.equal(g5.totalPercent, 100);
  assert.equal(g5.examTotal, 0);
  assert.equal(g5.noExamDetected, true);

  const g6 = parseGradingScore(
    '· Two assignments: 20%\n· One short presentation: 10%\n· One project: 25%\n· One exam: 35%\n· Class participation (in or after class): 10%'
  );
  assert.equal(g6.totalPercent, 100);
  assert.equal(g6.categoryTotals.attendance, 10);
  assert.equal(g6.categoryTotals.homework, 20);
  assert.equal(g6.categoryTotals.report, 35);
  assert.equal(g6.categoryTotals.exam, 35);

  const g7 = parseGradingScore(
    '● 作業30%\n● 期中報告20%\n● 期末提案10%\n● 期末報告20%\n● 期末展示20%'
  );
  assert.equal(g7.totalPercent, 100);
  assert.equal(g7.categoryTotals.homework, 30);
  assert.equal(g7.categoryTotals.report, 70);
  assert.equal(g7.noExamDetected, true);
});

test('parseGradingScore deduplicates parent headers like user screenshot (展演 100% -> 30% + 70%)', () => {
  const screenshotText = `學期作業、考試、評量：
本課程不考試、不做進度報告，以期中、期末兩個實作專題評量，分數以小組成果計。

展演 100%：
期中專題 30%（第 5–6 週）：基礎迷宮挑戰。車輛自主通過教師設計之基礎迷宮得 70 分，其餘 30 分綜合嘗試次數與完成時間排名給分；未通過者由教師斟酌給分。

期末專題 70%（第 8 週）：迷宮攻防賽。（1）基礎分 70 分：自己的車輛須先通過自己的迷宮，才得進行攻他組迷宮。（2）排名分 30 分。`;

  const parsed = parseGradingScore(screenshotText);
  assert.equal(parsed.totalPercent, 100);
  assert.equal(parsed.examTotal, 0);
  assert.equal(parsed.noExamDetected, true);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.categoryTotals.report, 100);
});

test('parseGradingScore handles nested subtotal, summary total, bilingual repeat, prose sub-item, and bonus lines', () => {
  // Nested subtotal: 期末專題 40% = 期末專題 30% + 互評 10%
  const nested = parseGradingScore(
    '1.各單元的課前/課中/課後課堂學習單 25%\n2. 課堂參與 30%\n3. 期末專題 40%\n期末專題 30%，組間互評、組內互評、自評 10%\n4. 學習回顧與省思 5%'
  );
  assert.equal(nested.totalPercent, 100);

  // Summary total line: 共100% / 合計 100%
  const withTotal = parseGradingScore(
    '單元講義作業30%、期中實作測驗一項20%；\n期末作品成績一項作品30%、課堂實作與討論20%，共100%'
  );
  assert.equal(withTotal.totalPercent, 100);

  // Bilingual duplicate (with HTML entity &amp;)
  const bilingual = parseGradingScore(
    'Midterm take-home exam (50%) &amp; Final oral presentation (50%)\n\n期中在家作業考試 (50%) &amp; 期末口說報告 (50%)'
  );
  assert.equal(bilingual.totalPercent, 100);
  assert.equal(bilingual.items.length, 2);

  // Paired bilingual duplicate (alternating ZH/EN)
  const pairedBilingual = parseGradingScore(
    '(1) 出席和參與: 30%\nAttendance and participation: 30%\n(2) 老師學生個別討論: 70%\nTeacher-student one-on-one discussion: 70%'
  );
  assert.equal(pairedBilingual.totalPercent, 100);
  assert.equal(pairedBilingual.items.length, 2);

  // Bonus adjustment line
  const withBonus = parseGradingScore('期中考50%\n期末考50%\n出席與問答 加減10%');
  assert.equal(withBonus.totalPercent, 100);
  assert.equal(withBonus.examTotal, 100);

  // Prose sub-mention ("每次佔10%")
  const withProseSub = parseGradingScore(
    '課程評量如下：\n(1)出席（15%）：點名。\n(2)課堂參與（30%）：閱讀。\n(3)演講心得（20%）：安排兩次演講，每次佔10%。\n(4)期末考試（35%）：開書考。'
  );
  assert.equal(withProseSub.totalPercent, 100);

  // Summary line + repeated same-language details
  const sameLangRepeat = parseGradingScore(
    '上課參與及課堂討論(20%)，學期報告(25%)，期中考試(30%)，分組報告(25%)\n\n課堂參與及課堂討論 (20%)：說明\n學期報告 (25%)：說明\n期中考試 (30%)：說明\n分組報告 (25%)：說明'
  );
  assert.equal(sameLangRepeat.totalPercent, 100);
  assert.equal(sameLangRepeat.items.length, 4);

  // Coupled multi-part course (Part One 100% + Part Two 100% stays 200%)
  const multiPart = parseGradingScore(
    'Part One: Deep Learning (3 credits)\n(i) 4 Labs: 80%\n(ii) Final exam: 20%\n\nPart Two: Deep Learning Labs (3 credits)\n(i) 4 Labs: 50%\n(ii) Paper presentation: 25%\n(iii) Final project: 25%'
  );
  assert.equal(multiPart.totalPercent, 200);

  // Post-colon description with 、 and bonus line (561016)
  const postColon = parseGradingScore(
    '1. 作業 30%：課前或課後作業30%(每場3分)\n2. 課堂參與 20%：出席20%(每場2分)\n3. 課中活動 50%：課中提問30%(每場1-3分）、期中討論7%、期末討論+回顧與省思13%\n4. 加分 3%：志工、期末加分題'
  );
  assert.equal(postColon.totalPercent, 100);

  // Parenthetical sub-rubric breakdown (514001)
  const subRubric = parseGradingScore(
    '•\t感官與技術小作業 (共 3 次)：30% （每次各 10%，著重於概念轉譯）\n•\t期中個人專案：30% （包含概念創新性 10%、技術實現度 10%、互動行為邏輯清晰度 10%）\n•\t期末整合專案：40% （包含跨域整合 10%、體驗設計深度 15%、外觀機構與結構精緻度 15%）'
  );
  assert.equal(subRubric.totalPercent, 100);
});

test('matchesSchedule checks exact subset vs overlap', () => {
  assert.equal(matchesSchedule({ slotKeys: ['M3', 'M4'] }, ['M3', 'M4', 'W1'], 'subset', false), true);
  assert.equal(matchesSchedule({ slotKeys: ['M3', 'M4'] }, ['M3'], 'subset', false), false);
  assert.equal(matchesSchedule({ slotKeys: ['M3', 'M4'] }, ['M3'], 'overlap', false), true);
  assert.equal(matchesSchedule({ slotKeys: [] }, ['M3'], 'subset', true), true);
  assert.equal(matchesSchedule({ slotKeys: [] }, ['M3'], 'subset', false), false);
});

test('filterCourses supports inverted exclude mode for departments and teachers', () => {
  const c1 = makeCourse({ key: '1', cosId: '1', depCname: '資訊工程學系', teachers: ['王小明'] });
  const c2 = makeCourse({ key: '2', cosId: '2', depCname: '醫學系', teachers: ['李大華'] });
  const c3 = makeCourse({ key: '3', cosId: '3', depCname: '光電工程學系', teachers: ['陳美麗', '王小明'] });

  const excludeDep = filterCourses([c1, c2, c3], {
    ...INITIAL_FILTERS,
    departmentMode: 'exclude',
    departments: ['醫學系'],
  });
  assert.deepEqual(excludeDep.map((c) => c.cosId), ['1', '3']);

  const excludeTeacher = filterCourses([c1, c2, c3], {
    ...INITIAL_FILTERS,
    teacherMode: 'exclude',
    teachers: ['王小明'],
  });
  assert.deepEqual(excludeTeacher.map((c) => c.cosId), ['2']);
});

test('filterCourses retains courses without syllabus when includeMissingSyllabus is enabled', () => {
  const withExam = makeCourse({
    key: '1',
    cosId: '1',
    syllabus: {
      status: 'loaded',
      rawExamScore: '期中考 50%、期末考 50%',
      parsedGrading: parseGradingScore('期中考 50%、期末考 50%'),
      outlineSnippet: '',
      teachMethod: '',
      prerequisite: '',
      aiCompetencies: '',
    },
  });
  const missing = makeCourse({
    key: '2',
    cosId: '2',
    outlineType: 'none',
    syllabus: {
      status: 'missing',
      rawExamScore: '',
      parsedGrading: null,
      outlineSnippet: '',
      teachMethod: '',
      prerequisite: '',
      aiCompetencies: '',
    },
  });
  const noExam = makeCourse({ key: '3', cosId: '3' });

  const kept = filterCourses([withExam, missing, noExam], {
    ...INITIAL_FILTERS,
    noExamOnly: true,
    includeMissingSyllabus: true,
  });
  assert.deepEqual(kept.map((c) => c.cosId), ['2', '3']);

  const strict = filterCourses([withExam, missing, noExam], {
    ...INITIAL_FILTERS,
    noExamOnly: true,
    includeMissingSyllabus: false,
  });
  assert.deepEqual(strict.map((c) => c.cosId), ['3']);
});

test('invertSelection and findTimeConflicts work accurately', () => {
  assert.deepEqual(invertSelection(['a', 'c'], ['a', 'b', 'c', 'd']), ['b', 'd']);
  const conflicts = findTimeConflicts([
    { key: '1', slotKeys: ['M3', 'M4'] },
    { key: '2', slotKeys: ['M4', 'M5'] },
    { key: '3', slotKeys: ['T1', 'T2'] },
  ]);
  assert.deepEqual(Array.from(conflicts).sort(), ['1', '2']);
});

test('normalizeSlotKey and sortSlotKeys handle case, Chinese labels, noon n, and evening codes', () => {
  assert.equal(normalizeSlotKey('m3'), 'M3');
  assert.equal(normalizeSlotKey('WN'), 'Wn');
  assert.equal(normalizeSlotKey('週一4'), 'M4');
  assert.equal(normalizeSlotKey('星期五午'), 'Fn');
  assert.equal(normalizeSlotKey('Tue a'), 'Ta');
  assert.equal(normalizeSlotKey('invalid'), null);
  assert.deepEqual(sortSlotKeys(['Ra', 'M4', 'm3', 'Wn', 'M3']), ['M3', 'M4', 'Wn', 'Ra']);
  assert.equal(formatSlotKeysCompact(['M3', 'M4', 'Wn']), 'M34, Wn');
});

test('computeAvailableSlotsFromOccupied excludes occupied slots cleanly', () => {
  const free = computeAvailableSlotsFromOccupied(['M3', 'M4', 'Wn']);
  assert.equal(free.length, 5 * 10 - 3);
  assert.equal(free.includes('M3'), false);
  assert.equal(free.includes('M4'), false);
  assert.equal(free.includes('Wn'), false);
  assert.equal(free.includes('M2'), true);
});

test('normalizeImportedTimetable validates vision JSON and prefers deterministic rawTime parsing', () => {
  const res = normalizeImportedTimetable({
    viewType: 'list',
    courses: [
      {
        cosId: '514001',
        name: '基本設計進階A',
        rawTime: 'T567-ED202[GF]',
        slots: ['T5'], // LLM missed 6 and 7, deterministic rawTime fixes it!
      },
      {
        name: '專題討論',
        slots: ['週四n', 'Ra', 'BAD'],
      },
    ],
    unscheduledCourses: [{ name: '論文研討', reason: '無固定時間' }],
    warnings: [],
  });
  assert.deepEqual(res.courses[0].slots, ['T5', 'T6', 'T7']);
  assert.deepEqual(res.courses[1].slots, ['Rn', 'Ra']);
  assert.deepEqual(res.allOccupiedSlots, ['T5', 'T6', 'T7', 'Rn', 'Ra']);
  assert.equal(res.unscheduledCourses.length, 1);
});

test('parsePastedTimetableText extracts NYCU cos_time tokens and course IDs', () => {
  const text = `
514001 微積分甲 M34-ED202[GF]
計算機概論 T56 W2
R78n-EC114[GF]
  `;
  const parsed = parsePastedTimetableText(text);
  assert.equal(parsed.courses.length, 3);
  assert.equal(parsed.courses[0].cosId, '514001');
  assert.deepEqual(parsed.courses[0].slots, ['M3', 'M4']);
  assert.deepEqual(parsed.courses[1].slots, ['T5', 'T6', 'W2']);
  assert.deepEqual(parsed.courses[2].slots, ['Rn', 'R7', 'R8']);
  assert.deepEqual(parsed.allOccupiedSlots, ['M3', 'M4', 'T5', 'T6', 'W2', 'Rn', 'R7', 'R8']);
});

test('filterCourses excludes any course colliding with occupiedSlots when enabled', () => {
  const conflictCourse = makeCourse({ key: '1', cosId: '1', slotKeys: ['M3', 'M4'] });
  const safeCourse = makeCourse({ key: '2', cosId: '2', slotKeys: ['T1', 'T2'] });
  const asyncCourse = makeCourse({ key: '3', cosId: '3', slotKeys: [] });

  assert.equal(hasOccupiedConflict(conflictCourse, ['M4']), true);
  assert.equal(hasOccupiedConflict(safeCourse, ['M4']), false);
  assert.equal(hasOccupiedConflict(asyncCourse, ['M4']), false);

  const filtered = filterCourses([conflictCourse, safeCourse, asyncCourse], {
    ...INITIAL_FILTERS,
    occupiedSlots: ['M4'],
    excludeOccupiedSlots: true,
  });
  assert.deepEqual(filtered.map((c) => c.cosId), ['2', '3']);

  const unfiltered = filterCourses([conflictCourse, safeCourse, asyncCourse], {
    ...INITIAL_FILTERS,
    occupiedSlots: ['M4'],
    excludeOccupiedSlots: false,
  });
  assert.deepEqual(unfiltered.map((c) => c.cosId), ['1', '2', '3']);
});

test('parseGradingScore handles Turn 8 regressions (inline commas, ZH/EN concat, nested colon, + split, multi-unit, full-width)', () => {
  // 1151/561055 inline comma-detached percentages
  const c561055 = parseGradingScore(
    '1、課堂參與及討論20%。2、口頭報告25%。3、散文或詩作賞析兩篇,共20%。4、期中小說評述15%。5、期末讀書報告一篇,3600字以上,20%。'
  );
  assert.equal(c561055.totalPercent, 100);
  assert.equal(c561055.noExamDetected, true);

  // Full-width ASCII digits/colons and pure ':100%' must not lose label
  const fullWidthSingle = parseGradingScore('期末考：１００％');
  assert.equal(fullWidthSingle.totalPercent, 100);
  assert.equal(fullWidthSingle.examTotal, 100);

  // Concatenated ZH -> EN bilingual repeat (131401)
  const concatBi = parseGradingScore(
    '課堂參與(30%)期末報告(70%)Class participation (30%) Final report (70%)'
  );
  assert.equal(concatBi.totalPercent, 100);

  // Plus-separated rubric (130000 style)
  const plusSplit = parseGradingScore('出席 20% + 作業 30% + 期末考 50%');
  assert.equal(plusSplit.totalPercent, 100);
  assert.equal(plusSplit.examTotal, 50);

  // Nested colon sub-rubric (161042 style)
  const colonSub = parseGradingScore('小組學期報告:口頭報告30%、書面報告40%\n平時表現:30%');
  assert.equal(colonSub.totalPercent, 100);

  // A/B/C/D bullet prefix & leading bonus prose (566004/566005 style)
  const alphaBullet = parseGradingScore(
    'A、小組課前討論筆記:60%(另有5%鼓勵加分)\nB、期末發表:40%\n鼓勵性加分上限5%'
  );
  assert.equal(alphaBullet.totalPercent, 100);

  // Multi-unit course (639100 AI 研究模組) flagged with isMultiPart
  const multiUnit = parseGradingScore(
    'Unit 1: Vision\nHomework: 50%\nProject: 50%\nUnit 2: NLP\nHomework: 50%\nProject: 50%'
  );
  assert.equal(multiUnit.isMultiPart, true);
  assert.equal(multiUnit.totalPercent, 200);
});

test('parseCourseRestrictions and isEligibleForStudent handle dept/grade rules accurately', () => {
  const cTcm = makeCourse({
    depCname: '人文科學中心',
    memo: '初選階段限中醫系學生選修',
  });
  assert.equal(isEligibleForStudent(cTcm, '中醫學系', 'u2'), true);
  assert.equal(isEligibleForStudent(cTcm, '資訊工程學系', 'u2'), false);
  assert.deepEqual(parseCourseRestrictions(cTcm).allowedDepts, ['中醫系']);

  // Comma followed by "加退選開放外系" must not pollute allowedDepts
  const cTcmAdd = makeCourse({
    depCname: '人文科學中心',
    memo: '初選限中醫系，加退選開放外系',
  });
  assert.deepEqual(parseCourseRestrictions(cTcmAdd).allowedDepts, ['中醫系']);

  // Self-department restriction "限本系"
  const cSelf = makeCourse({
    depCname: '資訊工程學系',
    memo: '限本系學生選修',
  });
  assert.equal(isEligibleForStudent(cSelf, '資工系', 'u3'), true);
  assert.equal(isEligibleForStudent(cSelf, '電機工程學系', 'u3'), false);

  // Inverse restriction "限非電機、資工相關科系選修"
  const cNonEeCs = makeCourse({
    depCname: '通識教育中心',
    memo: '1.限非電機、資工相關科系選修',
  });
  assert.equal(isEligibleForStudent(cNonEeCs, '資訊工程學系', 'u1'), false);
  assert.equal(isEligibleForStudent(cNonEeCs, '電機工程學系', 'u2'), false);
  assert.equal(isEligibleForStudent(cNonEeCs, '人文社會學系', 'u1'), true);

  // Explicit reject "不接受生科系同學修讀"
  const cRejectBio = makeCourse({
    depCname: '通識教育中心',
    memo: '「生命與生醫」不接受生科系同學修讀',
  });
  assert.equal(isEligibleForStudent(cRejectBio, '生命科學系', 'u2'), false);
  assert.equal(isEligibleForStudent(cRejectBio, '資工系', 'u2'), true);

  // Grade range "限2至3年級"
  const cRange = makeCourse({
    depCname: '通識教育中心',
    memo: '限2至3年級生選課',
  });
  assert.equal(isEligibleForStudent(cRange, '', 'u1'), false);
  assert.equal(isEligibleForStudent(cRange, '', 'u2'), true);
  assert.equal(isEligibleForStudent(cRange, '', 'u3'), true);
  assert.equal(isEligibleForStudent(cRange, '', 'u4'), false);

  // Combined dept + grade above "限人社系大三以上選修"
  const cHsUpper = makeCourse({
    depCname: '人文社會學系',
    memo: '限人社系大三以上選修',
  });
  assert.deepEqual(parseCourseRestrictions(cHsUpper).allowedDepts, ['人社系']);
  assert.equal(isEligibleForStudent(cHsUpper, '人文社會學系', 'u2'), false);
  assert.equal(isEligibleForStudent(cHsUpper, '人文社會學系', 'u3'), true);
  assert.equal(isEligibleForStudent(cHsUpper, '資工系', 'u4'), false);

  // Graduate-only "本課程僅開放碩士一、二年級學生" must NOT allow undergrad u1/u2
  const cMaster = makeCourse({
    depCname: '資訊工程學系',
    memo: '本課程僅開放碩士一、二年級學生',
  });
  assert.deepEqual(parseCourseRestrictions(cMaster).allowedGrades, ['master']);
  assert.equal(isEligibleForStudent(cMaster, '資工系', 'u1'), false);
  assert.equal(isEligibleForStudent(cMaster, '資工系', 'u2'), false);
  assert.equal(isEligibleForStudent(cMaster, '資工系', 'master'), true);

  // Soft priority must NOT exclude students
  const cPriority = makeCourse({
    depCname: '工業工程與管理學系',
    memo: '資訊學院優先',
  });
  assert.equal(isEligibleForStudent(cPriority, '人文社會學系', 'u1'), true);
  assert.deepEqual(parseCourseRestrictions(cPriority).allowedDepts, []);

  // Integrated into filterCourses
  const filtered = filterCourses([cTcm, cHsUpper, cPriority], {
    ...INITIAL_FILTERS,
    studentDepartment: '資訊工程學系',
    studentGrade: 'u1',
    excludeRestrictedCourses: true,
  });
  assert.deepEqual(filtered, [cPriority]);

  // "人數上限為20人，...跨域學程學生優先" MUST NOT trigger hard restriction (514001/514020)
  const cCapPriority = makeCourse({
    depCname: '人文藝術與社會學院',
    memo: '本課程人數上限為20人，依初選階段逐階調整，跨域學程學生優先。',
  });
  assert.deepEqual(parseCourseRestrictions(cCapPriority).allowedDepts, []);
  assert.deepEqual(parseCourseRestrictions(cCapPriority).allowedGrades, []);

  // "人數上限20人,光電系碩博優先" MUST NOT trigger hard grade restriction (535409)
  const cCapGradPriority = makeCourse({
    depCname: '三一學程',
    memo: '1.初選第一階段及第二階段, 人數上限20人,光電系碩博優先',
  });
  assert.deepEqual(parseCourseRestrictions(cCapGradPriority).allowedDepts, []);
  assert.deepEqual(parseCourseRestrictions(cCapGradPriority).allowedGrades, []);
});

test('parseGradingScore handles late penalty prose, inline space-separated bilingual, instructor sub-weight, and multi-instructor', () => {
  // 514136 late submission 20% penalty
  const penalty = parseGradingScore(
    'Memo (36%)\nQuestioning (20%)\nHomework (20%)\nLate submissions within one week will be accepted, but subject to a 20% penalty.\nFinal Term Mini-Project (24%)'
  );
  assert.equal(penalty.totalPercent, 100);

  // 132607 space-separated Chinese followed immediately by English numbered repeat
  const spaceBi = parseGradingScore(
    '出席10% 小考:20% 期中:30% 期末:40%1. attending: 10%  2. quiz: 20% 3.midterm exam:30% 4. final exam:40%'
  );
  assert.equal(spaceBi.totalPercent, 100);

  // 567000 instructor internal 100% with actual course share in parentheses
  const instShare = parseGradingScore(
    '林芷歆：期中考 I. (33%)\n林芷歆：期中考 II (33%)\n林勇欣：100% 隨堂作業 (34%)'
  );
  assert.equal(instShare.totalPercent, 100);

  // 410015 three instructors each graded out of 100%
  const multiInst = parseGradingScore(
    '共三位老師授課，每位老師的配分各佔三分之一的學期成績。\n陳老師部分的成績配分比例為期中考 80%, 小考/作業 15%, 出席 5%\n梁老師部分的成績配分比例為期末考 85%, 小考/作業 10%, 出席 5%'
  );
  assert.equal(multiInst.isMultiPart, true);

  // 537901 alternate async track line ignored
  const altTrack = parseGradingScore(
    '1. 文獻報告(15%)：說明。\n2. 期末各組上台簡報(45%)：說明。\n3. 期末個人書面報告(45%)：說明。\n5. 網路非同步班同學，期末分組簡報佔 45%，期末個人書面報告佔 55%。'
  );
  assert.equal(altTrack.totalPercent, 105);

  // 519514 repeated summary table where B (20%) precedes C (16%) + D (4%)
  const dupTable = parseGradingScore(
    'Ａ、小組課前討論筆記｜60%\nＢ、課堂導讀報告｜20%（單次 5%，全學期 4 次）\nＣ、課堂出席與課後心得回饋｜16%\nＤ、期末個人心得回饋｜4%\n評量比例一覽\n　Ａ　小組課前討論筆記　60%\n　Ｂ　課堂導讀報告（4 次，每次 5%）20%\n　Ｃ　課堂出席與課後心得回饋　16%\n　Ｄ　期末個人心得回饋　4%\n　合計　100%'
  );
  assert.equal(dupTable.totalPercent, 100);
  assert.equal(dupTable.items.length, 4);
});


