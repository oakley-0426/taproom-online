'use client';
import {useContext} from 'react';
import {WorkspaceUser} from './workspace-settings';
import {canPrepareOrder,hasAdministratorAccess,type PermissionSubject} from '@/lib/permissions';
import './supplier-internal.css';

// Match the existing order review permissions in lib/supplier-review.ts.
export function canReviewSupplierSubmissions(user?:PermissionSubject|null){
  const permissions=['supplier.view','supplier.contacts','beer.view','beer.edit','purchase.view','purchase.edit'] as const;
  return !!user&&permissions.every(permission=>canPrepareOrder(user,permission));
}

/** Internal navigation only. Never render this component in the supplier portal. */
export default function SupplierInternalLinks({user}:{user?:PermissionSubject}){
  const activeUser=useContext(WorkspaceUser);
  const accounts=hasAdministratorAccess(user??activeUser);
  const submissions=canReviewSupplierSubmissions(user??activeUser);
  if(!accounts&&!submissions)return null;
  return <nav className="supplier-internal-links" aria-label="供应商内部办理">
    {accounts&&<a href="/supplier-accounts">供应商账号管理</a>}
    {submissions&&<a href="/supplier-submissions">供应商资料审核</a>}
  </nav>;
}
