// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from './client';
import { qk } from './queryKeys';
import { invalidateAll, invalidateSnapshotDependents, invalidateSystemSetting } from './invalidation';
import { useInvalidatingMutation } from './mutation';
import type { SyncStatus } from '../types';

export function useAppVersion() {
  return useQuery<{ version: string }>({
    queryKey: qk.appVersion(),
    queryFn: async () => (await apiClient.get<{ version: string }>('/api/admin/version')).data,
    staleTime: Infinity,
  });
}

// ── Admin ──────────────────────────────────────────────────────────────────

export interface TaskStatus {
  task_id: string;
  state: 'PENDING' | 'PROGRESS' | 'SUCCESS' | 'FAILURE';
  current: number;
  total: number;
  date?: string;
  error?: string;
}

export async function triggerRecompute(startDate: string, endDate: string): Promise<string> {
  const res = await apiClient.post<{ task_id: string }>('/api/admin/recompute-snapshots', {
    start_date: startDate,
    end_date: endDate,
  });
  return res.data.task_id;
}

export async function getTaskStatus(taskId: string): Promise<TaskStatus> {
  const res = await apiClient.get<TaskStatus>(`/api/admin/task/${taskId}`);
  return res.data;
}

/**
 * Refreshes what a finished snapshot recompute changed. The recompute runs as a background
 * task, so the page calls this once the polled task reports SUCCESS, not when it starts.
 */
export function useSnapshotsRecomputed(): () => void {
  const qc = useQueryClient();
  return useCallback(() => invalidateSnapshotDependents(qc), [qc]);
}

// ── GitHub update check ───────────────────────────────────────────────────

export interface GitHubUpdateStatus {
  status: 'never' | 'up_to_date' | 'update_available' | 'error';
  current_version: string | null;
  latest_version: string | null;
  release_url: string | null;
  checked_at: string | null;
  error: string | null;
}

export function useGitHubUpdateStatus() {
  return useQuery<GitHubUpdateStatus>({
    queryKey: qk.githubUpdateStatus(),
    queryFn: async () =>
      (await apiClient.get<GitHubUpdateStatus>('/api/admin/github-update-status')).data,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

/** A system setting; `value` is null while the setting has never been saved. */
export interface SystemSetting {
  key: string;
  value: string | null;
}

export function useSystemSetting(key: string) {
  return useQuery<SystemSetting>({
    queryKey: qk.systemSetting(key),
    queryFn: async () =>
      (await apiClient.get<SystemSetting>(`/api/admin/settings/${key}`)).data,
    retry: false,
  });
}

export function useSetSystemSetting() {
  const qc = useQueryClient();
  return useMutation<SystemSetting, Error, { key: string; value: string }>({
    mutationFn: async ({ key, value }) =>
      (await apiClient.put<SystemSetting>(`/api/admin/settings/${key}`, { value })).data,
    onSuccess: (_data, vars) => invalidateSystemSetting(qc, vars.key),
  });
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  return (await apiClient.get<SyncStatus>('/api/admin/sync-status')).data;
}

// Asks the worker for a price sync now; the sync-status polling reports when it finishes.
export async function refreshPrices(): Promise<void> {
  await apiClient.post('/api/admin/refresh-prices');
}

// Computes any daily snapshot missing up to yesterday (run once a new day starts).
export async function fillMissingSnapshots(): Promise<void> {
  await apiClient.post('/api/admin/fill-missing-snapshots');
}

export async function restoreBackup(file: File): Promise<void> {
  const form = new FormData();
  form.append('file', file);
  await apiClient.post('/api/admin/restore', form, { headers: { 'Content-Type': 'multipart/form-data' } });
}

// A restore replaces every table, so every cached screen is refetched.
export const useRestoreBackup = () => useInvalidatingMutation(restoreBackup, invalidateAll);
