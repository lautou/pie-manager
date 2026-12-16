// SPDX-License-Identifier: AGPL-3.0-or-later
/** One titled section card of Configuration générale, with its description paragraph. */
import type { ReactNode } from 'react';
import { Card, CardBody, CardTitle } from '@patternfly/react-core';

interface Props {
  title: ReactNode;
  description: ReactNode;
  children: ReactNode;
}

export default function ConfigSectionCard({ title, description, children }: Props) {
  return (
    <Card style={{ marginBottom: '1.5rem' }}>
      <CardTitle>{title}</CardTitle>
      <CardBody>
        <p style={{ fontSize: '0.85rem', color: '#6A6E73', marginBottom: '1rem' }}>
          {description}
        </p>
        {children}
      </CardBody>
    </Card>
  );
}
