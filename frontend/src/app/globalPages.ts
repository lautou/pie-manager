// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComponentType } from 'react';
import { ChartLineIcon, CogIcon, WrenchIcon } from '@patternfly/react-icons';

/** The app-wide pages, reached from the home page's buttons and from every portfolio's sidebar:
 *  path, label key and the icon of the home page's button. `updateBadge` marks the page that
 *  flags an available update. */
export const GLOBAL_PAGES: { path: string; labelKey: string; icon: ComponentType; updateBadge?: boolean }[] = [
  { path: '/config', labelKey: 'nav.globalConfig', icon: CogIcon },
  { path: '/indicators', labelKey: 'nav.indicators', icon: ChartLineIcon },
  { path: '/system', labelKey: 'nav.systemAdmin', icon: WrenchIcon, updateBadge: true },
];
