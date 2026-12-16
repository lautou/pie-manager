// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Display labels for values the backend stores and compares in French ('Actif', 'Or physique',
 * 'Courtage', 'Achat'...). Only the label is translated: the value sent to or compared with
 * the API never changes. A value with no translation is shown as-is.
 */
import type { TFunction } from 'i18next';

export type ValueKind = 'category' | 'instrumentType' | 'feeType' | 'operation' | 'transactionType';

export const valueLabel = (t: TFunction, kind: ValueKind, value: string | null | undefined): string =>
  value ? t(`values.${kind}.${value}`, { defaultValue: value }) : '';
