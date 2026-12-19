import type {Raster,CellBox} from './nycuGrid.ts';
import type {CatalogCourse} from './timetableOcr.ts';

type Mask = {w:number;h:number;data:Float32Array;near?:Float32Array};
const H=20;
function mask(im:Raster,x0:number,y0:number,x1:number,y1:number):Mask|null {
  let l=x1,r=x0,t=y1,b=y0;
  const ink=(x:number,y:number)=>{const i=(y*im.width+x)*4;return Math.max(0,Math.min(1,(205-(im.data[i]+im.data[i+1]+im.data[i+2])/3)/145));};
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)if(ink(x,y)>.22){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);}
  if(r-l<4||b-t<5)return null;
  const w=Math.max(1,Math.round((r-l+1)*H/(b-t+1))), data=new Float32Array(w*H);
  for(let y=0;y<H;y++)for(let x=0;x<w;x++){
    const sx=l+(x+.5)*(r-l+1)/w-.5,sy=t+(y+.5)*(b-t+1)/H-.5;
    const a=Math.max(l,Math.floor(sx)),c=Math.min(r,a+1),d=Math.max(t,Math.floor(sy)),e=Math.min(b,d+1);
    const u=Math.max(0,sx-a),v=Math.max(0,sy-d);
    data[y*w+x]=(ink(a,d)*(1-u)+ink(c,d)*u)*(1-v)+(ink(a,e)*(1-u)+ink(c,e)*u)*v;
  }
  return {w,h:H,data};
}
function textLines(im:Raster,b:CellBox){
  const x0=Math.max(0,Math.round(b.x+2)),x1=Math.min(im.width,Math.round(b.x+b.w-2));
  const y0=Math.max(0,Math.round(b.y+4)),y1=Math.min(im.height,Math.round(b.y+b.h-4));
  const lines:{x0:number;y0:number;x1:number;y1:number}[]=[];
  let start=-1,last=-1;
  for(let y=y0;y<=y1;y++){
    let count=0;
    if(y<y1)for(let x=x0;x<x1;x++){const i=(y*im.width+x)*4;if((im.data[i]+im.data[i+1]+im.data[i+2])/3<170)count++;}
    if(count>=2){if(start<0)start=y;last=y;}
    else if(start>=0&&(y-last>2||y===y1)){
      if(last-start>=6)lines.push({x0,y0:start,x1,y1:last+1});
      start=-1;last=-1;
    }
  }
  return lines;
}
// Upscale actual foreground text without feeding empty card area to the OCR engine.
export function prepareTextLine(im:Raster,b:CellBox,index=0){
  const line=textLines(im,b)[index]; if(!line)return null;
  const w=line.x1-line.x0,h=line.y1-line.y0;
  const raw=document.createElement('canvas');raw.width=w;raw.height=h;
  const ctx=raw.getContext('2d')!,p=ctx.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=((line.y0+y)*im.width+line.x0+x)*4,j=(y*w+x)*4;
    const g=(im.data[i]+im.data[i+1]+im.data[i+2])/3;
    p.data[j]=p.data[j+1]=p.data[j+2]=Math.max(0,Math.min(255,(g-25)*1.25));p.data[j+3]=255;
  }
  ctx.putImageData(p,0,0);
  const out=document.createElement('canvas');out.width=w*4+36;out.height=h*4+36;
  const oc=out.getContext('2d')!;oc.fillStyle='white';oc.fillRect(0,0,out.width,out.height);oc.drawImage(raw,18,18,w*4,h*4);
  return out;
}
const fonts=['Arial, "Microsoft JhengHei", sans-serif','"Microsoft JhengHei", sans-serif','"Microsoft JhengHei UI", sans-serif','"Noto Sans TC", sans-serif'];
function render(text:string,font:string):Mask|null {
  const c=document.createElement('canvas'),ctx=c.getContext('2d',{willReadFrequently:true})!;
  ctx.font='48px '+font;c.width=Math.ceil(ctx.measureText(text).width)+20;c.height=80;
  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.fillStyle='black';ctx.font='48px '+font;ctx.textBaseline='middle';ctx.fillText(text,10,40);
  return mask(ctx.getImageData(0,0,c.width,c.height),0,0,c.width,c.height);
}
function score(a:Mask,b:Mask,scale:number,shift:number,dy:number){
  if(!b.near){
    b.near=new Float32Array(b.data.length);
    for(let y=0;y<H;y++)for(let x=0;x<b.w;x++){
      let v=0;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)if(x+dx>=0&&x+dx<b.w&&y+dy>=0&&y+dy<H)v=Math.max(v,b.data[(y+dy)*b.w+x+dx]);b.near[y*b.w+x]=v;
    }
  }
  const width=Math.min(a.w,Math.round(b.w*scale)), full=Math.round(b.w*scale);
  if(width<16||full>a.w*1.10)return 0;
  let aa=0,bb=0,ab=0,near=0;
  for(let y=0;y<H;y++)for(let x=0;x<width;x++){
    const bx=Math.round((x-shift)/scale),by=y-dy;
    const v=a.data[y*a.w+x],q=(bx>=0&&bx<b.w&&by>=0&&by<H)?b.data[by*b.w+bx]:0;
    aa+=v;bb+=q;ab+=Math.min(v,q);
    if(v>.15){
      const m=bx>=0&&bx<b.w&&by>=0&&by<H?b.near[by*b.w+bx]:0;
      near+=Math.min(v,m);
    }
  }
  return aa+bb?(.75*(2*ab/(aa+bb))+.25*near/Math.max(1,aa))*Math.min(1,width/40):0;
}
function compare(a:Mask,b:Mask,exact:boolean){
  let best=0;
  for(const scale of [.88,.94,1,1.06,1.12]){
    if(exact&&Math.abs(b.w*scale-a.w)>a.w*.16)continue;
    for(const dy of [-1,0,1])for(const shift of [-1,0,1])best=Math.max(best,score(a,b,scale,shift,dy));
  }
  return best;
}
export function rankGridVisual(im:Raster,b:CellBox,catalog:CatalogCourse[],slots:string[]){
  const lines=textLines(im,b).map(l=>mask(im,l.x0,l.y0,l.x1,l.y1)).filter((m):m is Mask=>!!m);
  if(!lines.length)return [];
  const candidates=[...new Map(catalog.filter(c=>slots.every(s=>c.slotKeys.includes(s))).map(c=>[c.cosId,c])).values()];
  const cache=new Map<string,Mask|null>();
  const template=(s:string,f:string)=>{const k=s+'|'+f;if(!cache.has(k))cache.set(k,render(s,f));return cache.get(k);};
  return candidates.map(c=>{
    const room=(c.cosTimeRaw.match(/-([^,;]+)/)?.[1]||'').trim();
    const names=[c.cosName,c.cosName.replace(/[－–—]/g,'－'),c.cosName.replace(/[－–—]/g,'-'),c.cosName.replace(/[－–—]/g,'—')];
    let nameScore=0,roomScore=0;
    for(const name of new Set(names))for(const font of fonts){
      const nm=template(name,font);if(!nm)continue;
      nameScore=Math.max(nameScore,compare(lines[0],nm,lines.length>1));
      if(room){
        const full=template(name+room,font);
        if(full)roomScore=Math.max(roomScore,compare(lines[0],full,true));
        if(lines.length>1){const rm=template(room,font);if(rm)roomScore=Math.max(roomScore,.56*compare(lines[0],nm,true)+.44*compare(lines[1],rm,true));}
      }
    }
    return {id:c.cosId,score:Math.max(nameScore,roomScore),roomScore,nameScore};
  }).sort((a,b)=>b.score-a.score);
}
