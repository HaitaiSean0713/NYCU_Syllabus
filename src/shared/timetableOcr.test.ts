import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTimetableOcr} from './timetableOcr.ts';
const catalog = [
  {cosId:'517008',cosName:'微積分',cosEngName:'Calculus',slotKeys:['M3','M4'],cosTimeRaw:'M34'},
  {cosId:'517009',cosName:'微積分',cosEngName:'Calculus',slotKeys:['T3','T4'],cosTimeRaw:'T34'},
  {cosId:'514001',cosName:'統計學',cosEngName:'Statistics',slotKeys:['W5'],cosTimeRaw:'W5'},
];
test('OCR course number resolves official meeting times without API key',()=>{
  const result=parseTimetableOcr('517008 微 積 分','',catalog);
  assert.equal(result.courses[0].cosId,'517008');
  assert.deepEqual(result.allOccupiedSlots,['M3','M4']);
});
test('OCR time code and name identify correct section',()=>{
  const result=parseTimetableOcr('微 積 分 T34','',catalog);
  assert.equal(result.courses[0].cosId,'517009');
  assert.deepEqual(result.allOccupiedSlots,['T3','T4']);
});
test('ambiguous name alone never picks a section',()=>{
  assert.equal(parseTimetableOcr('微積分','',catalog).courses.length,0);
});
test('manual time codes are preserved even when not in catalog',()=>{
  assert.deepEqual(parseTimetableOcr('其他課程 R78','',catalog).allOccupiedSlots,['R7','R8']);
});
test('weekly grid day and period coordinates identify the course section',()=>{
 const row=(word:string,x:number,y:number)=>['5','1','1','1','1','1',x,y,30,10,90,word].join('\t');
 const tsv=[row('星期一',100,10),row('星期二',200,10),row('星期三',300,10),row('2',10,40),row('3',10,70),row('4',10,100),row('微積分',100,70)].join('\n');
 const result=parseTimetableOcr('微積分',tsv,catalog);
 assert.equal(result.viewType,'grid');
 assert.equal(result.courses[0].cosId,'517008');
});
