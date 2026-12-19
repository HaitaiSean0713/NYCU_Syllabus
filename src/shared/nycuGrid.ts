import {DAY_OPTIONS,PERIOD_ORDER} from './types.ts';
import {dayIndex,matchPeriod,readWords,type Box,type GridReading} from './timetableOcr.ts';

export interface Raster {width:number;height:number;data:Uint8ClampedArray}
export interface CellBox {slot:string;x:number;y:number;w:number;h:number}
export interface CellGroup {slots:string[];box:CellBox;signature:Uint8Array}
const centerX=(b:Box)=>b.x+b.w/2;
const centerY=(b:Box)=>b.y+b.h/2;
function gray(im:Raster,x:number,y:number){
  const i=(Math.max(0,Math.min(im.height-1,Math.round(y)))*im.width+Math.max(0,Math.min(im.width-1,Math.round(x))))*4;
  return (im.data[i]+im.data[i+1]+im.data[i+2])/3;
}
// Contrast of a narrow rule against the pixels on both sides, averaged across the image.
function projection(im:Raster,vertical:boolean){
  const length=vertical?im.width:im.height, across=vertical?im.height:im.width;
  const scores=new Float64Array(length);
  for(let i=3;i<length-3;i++){
    let sum=0,n=0;
    for(let j=5;j<across-5;j+=3){
      const g=(k:number)=>vertical?gray(im,k,j):gray(im,j,k);
      sum+=Math.max(0,(g(i-3)+g(i+3))/2-g(i));n++;
    }
    scores[i]=sum/Math.max(1,n);
  }
  return scores;
}
function peaks(scores:Float64Array){
  const arr:number[]=[];
  for(let i=3;i<scores.length-3;i++) if(scores[i]>=.8&&scores[i]>=scores[i-1]&&scores[i]>=scores[i+1]) arr.push(i);
  const best:number[]=[];
  for(const p of arr.sort((a,b)=>scores[b]-scores[a])){if(best.every(q=>Math.abs(q-p)>5))best.push(p); if(best.length>=60)break;}
  return best.sort((a,b)=>a-b);
}
function nearestPeak(scores:Float64Array,p:number,tol:number){
  let best=-1,v=0;
  for(let i=Math.max(3,Math.round(p-tol));i<=Math.min(scores.length-4,Math.round(p+tol));i++)if(scores[i]>v){best=i;v=scores[i];}
  return {p:best,v};
}
function fitX(im:Raster):{left:number;pitch:number}|null {
  const s=projection(im,true),ps=peaks(s);
  let best:{left:number;pitch:number;rank:number}|null=null;
  for(const a of ps)for(const b of ps){
    if(a>im.width*.25||b<im.width*.78)continue;
    const pitch=(b-a)/7;
    if(pitch<im.width*.095||pitch>im.width*.15)continue;
    let rank=0,hits=0;
    for(let j=0;j<=7;j++){
      const q=nearestPeak(s,a+j*pitch,Math.max(2,pitch*.018));
      if(q.v>=.7){hits++;rank+=Math.min(8,q.v);}
    }
    if(hits>=7&&(!best||rank>best.rank))best={left:a,pitch,rank};
  }
  return best;
}
function fitY(im:Raster,headerY:number,left:number,pitch:number){
  const s=projection(im,false),ps=peaks(s);
  let best:{top:number;step:number;rank:number;count:number}|null=null;
  for(const a of ps){
    if(a<headerY-2||a>headerY+Math.max(40,im.height*.09))continue;
    for(const b of ps)for(let span=1;span<=16;span++){
      const step=(b-a)/span;
      if(step<Math.max(18,im.height*.04)||step>im.height*.17)continue;
      let rank=0,hits=0,count=0;
      for(let k=0;k<=16;k++){
        if(a+k*step>=im.height-2)break;
        count++;
        const q=nearestPeak(s,a+k*step,Math.max(2,step*.04));
        if(q.v>=.65){hits++;rank+=Math.min(7,q.v);}
      }
      if(count>=7&&hits>=count*.8&&(!best||hits*2+rank/count>best.rank))best={top:a,step,rank:hits*2+rank/count,count};
    }
  }
  return best;
}
export function locateGrid(im:Raster,tsv:string):CellBox[]{
  const words=readWords(tsv);
  const headers=words.filter(b=>dayIndex(b.text)>=0);
  let best:Box[]=[];
  for(const h of headers){
    const row=headers.filter(b=>Math.abs(centerY(b)-centerY(h))<Math.max(h.h,b.h)*1.3).sort((a,b)=>centerX(a)-centerX(b));
    const uniq=row.filter((b,i)=>i===0||dayIndex(b.text)>dayIndex(row[i-1].text));
    if(uniq.length>best.length)best=uniq;
  }
  let left=0,pitch=0,headerY=0,maxDay=6;
  if(best.length>=3){
    const a=best[0],b=best[best.length-1];
    pitch=(centerX(b)-centerX(a))/(dayIndex(b.text)-dayIndex(a.text));
    left=centerX(a)-(dayIndex(a.text)+.5)*pitch;
    headerY=Math.max(...best.map(b=>b.y+b.h));
    maxDay=left+7*pitch<=im.width+4?6:dayIndex(b.text);
    if(pitch<25||best.some(b=>Math.abs(centerX(b)-(left+(dayIndex(b.text)+.5)*pitch))>pitch*.24))pitch=0;
  }
  if(!pitch){
    const fitted=fitX(im);
    if(!fitted)return [];
    left=fitted.left;pitch=fitted.pitch;
    // Official full-week image has a short weekday header above the first period.
    headerY=best.length?Math.max(...best.map(b=>b.y+b.h)):Math.round(im.height*.025);
    maxDay=6;
  }
  // Use period labels as independent anchors (works if a screenshot starts at any period).
  const labels=words.filter(b=>centerX(b)<left&&centerY(b)>headerY&&matchPeriod(b.text))
    .map(b=>({index:PERIOD_ORDER.indexOf(matchPeriod(b.text)!),y:centerY(b)}));
  let rowFit:{step:number;origin:number;hits:number}|null=null;
  for(const a of labels)for(const b of labels){
    if(b.index<=a.index||b.y<=a.y)continue;
    const step=(b.y-a.y)/(b.index-a.index);
    if(step<18||step>im.height*.25)continue;
    const origin=a.y-a.index*step;
    const hits=labels.filter(c=>Math.abs(c.y-(origin+c.index*step))<step*.18).length;
    if(!rowFit||hits>rowFit.hits)rowFit={step,origin,hits};
  }
  if(!rowFit||rowFit.hits<3){
    const fitted=fitY(im,headerY,left,pitch);
    if(!fitted)return [];
    const anchor=labels.find(l=>Math.abs(l.y-(fitted.top+(Math.round((l.y-fitted.top)/fitted.step-.5)+.5)*fitted.step))<fitted.step*.2);
    const first=anchor?anchor.index-Math.round((anchor.y-fitted.top)/fitted.step-.5):0;
    if(first<0||first>=PERIOD_ORDER.length)return [];
    rowFit={step:fitted.step,origin:fitted.top+fitted.step*.5-first*fitted.step,hits:0};
  }
  const cells:CellBox[]=[];
  for(let i=0;i<PERIOD_ORDER.length;i++){
    const y=rowFit.origin+i*rowFit.step-rowFit.step/2;
    if(y<headerY-3||y+rowFit.step>im.height+3)continue;
    for(let d=0;d<=maxDay;d++){
      const x=left+d*pitch;
      if(x<-3||x+pitch>im.width+3)continue;
      cells.push({slot:DAY_OPTIONS[d].code+PERIOD_ORDER[i],x,y,w:pitch,h:rowFit.step});
    }
  }
  return cells;
}
function cellInk(im:Raster,b:CellBox){
  const sig=new Uint8Array(64*32);
  let total=0,dark=0;
  for(let j=0;j<32;j++)for(let i=0;i<64;i++){
    const x=b.x+3+(i+.5)*(b.w-6)/64,y=b.y+4+(j+.5)*(b.h-8)/32;
    let ink=0;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){total++; if(gray(im,x+dx,y+dy)<155){ink++;dark++;}}
    if(ink>=2)sig[j*64+i]=1;
  }
  return {sig,occupied:dark/total>.0016&&dark>=22};
}
function sameInk(a:Uint8Array,b:Uint8Array){
  let total=0,same=0;
  for(let i=0;i<a.length;i++)if(a[i]||b[i]){total++;if(a[i]&&b[i])same++;}
  return total>0&&same/total>.72;
}
export function groupOccupiedCells(im:Raster,cells:CellBox[]):CellGroup[]{
  const groups:CellGroup[]=[];
  for(const b of cells){
    const {sig,occupied}=cellInk(im,b);
    if(!occupied)continue;
    const p=PERIOD_ORDER.indexOf(b.slot.slice(1) as typeof PERIOD_ORDER[number]);
    const before=b.slot[0]+PERIOD_ORDER[p-1];
    const previous=groups.find(g=>g.slots.includes(before)&&sameInk(g.signature,sig));
    if(previous)previous.slots.push(b.slot);
    else groups.push({slots:[b.slot],box:b,signature:sig});
  }
  return groups;
}
export async function gridRaster(url:string){
  const img=new Image();
  img.src=url;await img.decode();
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,2200/Math.max(img.width,img.height));
  canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.drawImage(img,0,0,canvas.width,canvas.height);
  return {canvas,raster:ctx.getImageData(0,0,canvas.width,canvas.height)};
}
// Isolate one cell; enlarge and remove pale card backgrounds and gridlines.
export function prepareCell(im:Raster,b:CellBox){
  const canvas=document.createElement('canvas');
  const scale=Math.max(2,Math.min(4,600/b.w)),padding=12;
  const w=Math.max(1,Math.round(b.w-6)),h=Math.max(1,Math.round(b.h-8));
  const raw=document.createElement('canvas');raw.width=w;raw.height=h;
  const rawCtx=raw.getContext('2d')!,pixels=rawCtx.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const g=gray(im,b.x+3+x,b.y+4+y);const v=g>192?255:Math.max(0,Math.min(255,(g-45)*1.75));const i=(y*w+x)*4;pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;pixels.data[i+3]=255;}
  rawCtx.putImageData(pixels,0,0);
  canvas.width=Math.round(w*scale)+padding*2;canvas.height=Math.round(h*scale)+padding*2;
  const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(raw,padding,padding,w*scale,h*scale);
  return canvas;
}
