import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  ClipboardPaste,
  ExternalLink,
  ImageUp,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DAY_OPTIONS,
  DEFAULT_PERIOD_TIMES,
  type CourseRecord,
  type CoursesQueryResponse,
  type ImportedCourseItem,
  type ImportedTimetableResult,
  type PeriodCode,
  type TimeCodeInfo,
} from '../shared/types';
import {
  formatSlotKeysCompact,
  parsePastedTimetableText,
  sortSlotKeys,
} from '../shared/parser';

import { parseTimetableOcr, parseGridReadings, type GridReading } from '../shared/timetableOcr';
import { gridRaster, locateGrid, groupOccupiedCells, prepareCell } from '../shared/nycuGrid';
import { prepareTextLine, rankGridVisual } from '../shared/gridTextMatch';

type ImportTab = 'screenshot' | 'text' | 'saved';

export interface ApplyImportedSchedulePayload {
  occupiedSlots: string[];
  courses: ImportedCourseItem[];
  catalog?: CourseRecord[];
  mode: 'replace' | 'merge';
  fillAvailableSlots: boolean;
  includeWeekend: boolean;
  includeEarly: boolean;
  includeEvening: boolean;
}

interface TimetableImportModalProps {
  open: boolean;
  onClose: () => void;
  existingOccupiedSlots: string[];
  savedCourses: CourseRecord[];
  catalog: CourseRecord[];
  semester: string;
  timeCodes: TimeCodeInfo[];
  onApply: (payload: ApplyImportedSchedulePayload) => void;
}

const DAYTIME_PERIODS: PeriodCode[] = ['1', '2', '3', '4', 'n', '5', '6', '7', '8', '9'];
const EARLY_PERIODS: PeriodCode[] = ['y', 'z'];
const EVENING_PERIODS: PeriodCode[] = ['a', 'b', 'c', 'd'];

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('讀取圖片失敗'));
    reader.readAsDataURL(file);
  });
}

export function TimetableImportModal({
  open,
  onClose,
  existingOccupiedSlots,
  savedCourses,
  catalog,
  semester,
  timeCodes,
  onApply,
}: TimetableImportModalProps) {
  const [tab, setTab] = useState<ImportTab>('screenshot');
  const [dragOver, setDragOver] = useState(false);

  // Screenshot state
  const [previewDataUrl, setPreviewDataUrl] = useState<string>('');
  const [imageName, setImageName] = useState<string>('');
  const [parsingImage, setParsingImage] = useState(false);
  const [progress, setProgress] = useState('準備辨識模型…');
  const [manualText, setManualText] = useState('');
  const [importCatalog, setImportCatalog] = useState<CourseRecord[]>([]);
  const busyRef = useRef(false);
  const catalogRef = useRef<{semester:string; courses:CourseRecord[]} | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Text paste state
  const [pasteText, setPasteText] = useState<string>('');

  // Verified editable result
  const [parsedResult, setParsedResult] = useState<ImportedTimetableResult | null>(null);
  const [editedSlots, setEditedSlots] = useState<string[]>([]);
  const [editedCourses, setEditedCourses] = useState<ImportedCourseItem[]>([]);
  const [applyMode, setApplyMode] = useState<'replace' | 'merge'>('replace');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const timeMap = useMemo(() => {
    const map = new Map<PeriodCode, string>();
    for (const tc of timeCodes) map.set(tc.code, tc.time);
    return map;
  }, [timeCodes]);

  // Esc key closes modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const acceptImageFile = useCallback(async (file: File) => {
    if (busyRef.current) return;
    setErrorMsg(null);
    if (!ALLOWED_TYPES.has(file.type)) {
      setErrorMsg('僅支援 PNG、JPEG 或 WebP 格式的截圖。');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('圖片檔案超過 5MB 上限，請先裁切或壓縮後再上傳。');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPreviewDataUrl(dataUrl);
      setImageName(file.name || 'pasted-timetable.png');
      setParsedResult(null);
      setEditedSlots([]);
      setEditedCourses([]);
    } catch {
      setErrorMsg('無法讀取該圖片檔案，請重試。');
    }
  }, []);

  // Support Ctrl+V / Cmd+V image paste while modal is open
  useEffect(() => {
    if (!open || tab !== 'screenshot') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void acceptImageFile(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, tab, acceptImageFile]);

  // Retrieve public course metadata only; screenshot, OCR text and school credentials never leave the device.
  const getCatalog = async () => {
    const base = [...catalog, ...savedCourses].filter(c => c.acy + c.sem === semester && !c.importedUnverified);
    if (catalogRef.current?.semester === semester) return [...base, ...catalogRef.current.courses];
    if (!semester) return base;
    try {
      const params = new URLSearchParams({acy:semester.slice(0,-1),sem:semester.slice(-1),mode:'import_catalog'});
      const res = await fetch('/api/courses?'+params, {signal:AbortSignal.timeout(90000)});
      if (!res.ok) return base;
      const data = await res.json() as CoursesQueryResponse;
      if (data.courses.length) catalogRef.current = {semester,courses:data.courses};
      return [...base,...data.courses];
    } catch { return base; }
  };

  const handleAnalyzeScreenshot = async () => {
    if (!previewDataUrl || busyRef.current) return;
    busyRef.current = true;
    setParsingImage(true);
    setProgress('首次使用需下載免費辨識模型，請稍候…');
    setErrorMsg(null);
    let worker: Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>> | undefined;
    try {
      let catalogPromise: Promise<CourseRecord[]> | undefined;
      const {createWorker, PSM} = await import('tesseract.js');
      worker = await createWorker(['chi_tra','eng'], 1, {
        logger: ({status,progress}) => {
          if(status==='recognizing text') setProgress('正在辨識課表 '+Math.round(progress*100)+'%');
          else if(status==='loading language traineddata') setProgress('下載辨識語言模型 '+Math.round(progress*100)+'%');
        },
      });
      const {canvas,raster}=await gridRaster(previewDataUrl);
      await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT});
      const {data} = await worker.recognize(canvas, {}, {text:true,tsv:true});
      const boxes=locateGrid(raster,data.tsv||'');
      const groups=groupOccupiedCells(raster,boxes);
      const readings:GridReading[]=[];
      if(boxes.length>=15&&groups.length>0&&groups.length<=45){
        // The public API truncates broad time queries. Look up each occupied block separately,
        // then merge any existing cached records. Only public period codes are sent, never image/text.
        setProgress('正在查詢截圖中已排的時段…');
        const base = [...catalog,...savedCourses].filter(c=>c.acy+c.sem===semester&&!c.importedUnverified);
        const keys=[...new Set(groups.map(g=>g.slots.join(',')))];
        const fetchBlock=async (timeSlots:string)=>{
          try {
            const params=new URLSearchParams({acy:semester.slice(0,-1),sem:semester.slice(-1),timeSlots});
            const res=await fetch('/api/courses?'+params,{signal:AbortSignal.timeout(60000)});
            if(!res.ok)return [];
            const data=await res.json() as CoursesQueryResponse;
            return data.courses||[];
          }catch{return [];}
        };
        catalogPromise=(async()=>{
          const result=[...base];
          for(let i=0;i<keys.length;i+=3)result.push(...(await Promise.all(keys.slice(i,i+3).map(fetchBlock))).flat());
          return [...new Map(result.map(c=>[c.cosId,c])).values()];
        })();
        const catalogForGrid = await catalogPromise;
        for(let i=0;i<groups.length;i++){
          setProgress('逐格辨識課程 '+(i+1)+' / '+groups.length);
          const group=groups[i];
          const line=prepareTextLine(raster,group.box);
          await worker.setParameters({tessedit_pageseg_mode:line?PSM.SINGLE_LINE:PSM.SINGLE_BLOCK});
          const cell=await worker.recognize(line||prepareCell(raster,group.box));
          const secondLine=prepareTextLine(raster,group.box,1);
          let text=cell.data.text;
          if(secondLine){
            await worker.setParameters({tessedit_char_whitelist:'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789[]-'});
            try { const room=await worker.recognize(secondLine); text+='\n'+room.data.text; }
            finally { await worker.setParameters({tessedit_char_whitelist:''}); }
          }
          const visual=rankGridVisual(raster,group.box,catalogForGrid,group.slots);
          readings.push({slots:group.slots,text,visual});
        }
      }
      setProgress('正在比對官方課程…');
      const available = await (catalogPromise||getCatalog());
      setImportCatalog(available);
      const result = readings.length ? parseGridReadings(readings,available) : parseTimetableOcr(data.text, data.tsv || '', available);
      if (!available.length) result.warnings.push('本學期官方課程目錄暫未載入，仍可核對節次並手動補課。');
      setPasteText(readings.length?readings.map(r=>r.slots.join(',')+' '+r.text).join('\n'):data.text);
      setParsedResult(result);
      setEditedSlots(result.allOccupiedSlots);
      setEditedCourses(result.courses);
    } catch (err) {
      console.error('Local OCR failed',err);
      setErrorMsg('圖片辨識暫時失敗，請確認網路可下載辨識模型後重試，或改用貼上課表文字／課號。');
    } finally {
      try { await worker?.terminate(); } catch { /* Already stopped */ }
      busyRef.current = false;
      setParsingImage(false);
    }
  };

  const handleParseText = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setParsingImage(true);
    setErrorMsg(null);
    try {
      const available = await getCatalog();
      setImportCatalog(available);
      const result = parseTimetableOcr(pasteText,'',available);
      result.courses = result.courses.map(c=>({...c,source:'text'}));
      result.warnings = result.warnings.filter(w=>!w.startsWith('圖片文字'));
      if (!result.courses.length) {
        setErrorMsg('未找到課程，請貼上正確的六位課號、課名或時間代碼（如 M34）。');
        return;
      }
      setParsedResult(result);
      setEditedSlots(result.allOccupiedSlots);
      setEditedCourses(result.courses);
    } finally { busyRef.current=false; setParsingImage(false); }
  };

  const handleAddManual = () => {
    const result = parseTimetableOcr(manualText,'',importCatalog.length?importCatalog:catalog);
    if (!result.courses.length) { setErrorMsg('請輸入可辨識的課號，或課名及節次（例如 微積分 M34）。'); return; }
    setErrorMsg(null);
    const added=result.courses.map((c,i):ImportedCourseItem=>({...c,id:'manual_'+Date.now()+'_'+i,source:'manual'}));
    const remaining = editedCourses.filter(c=>!added.some(a=>a.cosId&&a.cosId===c.cosId));
    setEditedCourses([...remaining,...added]);
    setEditedSlots(sortSlotKeys([...editedSlots,...added.flatMap(c=>c.slots)]));
    setManualText('');
  };

  const handleLoadFromSaved = () => {
    setImportCatalog([]);
    setErrorMsg(null);
    if (savedCourses.length === 0) {
      setErrorMsg('目前預排課表是空的，可以先在課程列表加入課程，或改用截圖匯入。');
      return;
    }
    const items: ImportedCourseItem[] = savedCourses.map((c) => ({
      id: `saved_${c.key}`,
      cosId: c.cosId,
      name: c.cosName,
      rawTime: c.cosTimeRaw,
      slots: sortSlotKeys(c.slotKeys),
      source: 'saved',
    }));
    const allSlots = sortSlotKeys(items.flatMap((i) => i.slots));
    const unscheduled = items
      .filter((i) => i.slots.length === 0)
      .map((i) => ({ name: i.name, reason: '無固定上課節次' }));

    setParsedResult({
      viewType: 'list',
      courses: items.filter((i) => i.slots.length > 0),
      unscheduledCourses: unscheduled,
      allOccupiedSlots: allSlots,
      warnings: [],
      summary: `已讀取預排課表中的 ${items.length} 門課程，共 ${allSlots.length} 個已排節次。`,
    });
    setEditedSlots(allSlots);
    setEditedCourses(items.filter((i) => i.slots.length > 0));
  };

  const togglePreviewSlot = (slotKey: string) => {
    setEditedSlots((prev) => {
      const set = new Set(prev);
      if (set.has(slotKey)) set.delete(slotKey);
      else set.add(slotKey);
      return sortSlotKeys(Array.from(set));
    });
  };

  const handleRemoveCourse = (courseId: string) => {
    const remaining = editedCourses.filter((c) => c.id !== courseId);
    setEditedCourses(remaining);
    setEditedSlots(sortSlotKeys(remaining.flatMap((c) => c.slots)));
  };

  const slotLabelMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const c of editedCourses) {
      for (const s of c.slots) {
        const list = map.get(s) || [];
        list.push(c.name);
        map.set(s, list);
      }
    }
    return map;
  }, [editedCourses]);

  const showWeekend = useMemo(
    () => editedSlots.some((s) => s.startsWith('S') || s.startsWith('U')),
    [editedSlots]
  );
  const showEarly = useMemo(
    () => editedSlots.some((s) => s.endsWith('y') || s.endsWith('z')),
    [editedSlots]
  );
  const showEvening = useMemo(
    () => editedSlots.some((s) => ['a', 'b', 'c', 'd'].includes(s.slice(-1))),
    [editedSlots]
  );

  const visibleDays = showWeekend ? DAY_OPTIONS : DAY_OPTIONS.slice(0, 5);
  const visiblePeriods: PeriodCode[] = [
    ...(showEarly ? EARLY_PERIODS : []),
    ...DAYTIME_PERIODS,
    ...(showEvening ? EVENING_PERIODS : []),
  ];

  const handleCommit = (fillAvailableSlots: boolean) => {
    onApply({
      occupiedSlots: sortSlotKeys(editedSlots),
      catalog: importCatalog,
      courses: [...editedCourses, ...(parsedResult?.unscheduledCourses || []).map((c, index): ImportedCourseItem => ({ id: `unscheduled_${index}`, name: c.name, slots: [], source: 'manual' }))],
      mode: applyMode,
      fillAvailableSlots,
      includeWeekend: showWeekend,
      includeEarly: showEarly,
      includeEvening: showEvening,
    });
    onClose();
  };

  const resetPreview = () => {
    setParsedResult(null);
    setEditedSlots([]);
    setEditedCourses([]);
    setErrorMsg(null);
  };

  if (!open) return null;

  const viewTypeLabel =
    parsedResult?.viewType === 'grid'
      ? '週課表網格'
      : parsedResult?.viewType === 'list'
        ? '課程清單表格'
        : parsedResult?.viewType === 'mixed'
          ? '混合格式'
          : '課表資料';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-timetable-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-[#E2E6EC] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between gap-3">
          <div>
            <h2 id="import-timetable-title" className="text-base font-bold text-[#111827]">
              匯入已有課表（自動排除衝堂）
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              辨識完成後可於下方格子再次核對與微調每一節，再套用排除衝堂或自動填入可上課時段。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉視窗"
            className="p-1.5 rounded-md text-[#64748B] hover:text-[#111827] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Privacy / No-password reassurance */}
          <div className="flex items-start gap-2.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#334155]">
            <ShieldCheck className="w-4 h-4 text-[#0F766E] shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              為保護你的帳號安全，本工具<strong className="font-semibold text-[#111827]">絕不會要求輸入交大 E3／單一入口帳號密碼</strong>。請直接從{' '}
              <a
                href="https://cos.nycu.edu.tw/#/checkcourse"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-[#0B3D6B] hover:underline font-medium"
              >
                <span>cos.nycu.edu.tw 確認課表</span>
                <ExternalLink className="w-3 h-3" />
              </a>{' '}
              截圖或複製選課清單文字。<strong>完全免費、免 API Key</strong>；圖片在你的裝置內辨識，不會上傳至伺服器；僅以節次查詢公開課程。
            </div>
          </div>

          {/* Mode Tabs */}
          {!parsedResult && (
            <>
              <div
                role="tablist"
                aria-label="匯入方式"
                className="inline-flex items-center p-0.5 rounded-md bg-[#EEF2F6] text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'screenshot'}
                  onClick={() => {
                    if (busyRef.current) return;
                    setTab('screenshot');
                    setErrorMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded font-medium transition-colors whitespace-nowrap ${
                    tab === 'screenshot'
                      ? 'bg-white text-[#0B3D6B] shadow-sm'
                      : 'text-[#475569] hover:text-[#111827]'
                  }`}
                >
                  <ImageUp className="w-3.5 h-3.5" />
                  <span>上傳課表截圖</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'text'}
                  onClick={() => {
                    if (busyRef.current) return;
                    setTab('text');
                    setErrorMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded font-medium transition-colors whitespace-nowrap ${
                    tab === 'text'
                      ? 'bg-white text-[#0B3D6B] shadow-sm'
                      : 'text-[#475569] hover:text-[#111827]'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>貼上時間代碼</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'saved'}
                  onClick={() => {
                    if (busyRef.current) return;
                    setTab('saved');
                    setErrorMsg(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded font-medium transition-colors whitespace-nowrap ${
                    tab === 'saved'
                      ? 'bg-white text-[#0B3D6B] shadow-sm'
                      : 'text-[#475569] hover:text-[#111827]'
                  }`}
                >
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  <span>從預排課表匯入 ({savedCourses.length})</span>
                </button>
              </div>

              {/* Tab 1: Screenshot Upload */}
              {tab === 'screenshot' && (
                <div className="space-y-3">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) void acceptImageFile(file);
                    }}
                    className={`rounded-md border-2 border-dashed p-5 text-center transition-colors ${
                      dragOver
                        ? 'border-[#0B3D6B] bg-[#EFF4F9]'
                        : 'border-[#CBD5E1] bg-[#FCFDFE]'
                    }`}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void acceptImageFile(file);
                        e.target.value = '';
                      }}
                    />

                    {previewDataUrl ? (
                      <div className="space-y-3">
                        <div className="max-h-64 overflow-auto rounded border border-[#E2E6EC] bg-white p-1.5 flex justify-center">
                          <img
                            src={previewDataUrl}
                            alt="已選擇的課表截圖預覽"
                            className="max-h-60 object-contain"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                          <span className="text-[#475569] truncate max-w-[260px]">{imageName}</span>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="text-[#0B3D6B] hover:underline"
                          >
                            更換截圖
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 py-4">
                        <Upload className="w-7 h-7 text-[#64748B] mx-auto" />
                        <p className="text-sm font-medium text-[#111827]">
                          拖放已確認課表截圖至此，或直接按 Ctrl+V / Cmd+V 貼上
                        </p>
                        <p className="text-xs text-[#64748B]">
                          支援陽明交大確認課表（如 MON–SUN、Y/Z/1–9），請完整截取星期與左側節次。首次辨識需下載免費語言模型。
                        </p>
                        <div className="pt-2">
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md border border-[#0B3D6B] bg-white text-xs font-medium text-[#0B3D6B] hover:bg-[#EFF4F9]"
                          >
                            <ImageUp className="w-3.5 h-3.5" />
                            <span>選擇截圖檔案（PNG / JPG / WebP）</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {previewDataUrl && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleAnalyzeScreenshot()}
                        disabled={parsingImage}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52] disabled:opacity-60"
                      >
                        {parsingImage ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{progress}</span>
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>開始辨識課表</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Text Paste */}
              {tab === 'text' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="paste-timetable-text"
                      className="block text-xs font-medium text-[#475569] mb-1.5"
                    >
                      貼上確認課表、課號或 NYCU 時間代碼（每行一門課）
                    </label>
                    <textarea
                      id="paste-timetable-text"
                      rows={6}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder={'範例：\n514001 微積分甲 M34-ED202[GF]\n計算機概論 T56W2-EC114[GF]\nR78n'}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#D8DEE6] rounded-md text-[#111827] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0B3D6B]"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleParseText}
                      disabled={!pasteText.trim() || parsingImage}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52] disabled:opacity-50"
                    >
                      <span>{parsingImage ? '正在比對官方資料…' : '解析課表'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Tab 3: Sync from Saved Courses */}
              {tab === 'saved' && (
                <div className="space-y-3">
                  {savedCourses.length === 0 ? (
                    <div className="rounded-md border border-[#E2E6EC] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
                      目前「預排課表」中還沒有加入任何課程。你可以先加入幾門課，或改用上傳截圖匯入。
                    </div>
                  ) : (
                    <>
                      <div className="border border-[#E2E6EC] rounded-md divide-y divide-[#EEF2F6] max-h-56 overflow-y-auto">
                        {savedCourses.map((c) => (
                          <div
                            key={c.key}
                            className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-[#111827] truncate">{c.cosName}</div>
                              <div className="text-[11px] text-[#64748B]">
                                {c.depCname} · {c.credit} 學分
                              </div>
                            </div>
                            <span className="font-mono text-[11px] text-[#0B3D6B] shrink-0">
                              {formatSlotKeysCompact(c.slotKeys)}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleLoadFromSaved}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52]"
                        >
                          <span>讀取預排課表並預覽</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {/* Error message */}
          {errorMsg && (
            <div className="rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Verification Preview (shown after successful recognition / parsing) */}
          {parsedResult && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EEF2F6]">
                <div className="text-xs">
                  <span className="font-semibold text-[#111827]">{parsedResult.summary}</span>
                  <span className="ml-2 text-[#64748B]">（格式：{viewTypeLabel}）</span>
                </div>
                <button
                  type="button"
                  onClick={resetPreview}
                  className="text-xs text-[#0B3D6B] hover:underline"
                >
                  重新匯入
                </button>
              </div>

              {parsedResult.warnings.length > 0 && (
                <div className="rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>請特別核對以下提醒</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {parsedResult.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Verification Interactive Grid */}
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
                  <span className="font-medium text-[#111827]">
                    核對已排節次（點擊格子可手動增減，目前共 {editedSlots.length} 節）
                  </span>
                  <span className="font-mono text-[11px] text-[#B45309]">
                    {formatSlotKeysCompact(editedSlots)}
                  </span>
                </div>
                <div className="overflow-x-auto border border-[#E2E6EC] rounded-md bg-white">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E6EC]">
                        <th className="w-20 px-2 py-1 text-left font-medium text-[#64748B] border-r border-[#E2E6EC]">
                          節次
                        </th>
                        {visibleDays.map((day) => (
                          <th
                            key={day.code}
                            className="py-1 px-1 text-center font-medium text-[#334155] border-r last:border-r-0 border-[#E2E6EC]"
                          >
                            {day.short}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visiblePeriods.map((period) => {
                        const timeRange = timeMap.get(period) || DEFAULT_PERIOD_TIMES[period];
                        return (
                          <tr key={period} className="border-b last:border-b-0 border-[#EEF2F6]">
                            <th className="px-2 py-0.5 border-r border-[#E2E6EC] bg-[#F8FAFC] text-left font-normal">
                              <div className="flex items-center justify-between">
                                <span className="font-mono font-medium uppercase text-[#334155]">
                                  {period}
                                </span>
                                <span className="font-mono text-[10px] text-[#64748B] tabular-nums">
                                  {timeRange.split('~')[0]}
                                </span>
                              </div>
                            </th>
                            {visibleDays.map((day) => {
                              const key = `${day.code}${period}`;
                              const occupied = editedSlots.includes(key);
                              const names = slotLabelMap.get(key) || [];
                              return (
                                <td key={key} className="p-0.5 border-r last:border-r-0 border-[#EEF2F6]">
                                  <button
                                    type="button"
                                    onClick={() => togglePreviewSlot(key)}
                                    title={
                                      names.length > 0
                                        ? `${day.label} ${period.toUpperCase()}：${names.join(' / ')}`
                                        : `${day.label} 第 ${period.toUpperCase()} 節`
                                    }
                                    aria-label={`${day.label} 第 ${period.toUpperCase()} 節 ${occupied ? '已排課' : '空堂'}`}
                                    aria-pressed={occupied}
                                    className={`w-full h-6 px-1 rounded-[3px] text-[10px] transition-colors truncate ${
                                      occupied
                                        ? 'bg-[#C2410C] text-white font-medium hover:bg-[#9A3412]'
                                        : 'bg-white text-transparent hover:bg-[#FFF7ED]'
                                    }`}
                                  >
                                    {occupied ? names[0] || '已排' : '·'}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Recognized Courses List */}
              {editedCourses.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[#111827]">
                    辨識出的課程明細（{editedCourses.length} 門）
                  </div>
                  <div className="border border-[#E2E6EC] rounded-md divide-y divide-[#EEF2F6] max-h-40 overflow-y-auto">
                    {editedCourses.map((c) => (
                      <div
                        key={c.id}
                        className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <input aria-label={'修改課名 '+c.name} value={c.name} onChange={e=>setEditedCourses(prev=>prev.map(item=>item.id===c.id?{...item,name:e.target.value,cosId:undefined,rawTime:undefined}:item))} className="font-medium text-[#111827] border border-transparent hover:border-[#CBD5E1] focus:border-[#0B3D6B] rounded px-1 w-full min-w-0" />
                          {!c.cosId && !!c.candidateIds?.length && (
                            <select aria-label={'選擇官方課程 '+c.name} value="" className="block w-full text-xs mt-1 border rounded px-1 py-1 bg-white" onChange={e=>{
                              const official=importCatalog.find(item=>item.cosId===e.target.value);
                              if(official)setEditedCourses(prev=>prev.map(item=>item.id===c.id?{...item,cosId:official.cosId,name:official.cosName,rawTime:official.cosTimeRaw}:item));
                            }}>
                              <option value="">尚未確認，選擇同時段官方課程</option>
                              {c.candidateIds.map(id=>importCatalog.find(item=>item.cosId===id)).filter((item):item is CourseRecord=>!!item).map(item=><option key={item.cosId} value={item.cosId}>{item.cosName} · {item.cosId} · {item.cosTimeRaw}</option>)}
                            </select>
                          )}
                          {c.cosId && (
                            <span className="ml-1.5 font-mono text-[11px] text-[#64748B]">
                              #{c.cosId}
                            </span>
                          )}
                          {c.rawTime && (
                            <span className="ml-1.5 font-mono text-[11px] text-[#94A3B8]">
                              ({c.rawTime})
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[11px] text-[#C2410C] font-medium">
                            {formatSlotKeysCompact(c.slots)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveCourse(c.id)}
                            aria-label={`移除 ${c.name}`}
                            className="p-1 text-[#94A3B8] hover:text-[#B91C1C]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="manual-course" className="text-xs font-medium text-[#111827]">補上遺漏或錯誤的課程（可先移除錯誤項目）</label>
                <div className="flex gap-2">
                  <input id="manual-course" className="flex-1 min-w-0 border rounded px-2 py-2 text-xs" value={manualText} onChange={e=>setManualText(e.target.value)} placeholder="六位課號，或課名 M34" />
                  <button type="button" onClick={handleAddManual} className="px-3 rounded bg-[#0B3D6B] text-white text-xs">加入</button>
                </div>
                {tab === 'screenshot' && <details className="text-xs text-[#64748B]"><summary>查看辨識出的原始文字</summary><pre className="whitespace-pre-wrap max-h-40 overflow-auto">{pasteText}</pre></details>}
              </div>
              {/* Unscheduled courses note */}
              {parsedResult.unscheduledCourses.length > 0 && (
                <div className="text-xs text-[#64748B] bg-[#F8FAFC] border border-[#E2E6EC] rounded-md px-3 py-2">
                  另偵測到無固定節次課程（不會佔用時段）：
                  {parsedResult.unscheduledCourses
                    .map((u) => `${u.name}（${u.reason}）`)
                    .join('、')}
                </div>
              )}

              {/* Replace / Merge option if existing occupied slots exist */}
              {existingOccupiedSlots.length > 0 && (
                <div className="flex items-center gap-4 text-xs text-[#475569] pt-1">
                  <span className="font-medium text-[#111827]">既有已排時段（{existingOccupiedSlots.length} 節）：</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="applyMode"
                      checked={applyMode === 'replace'}
                      onChange={() => setApplyMode('replace')}
                      className="accent-[#0B3D6B]"
                    />
                    <span>覆蓋原本</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="applyMode"
                      checked={applyMode === 'merge'}
                      onChange={() => setApplyMode('merge')}
                      className="accent-[#0B3D6B]"
                    />
                    <span>合併加入</span>
                  </label>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {parsedResult && (
          <div className="px-5 py-3 border-t border-[#E2E6EC] bg-[#F8FAFC] flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md border border-[#D8DEE6] bg-white text-xs font-medium text-[#334155] hover:bg-[#F1F5F9]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => handleCommit(false)}
              disabled={editedSlots.length === 0 && editedCourses.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[#C2410C] bg-white text-xs font-medium text-[#C2410C] hover:bg-[#FFF7ED] disabled:opacity-50"
            >
              <span>僅標記並排除衝堂</span>
            </button>
            <button
              type="button"
              onClick={() => handleCommit(true)}
              disabled={editedSlots.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0B3D6B] text-white text-xs font-medium hover:bg-[#082E52] disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              <span>套用並自動填入空堂為「可上課時段」</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
