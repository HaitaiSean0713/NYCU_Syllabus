import { DAY_OPTIONS, DEFAULT_PERIOD_TIMES, PERIOD_ORDER, type CourseRecord, type ImportedCourseItem, type ImportedTimetableResult, type PeriodCode } from './types.ts';
import { parsePastedTimetableText, sortSlotKeys } from './parser.ts';

export type CatalogCourse = Pick<CourseRecord, 'cosId' | 'cosName' | 'cosEngName' | 'slotKeys' | 'cosTimeRaw'>;
export type Box = { text: string; x: number; y: number; w: number; h: number };
const compact = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const days = DAY_OPTIONS.map(d => d.code);

export function readWords(tsv: string): Box[] {
  return tsv.split(/\r?\n/).flatMap(line => {
    const a = line.split('\t');
    if (a[0] !== '5' || !a[11]?.trim() || Number(a[10]) < 20) return [];
    const [x,y,w,h] = a.slice(6,10).map(Number);
    return [x,y,w,h].every(Number.isFinite) ? [{text:a.slice(11).join(' ').trim(),x,y,w,h}] : [];
  });
}
const cx = (b: Box) => b.x + b.w/2;
const cy = (b: Box) => b.y + b.h/2;
export function dayIndex(text: string) {
  const s = compact(text).replace(/^(星期|週|周)/,'');
  const i = '一二三四五六日'.indexOf(s);
  if (s.length === 1 && i >= 0) return i;
  if (s === '天') return 6;
  return ['mon','tue','wed','thu','fri','sat','sun'].findIndex(d => s === d || s.startsWith(d) && s.length > 3);
}
export function matchPeriod(text:string): PeriodCode | undefined {
  const s = text.normalize('NFKC').toLowerCase().trim();
  const code = s.match(/^(?:第\s*)?([1-9ynzabcd])(?:\s*節)?$/)?.[1];
  if (code) return code as PeriodCode;
  const time = s.match(/^(\d{1,2}):(\d\d)/);
  if (time) return PERIOD_ORDER.find(p => DEFAULT_PERIOD_TIMES[p].startsWith(time[1].padStart(2,'0')+':'+time[2]));
}

function gridCells(words: Box[]) {
  const header = words.filter(b => dayIndex(b.text)>=0);
  let best: Box[] = [];
  for (const h of header) {
    const row = header.filter(b => Math.abs(cy(b)-cy(h)) <= Math.max(b.h,h.h)*1.2)
      .sort((a,b)=>cx(a)-cx(b));
    const ordered = row.filter((b,i)=>i===0 || dayIndex(b.text)>dayIndex(row[i-1].text));
    if (ordered.length > best.length) best=ordered;
  }
  if (best.length < 3) return [];
  const first=best[0], last=best[best.length-1];
  const pitch=(cx(last)-cx(first))/(dayIndex(last.text)-dayIndex(first.text));
  if (!Number.isFinite(pitch)||pitch<30||best.some(b=>Math.abs(cx(b)-(cx(first)+(dayIndex(b.text)-dayIndex(first.text))*pitch))>pitch*.3)) return [];
  const headerY=best.reduce((a,b)=>Math.max(a,b.y+b.h),0);
  const left=cx(first)-dayIndex(first.text)*pitch-pitch*.5;
  const labels=words.filter(b=>cx(b)<left && cy(b)>headerY && matchPeriod(b.text)).sort((a,b)=>cy(a)-cy(b));
  const rows: {p:PeriodCode; y:number}[]=[];
  for (const b of labels) {
    const p=matchPeriod(b.text)!;
    if (!rows.length || PERIOD_ORDER.indexOf(p)>PERIOD_ORDER.indexOf(rows[rows.length-1].p)) rows.push({p,y:cy(b)});
  }
  if (rows.length<3) return [];
  const step=(rows[rows.length-1].y-rows[0].y)/(PERIOD_ORDER.indexOf(rows[rows.length-1].p)-PERIOD_ORDER.indexOf(rows[0].p));
  if (!Number.isFinite(step)||step<8) return [];
  const cells=new Map<string,Box[]>();
  for (const b of words) {
    const day=Math.floor((cx(b)-left)/pitch);
    if (day<0||day>dayIndex(last.text)||cy(b)<=headerY) continue;
    const row=rows.reduce((a,r)=>Math.abs(r.y-cy(b))<Math.abs(a.y-cy(b))?r:a,rows[0]);
    if (Math.abs(row.y-cy(b))>step*.65) continue;
    const key=days[day]+row.p;
    const list=cells.get(key)||[]; list.push(b); cells.set(key,list);
  }
  return [...cells].map(([slot,bs])=>({slot,text:bs.sort((a,b)=>Math.abs(cy(a)-cy(b))<Math.max(a.h,b.h)*.6?a.x-b.x:a.y-b.y).map(b=>b.text).join(' ')}));
}

export function parseTimetableOcr(text: string, tsv: string, catalog: CatalogCourse[]): ImportedTimetableResult {
  const entries = new Map<string, ImportedCourseItem>();
  const warnings = ['圖片文字可能辨識錯誤或遺漏，請與原始課表逐一核對。'];
  const all = [...new Map(catalog.map(c=>[c.cosId,c])).values()];
  const byId = new Map(all.map(c=>[c.cosId,c]));
  const addOfficial=(c:CatalogCourse, slots?:string[])=>{
    const existing=entries.get(c.cosId);
    entries.set(c.cosId,{id:'ocr_'+c.cosId,cosId:c.cosId,name:c.cosName,rawTime:c.cosTimeRaw,slots:sortSlotKeys([...(existing?.slots||[]),...(slots?.length?slots:c.slotKeys)]),source:'image'});
  };
  const matchName=(s:string, slot?:string)=>{
    const n=compact(s);
    const matches=all.filter(c=>{
      const names=[compact(c.cosName),compact(c.cosEngName||'')];
      return (!slot||c.slotKeys.includes(slot))&&names.some(name=>name.length>=2&&n.includes(name));
    });
    // Prefer complete longest names, not a shorter course whose name is part of another.
    const max=Math.max(0,...matches.map(c=>compact(c.cosName).length));
    return matches.filter(c=>compact(c.cosName).length===max);
  };
  const words=readWords(tsv);
  // OCR may return each table column as its own paragraph; recover lines by their vertical coordinates.
  const physicalRows: Box[][] = [];
  for (const b of [...words].sort((a,b)=>cy(a)-cy(b))) {
    const row=physicalRows.find(r=>Math.abs(cy(r[0])-cy(b))<Math.max(r[0].h,b.h)*.5);
    if (row) row.push(b); else physicalRows.push([b]);
  }
  const physical=physicalRows.map(r=>r.sort((a,b)=>a.x-b.x).map(b=>b.text).join(' ')).join('\n');
  const normalized=(text+'\n'+physical).normalize('NFKC').replace(/([MTWRFSU])\s+([1-9])/g,'$1$2');
  for(const line of normalized.split(/\r?\n/)) {
    const parsed=parsePastedTimetableText(line);
    const ids=[...line.matchAll(/(?<!\d)\d{6}(?!\d)/g)].map(m=>m[0]);
    for(const id of ids) {
      const course=byId.get(id);
      if(course) addOfficial(course);
    }
    for(const p of parsed.courses) {
      const known=p.cosId?byId.get(p.cosId):undefined;
      const candidates=known?[known]:matchName(line).filter(c=>p.slots.every(s=>c.slotKeys.includes(s)));
      if(candidates.length===1) addOfficial(candidates[0],p.slots);
      else if(!ids.some(id=>byId.has(id))) {
        const key='text_'+compact(p.name)+'_'+p.slots.join(',');
        if(!entries.has(key)) entries.set(key,{...p,id:'ocr_text_'+entries.size,source:'image'});
      }
    }
  }
  const cells=gridCells(words);
  for(const cell of cells) {
    const candidates=matchName(cell.text,cell.slot);
    if(candidates.length===1) addOfficial(candidates[0]);
    else if(candidates.length>1) warnings.push('同名課程有多個班別，請用課號或時間代碼補上正確班別。');
  }
  // Same-line recognizable names with no time code may still resolve uniquely in the selected term.
  for(const line of normalized.split(/\r?\n/)) {
    const n=compact(line);
    if(n.length<2) continue;
    const candidates=all.filter(c=>[compact(c.cosName),compact(c.cosEngName||'')].includes(n));
    if(candidates.length===1 && ![...entries.values()].some(e=>compact(e.name)===n)) addOfficial(candidates[0]);
  }
  const courses=[...entries.values()];
  const allOccupiedSlots=sortSlotKeys(courses.flatMap(c=>c.slots));
  if (!courses.length) warnings.push('尚未辨識到可核對的課程。請在下方補上課號、名稱與節次，或改用文字匯入。');
  return {viewType:cells.length?'grid':'list',courses,allOccupiedSlots,unscheduledCourses:[],warnings:[...new Set(warnings)],summary:`已辨識 ${courses.length} 門課程、${allOccupiedSlots.length} 個節次（請核對）。`};
}

export interface GridReading { slots: string[]; text: string; visual?: {id:string;score:number;roomScore:number;nameScore:number}[] }
const cleanGridName=(text:string)=>{
  const lines=text.normalize('NFKC').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  // Classroom codes can be appended directly to Chinese course titles.
  const joined=lines.join(' ').replace(/\s*[A-Z]{0,4}\s*\d{2,5}\s*\[?\s*(?:GF|YM|BA|BM|GR|LJ|KS)?\s*\]?\s*$/i,'').replace(/\s*[A-Z]{1,8}\s*\[\s*(?:GF|YM|BA|BM|GR|LJ|KS)\s*\]?\s*$/i,'').replace(/\s*\[[A-Za-z]{1,4}\]\s*$/,'');
  return joined.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu,'').replace(/(?<=\p{Script=Han})\s*[A-Z]\s*$/,'').trim();
};
function distance(a:string,b:string) {
  let row=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(row[j]+1,next[j-1]+1,row[j-1]+(a[i-1]===b[j-1]?0:1));row=next;}
  return row[b.length];
}
function similarity(observed:string, name:string) {
  const n=compact(observed), c=compact(name);
  if(!n||c.length<2)return 0;
  if(n.includes(c)) return 1;
  if(c.includes(n)&&n.length>=3&&n.length/c.length>=.65)return .9;
  const head=n.slice(0,c.length);
  return 1-Math.min(distance(n,c),distance(head,c))/Math.max(c.length,Math.min(n.length,c.length));
}
export function parseGridReadings(readings:GridReading[], catalog:CatalogCourse[]): ImportedTimetableResult {
  const all=[...new Map(catalog.map(c=>[c.cosId,c])).values()];
  const courses:ImportedCourseItem[]=[];
  const warnings=['請核對每門課程名稱及節次；已依原圖格子保留上課時段。'];
  for(const reading of readings){
    const slots=sortSlotKeys(reading.slots), name=cleanGridName(reading.text);
    if(!slots.length)continue;
    const ranked=all.filter(c=>slots.every(s=>c.slotKeys.includes(s))).map(c=>{
      const score=Math.max(similarity(name,c.cosName),similarity(name,c.cosEngName||''));
      const visual=reading.visual?.find(v=>v.id===c.cosId);
      const room=compact(c.cosTimeRaw.match(/-([^,;]+)/)?.[1]||'');
      const roomCode=room.replace(/(?:gf|ym|ba|bm|gr|lj|ks)$/,'');
      const roomHit=roomCode.length>=3&&compact(reading.text).includes(roomCode);
      const visualRank=visual ? visual.score+visual.roomScore*.25 : 0;
      const exact=sortSlotKeys(c.slotKeys).join(',')===slots.join(',');
      return {c,score,exact,visual,rank:Math.max(score,visualRank)+(roomHit ? .18 : 0)+(exact ? .08 : 0)};
    }).filter(x=>x.score>=.66||(x.visual?.score||0)>=.47).sort((a,b)=>b.rank-a.rank);
    const first=ranked[0], second=ranked[1];
    const match=first && (!second||first.rank-second.rank>=.045) && (first.score>=.66||(first.visual?.score||0)>=.55) ? first.c:undefined;
    const sharedName=first&&second&&first.c.cosName.replace(/[A-Z]$/,'')===second.c.cosName.replace(/[A-Z]$/,'')?first.c.cosName.replace(/[A-Z]$/,''):undefined;
    const display=match?.cosName || sharedName || (first?.visual && first.visual.score>=.49 ? first.c.cosName : undefined) || name || '未辨識課程（'+slots.join(',')+'）';
    const previous=match?courses.find(c=>c.cosId===match.cosId):courses.find(c=>!c.cosId&&compact(c.name)===compact(display)&&name.length>0&&c.slots.some(s=>slots.some(t=>s[0]===t[0]&&Math.abs(PERIOD_ORDER.indexOf(s.slice(1) as PeriodCode)-PERIOD_ORDER.indexOf(t.slice(1) as PeriodCode))===1)));
    if(previous) previous.slots=sortSlotKeys([...previous.slots,...slots]);
    else courses.push({id:'grid_'+courses.length,cosId:match?.cosId,name:display,rawTime:match?.cosTimeRaw,slots,candidateIds:[...new Set([...ranked.map(x=>x.c.cosId),...all.filter(c=>slots.every(s=>c.slotKeys.includes(s))).map(c=>c.cosId)])],source:'image'});
    if(!match)warnings.push('「'+display+'」未能唯一比對官方課程，已按原圖保留節次，可手動更正課名或課號。');
  }
  const allOccupiedSlots=sortSlotKeys(courses.flatMap(c=>c.slots));
  return {viewType:'grid',courses,allOccupiedSlots,unscheduledCourses:[],warnings:[...new Set(warnings)],summary:`已辨識 ${courses.length} 門課程、${allOccupiedSlots.length} 個節次（請核對）。`};
}
