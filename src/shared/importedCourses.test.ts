import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeImportedCourses } from './importedCourses.ts';
import type { CourseRecord, ImportedCourseItem } from './types.ts';

const item: ImportedCourseItem = {id:'test', name:'統計學', slots:['M3','M4'], source:'image'};
test('unmatched imported course appears in timetable and repeated import is idempotent', () => {
  const result = mergeImportedCourses([], [], [item], '1152', item.slots);
  assert.equal(result.length, 1);
  assert.equal(result[0].cosName, item.name);
  assert.deepEqual(result[0].slotKeys, item.slots);
  assert.equal(result[0].importedUnverified, true);
  assert.equal(mergeImportedCourses(result, [], [item], '1152', item.slots).length, 1);
});
test('matching official record replaces placeholder and preserves verified credits', () => {
  const placeholder = mergeImportedCourses([], [], [item], '1152', item.slots);
  const official: CourseRecord = {...placeholder[0], key:'1152_123456', cosId:'123456', importedUnverified:false, credit:3};
  const result = mergeImportedCourses(placeholder, [official], [item], '1152', item.slots);
  assert.deepEqual(result, [official]);
});
test('does not guess ambiguous sections, preserves user edits and other saved courses', () => {
  const base = mergeImportedCourses([], [], [item], '1152', item.slots)[0];
  const first = {...base, key:'1152_123456', cosId:'123456', importedUnverified:false, credit:3};
  const second = {...first, key:'1152_654321', cosId:'654321'};
  const existing = {...first, key:'1151_123456', sem:'1'};
  const result = mergeImportedCourses([existing], [first, second], [item], '1152', ['M3']);
  assert.equal(result.length, 2);
  assert.deepEqual(result[1].slotKeys, ['M3']);
  assert.equal(result[1].importedUnverified, true);
});
