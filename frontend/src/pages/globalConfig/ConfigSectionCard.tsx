// SPDX-License-Identifier: AGPL-3.0-or-later
/** One titled section card of Configuration générale, with its description paragraph. */
import type { ReactNode } from 'react';
import { Card, CardBody, CardTitle } from '@patternfly/react-core';
import './globalConfig.css';

interface Props {
  title: ReactNode;
  description: ReactNode;
  children: ReactNode;
}

export default function ConfigSectionCard({ title, description, children }: Props) {
  return (
    <Card className="gc-section-card">
      <CardTitle>{title}</CardTitle>
      <CardBody>
        <p className="gc-section-desc">
          {description}
        </p>
        {children}
      </CardBody>
    </Card>
  );
}
