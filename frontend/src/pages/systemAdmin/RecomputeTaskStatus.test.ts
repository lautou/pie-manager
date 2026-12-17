// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect } from 'vitest';
import { taskProgressPct } from './RecomputeTaskStatus';

describe('taskProgressPct', () => {
  it('rounds the completed share to a percentage', () => {
    expect(taskProgressPct({ task_id: 't', state: 'PROGRESS', current: 1, total: 3 })).toBe(33);
  });

  it('is 0 while the total is unknown', () => {
    expect(taskProgressPct({ task_id: 't', state: 'PENDING', current: 0, total: 0 })).toBe(0);
  });
});
