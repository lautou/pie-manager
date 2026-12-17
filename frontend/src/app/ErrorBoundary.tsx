// SPDX-License-Identifier: AGPL-3.0-or-later
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import {
  Button, Content, ContentVariants, PageSection, PageSectionVariants,
} from '@patternfly/react-core';
import i18n from '../i18n';
import '../components/common.css';

/** Catches a render error anywhere below it and shows the message with a retry button. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) { /* captured by getDerivedStateFromError */ }
  render() {
    if (this.state.error) {
      return (
        <PageSection hasBodyWrapper={false} variant={PageSectionVariants.default}>
          <Content>
            <Content component={ContentVariants.h2}>{i18n.t('error.generic')}</Content>
            <Content component={ContentVariants.p} className="cmn-error-text">
              {this.state.error.message}
            </Content>
            <Button variant="primary" onClick={() => this.setState({ error: null })}>
              {i18n.t('error.retry')}
            </Button>
          </Content>
        </PageSection>
      );
    }
    return this.props.children;
  }
}
