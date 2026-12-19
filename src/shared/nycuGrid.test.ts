import test from 'node:test';
import assert from 'node:assert/strict';
import {locateGrid, groupOccupiedCells, type Raster} from './nycuGrid.ts';
import {parseGridReadings} from './timetableOcr.ts';
const W=1254,H=1096, left=60, top=51, pitch=169.5, step=85.4;
const raster:Raster={width:W,height:H,data:new Uint8ClampedArray(W*H*4).fill(255)};
function rect(x:number,y:number,w:number,h:number,c:number){
  for(let j=Math.max(0,Math.round(y));j<Math.min(H,Math.round(y+h));j++)for(let i=Math.max(0,Math.round(x));i<Math.min(W,Math.round(x+w));i++){const k=(j*W+i)*4;raster.data[k]=raster.data[k+1]=raster.data[k+2]=c;}
}
for(let i=0;i<=7;i++)rect(left+i*pitch,19,1,H-19,215);
for(let i=0;i<=12;i++)rect(18,top+i*step,W-19,1,216);
const periods=['y','z','1','2','3','4','n','5','6','7','8','9'];
const courses=[{day:0,rows:[3,4,5],code:'a'},{day:1,rows:[3,4,5],code:'b'},{day:3,rows:[3,4,5],code:'c'},{day:4,rows:[4,5],code:'d'},{day:0,rows:[7,8,9],code:'e'},{day:1,rows:[7,8,9],code:'f'}];
for(const [idx,c] of courses.entries())for(const row of c.rows){
  const x=left+c.day*pitch,y=top+row*step;
  // Deterministic glyph-like ink shapes: top aligned class names, repeated across periods.
  for(let i=0;i<5+idx;i++){rect(x+7+i*11,y+9,6,16,48);rect(x+7+i*11,y+13,10,2,60);}
}
const tsvRow=(word:string,x:number,y:number,w:number,h:number)=>['5','1','1','1','1','1',x,y,w,h,95,word].join('\t');
const header=['MON','TUE','WED','THU','FRI','SAT','SUN'].map((day,i)=>tsvRow(day,left+i*pitch+pitch/2-20,27,40,16));
const labels=periods.map((p,i)=>tsvRow(p.toUpperCase(),32,top+i*step+step/2-8,13,16));
test('English weekday grid finds all occupied periods with OCR anchors',()=>{
 const cells=locateGrid(raster,[...header,...labels].join('\n'));
 const groups=groupOccupiedCells(raster,cells);
 assert.equal(groups.flatMap(g=>g.slots).length,17);
 assert.equal(groups.length,6);
});
test('gridline fallback finds all 17 occupied periods even when OCR has no labels',()=>{
 const cells=locateGrid(raster,'');
 const groups=groupOccupiedCells(raster,cells);
 assert.equal(groups.flatMap(g=>g.slots).length,17);
 assert.equal(groups.length,6);
});
test('per-cell recognition preserves observed periods and resolves official titles attached to classroom codes',()=>{
 const c=[{cosId:'500001',cosName:'資料分析(二)',cosEngName:'Data Analysis II',slotKeys:['M2','M3','M4'],cosTimeRaw:'M234-A316[GF]'}];
 const parsed=parseGridReadings([{slots:['M2','M3','M4'],text:'資 料 分 析 (二)A316[GF]'},{slots:['T5','T6'],text:'未收錄的課程MB312[GF]'}],c);
 assert.equal(parsed.courses[0].cosId,'500001');
 assert.equal(parsed.courses[1].name,'未收錄的課程');
 assert.deepEqual(parsed.allOccupiedSlots,['M2','M3','M4','T5','T6']);
});

test('room code resolves same-name sections and keeps exact observed slots',()=>{
 const slots=['M5','M6','M7'];
 const c=[{cosId:'500001',cosName:'資料管理',cosEngName:'Data Management',slotKeys:slots,cosTimeRaw:'M567-MB415[GF]'},{cosId:'500002',cosName:'資料管理',cosEngName:'Data Management',slotKeys:slots,cosTimeRaw:'M567-MB312[GF]'}];
 const result=parseGridReadings([{slots,text:'資料管理\nMB312[GF]'}],c);
 assert.equal(result.courses[0].cosId,'500002');
});
