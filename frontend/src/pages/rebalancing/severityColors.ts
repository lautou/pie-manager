// SPDX-License-Identifier: AGPL-3.0-or-later
/** Colours of a pool's gap severity, shared by the allocation bars and their legend. */
import { ui } from '../../theme/uiColors';
import type { SeverityLevel } from './rebalancing.utils';

export const SEVERITY_BAR_COLOR: Record<SeverityLevel, string> = { ok: ui.status.success, warning: ui.status.warning, danger: ui.status.danger };
export const SEVERITY_TEXT_COLOR: Record<SeverityLevel, string> = { ok: ui.text.success, warning: ui.text.warning, danger: ui.text.danger };
