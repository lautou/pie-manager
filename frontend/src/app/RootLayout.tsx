// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  Masthead,
  MastheadLogo,
  MastheadMain,
  MastheadContent,
  MastheadBrand,
  Page,
} from '@patternfly/react-core';
import LanguageSwitcher from '../components/LanguageSwitcher';
import PortfolioSelectPage from '../pages/PortfolioSelectPage';
import AppVersion from './AppVersion';
import '../components/common.css';

/** The portfolio selection screen's shell: masthead only, no sidebar. */
export default function RootLayout() {
  const masthead = (
    <Masthead className="cmn-masthead">
      <MastheadMain>
        <MastheadBrand><MastheadLogo className="cmn-masthead-logo">
          PIE Manager
        </MastheadLogo></MastheadBrand>
        <AppVersion />
      </MastheadMain>
      <MastheadContent>
        <div className="cmn-masthead-end"><LanguageSwitcher /></div>
      </MastheadContent>
    </Masthead>
  );
  return (
    <Page masthead={masthead}>
      <PortfolioSelectPage />
    </Page>
  );
}
