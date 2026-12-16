'use client';

import {createContext, useContext, type ReactNode} from 'react';

import type {PermissionSubject} from '@/lib/permissions';

export const WorkspaceUser=createContext<PermissionSubject|null>(null);

type Settings = {startedAt: string | null; supplierLogin: boolean};
const WorkspaceSettings = createContext<Settings>({startedAt: null, supplierLogin: true});

export function WorkspaceSettingsProvider({settings, children}: {settings: Settings; children: ReactNode}) {
  return <WorkspaceSettings.Provider value={settings}>{children}</WorkspaceSettings.Provider>;
}

export function useWorkspaceSettings() {
  return useContext(WorkspaceSettings);
}
