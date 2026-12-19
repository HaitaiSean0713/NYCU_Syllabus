import { formatSlotKeysCompact, sortSlotKeys } from './parser.ts';
import type { CourseRecord, ImportedCourseItem, TimeSlot } from './types.ts';

const normalized = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
const sameSlots = (a: string[], b: string[]) => sortSlotKeys(a).join(',') === sortSlotKeys(b).join(',');

// Never guess which section a screenshot refers to. Preserve unmatched entries with explicit unknown metadata.
export function mergeImportedCourses(
  saved: CourseRecord[], catalog: CourseRecord[], items: ImportedCourseItem[],
  semester: string, occupiedSlots: string[]
): CourseRecord[] {
  const occupied = new Set(occupiedSlots);
  const result = new Map(saved.map(c => [c.key, c]));
  const official = [...new Map([...catalog, ...saved].filter(c => !c.importedUnverified).map(c => [c.key, c])).values()];
  for (const item of items) {
    const original = item.source === 'saved' ? result.get(item.id.replace(/^saved_/, '')) : undefined;
    const slots = sortSlotKeys(item.slots.filter(s => occupied.has(s)));
    if (original) continue;
    const candidates = official.filter(c => c.acy + c.sem === semester);
    const byId = item.cosId ? candidates.filter(c => c.cosId === item.cosId) : [];
    const byName = candidates.filter(c => normalized(c.cosName) === normalized(item.name) && sameSlots(c.slotKeys, item.slots));
    const matched = byId.length === 1 ? byId[0] : byName.length === 1 ? byName[0] : undefined;
    if (matched && sameSlots(matched.slotKeys, slots)) {
      for (const [key,c] of result) {
        if (c.importedUnverified && c.acy + c.sem === semester && sameSlots(c.slotKeys, slots) &&
          (item.cosId ? c.cosId === item.cosId : normalized(c.cosName) === normalized(item.name))) result.delete(key);
      }
      result.set(matched.key, matched);
      continue;
    }
    const key = `imported_${semester}_${encodeURIComponent(item.cosId || normalized(item.name))}_${slots.join(',')}`;
    if (result.has(key)) continue;
    if ([...result.values()].some(c => c.acy + c.sem === semester && sameSlots(c.slotKeys, slots) &&
      (item.cosId ? c.cosId === item.cosId : normalized(c.cosName) === normalized(item.name)))) continue;
    const timeSlots: TimeSlot[] = slots.map(key => ({ key, day: key[0] as TimeSlot['day'], period: key.slice(1) as TimeSlot['period'] }));
    result.set(key, {
      key, importedUnverified: true, acy: semester.slice(0,-1), sem: semester.slice(-1),
      cosId: item.cosId || '', cosCode: '', cosName: item.name, cosEngName: '',
      depId: '', depCname: '匯入課程', depEname: '', degree: '', depType: '', cosType: '', cosTypeE: '',
      credit: 0, hours: 0, numLimit: '', regNum: '', teachers: [], teacherRaw: '',
      cosTimeRaw: formatSlotKeysCompact(slots), slots: timeSlots, slotKeys: slots, segments: [], rooms: [],
      campuses: [], onlineMode: 'in_person', onlineReason: '', brief: '', memo: '匯入課程，尚未比對官方資料',
      attributes: [], attributeTypes: [], outlineType: 'none', officialUrl: '',
      syllabus: { status: 'missing', rawExamScore: '', parsedGrading: null, outlineSnippet: '', teachMethod: '', prerequisite: '', aiCompetencies: '' },
    });
  }
  return [...result.values()];
}
