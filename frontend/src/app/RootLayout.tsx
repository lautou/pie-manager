// SPDX-License-Identifier: AGPL-3.0-or-later
import { Page } from '@patternfly/react-core';
import PortfolioSelectPage from '../pages/PortfolioSelectPage';
import AppMasthead from './AppMasthead';

/** The portfolio selection screen's shell: masthead only, no sidebar. */
export default function RootLayout() {
  return (
    <Page masthead={<AppMasthead />}>
      <PortfolioSelectPage />
    </Page>
  );
}
