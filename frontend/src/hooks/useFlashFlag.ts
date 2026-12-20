// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from 'react';
import { useUnmountSafeSchedule } from './useUnmountSafeSchedule';

/** How long a save button shows its "saved" state. */
export const SAVED_FLASH_MS = 2000;

/**
 * A flag that `flash()` turns on for `ms` milliseconds, e.g. a "Saved" confirmation. The timer
 * that turns it off is cancelled when the component unmounts.
 */
export function useFlashFlag(ms: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const schedule = useUnmountSafeSchedule();
  const flash = () => {
    setOn(true);
    schedule(() => setOn(false), ms);
  };
  return [on, flash];
}
