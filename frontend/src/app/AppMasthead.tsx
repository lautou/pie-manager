// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from 'react';
import {
  Masthead,
  MastheadBrand,
  MastheadContent,
  MastheadLogo,
  MastheadMain,
} from '@patternfly/react-core';
import LanguageSwitcher from '../components/LanguageSwitcher';
import AppVersion from './AppVersion';
import '../components/common.css';

/**
 * The masthead every layout shares: an optional leading control (the sidebar toggle, a back
 * button), the app name, an optional page title, the backend version and the language switcher.
 * Every screen gets the switcher through this one component.
 */
export default function AppMasthead({ start, title }: { start?: ReactNode; title?: string }) {
  return (
    <Masthead className="cmn-masthead">
      <MastheadMain>
        {start}
        <MastheadBrand><MastheadLogo className="cmn-masthead-logo">
          PIE Manager
        </MastheadLogo></MastheadBrand>
        {title && <span className="cmn-global-title">— {title}</span>}
        <AppVersion />
      </MastheadMain>
      <MastheadContent>
        <div className="cmn-masthead-end"><LanguageSwitcher /></div>
      </MastheadContent>
    </Masthead>
  );
}
