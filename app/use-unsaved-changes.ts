'use client';
import {useEffect,useRef} from 'react';
import {installUnsavedChangesGuard} from '@/lib/unsaved-changes';
export {confirmDiscardChanges} from '@/lib/unsaved-changes';
export function useUnsavedChanges(dirty:boolean,busy:boolean,label:string){
 const state=useRef({dirty,busy,label});state.current={dirty,busy,label};
 useEffect(()=>installUnsavedChangesGuard(()=>state.current),[]);
}
