'use client';
import {useEffect, useRef, useState} from 'react';
import {decodeCatalogDraft, draftPrefix, encodeCatalogDraft, type EditableCatalogRow, type StoredCatalogDraft} from '@/lib/catalog-drafts';
import {observe,observationId} from './operations-observation-client';

export function useCatalogDrafts(userId: string, enabled: boolean, loaded: boolean, rows: EditableCatalogRow[], revision: number) {
 const [ready, setReady] = useState(false), [candidates, setCandidates] = useState<StoredCatalogDraft[]>([]), [error, setError] = useState(''), [savedAt, setSavedAt] = useState('');
 const initialized = useRef(false), key = useRef(''), recovered = useRef<StoredCatalogDraft | null>(null);
 const readWarning=useRef(''),observationTask=useRef(''),lastObservedSave=useRef('');if(!observationTask.current)observationTask.current=observationId();
 const live = useRef({rows, revision, paused: true}); live.current = {rows, revision, paused: !ready || candidates.length > 0 || !enabled};
 useEffect(() => {
  if (!loaded || initialized.current) return;
  initialized.current = true;
  if (!enabled) {setReady(true); return;}
  const prefix = draftPrefix(userId);
  let tabId = crypto.randomUUID();
  try {tabId = sessionStorage.getItem(prefix + 'tab') || tabId; sessionStorage.setItem(prefix + 'tab', tabId);} catch {}
  key.current = prefix + tabId;
  try {
   const found: StoredCatalogDraft[] = [];
   for (let i = 0; i < localStorage.length; i++) {
    const storedKey = localStorage.key(i); if (!storedKey?.startsWith(prefix)) continue;
    const raw = localStorage.getItem(storedKey)!; const draft = decodeCatalogDraft(raw, userId);
    if (!draft) {readWarning.current='部分本机草稿无法读取，原记录已保留。请及时保存新编辑。';setError(readWarning.current); if (storedKey === key.current) key.current = prefix + crypto.randomUUID(); continue;}
    if (draft.rows.length) found.push({key: storedKey, raw, draft});
   }
   found.sort((a, b) => a.key === key.current ? -1 : b.key === key.current ? 1 : b.draft.savedAt.localeCompare(a.draft.savedAt));
   setCandidates(found);
  } catch {setError('浏览器不允许读取本机草稿，防丢暂存不可用，请按行保存。');}
  setReady(true);
 }, [userId, enabled, loaded]);
 function flush() {
  const snapshot = live.current; if (snapshot.paused || !key.current) return;
  try {
   if (snapshot.rows.some(row => row.dirty)) {
    const raw = encodeCatalogDraft(userId, snapshot.rows, snapshot.revision);
    localStorage.setItem(key.current, raw); setSavedAt(JSON.parse(raw).savedAt);
    const signature=JSON.stringify(snapshot.rows.map(row=>row.dirty));if(lastObservedSave.current!==signature){lastObservedSave.current=signature;observe({taskId:observationTask.current,module:'catalog',type:'draft_saved',action:'catalog_local_draft',changes:[{field:'draftRows',reason:'unknown'}]});}
   } else {
    localStorage.removeItem(key.current); lastObservedSave.current='';setSavedAt('');
    const source = recovered.current;
    if (source && localStorage.getItem(source.key) === source.raw) localStorage.removeItem(source.key);
    recovered.current = null;
   }
   setError(readWarning.current);
  } catch {observe({taskId:observationTask.current,module:'catalog',type:'validation',action:'catalog_local_draft',errorCode:'unavailable'});setError('本机草稿暂存失败，可能空间已满或被禁用；当前输入仍在，请按行保存。');}
 }
 useEffect(() => {flush();}, [rows, revision, ready, candidates.length, enabled]);
 useEffect(() => {
  const persist = () => flush();
  window.addEventListener('beforeunload', persist); window.addEventListener('pagehide', persist);
  return () => {persist(); window.removeEventListener('beforeunload', persist); window.removeEventListener('pagehide', persist);};
 }, [userId]);
 function accept(candidate: StoredCatalogDraft) {observe({taskId:observationTask.current,module:'catalog',type:'restore',action:'catalog_local_draft'});recovered.current = candidate; setCandidates([]);}
 function discard() {
  try {
   for (const candidate of candidates) if (localStorage.getItem(candidate.key) === candidate.raw) localStorage.removeItem(candidate.key);
   observe({taskId:observationTask.current,module:'catalog',type:'cancel',action:'discard_catalog_draft'});setCandidates([]); setError('');
  } catch {setError('无法清除本机草稿，请检查浏览器存储设置。');}
 }
 return {ready, candidates, error, savedAt, accept, discard};
}
