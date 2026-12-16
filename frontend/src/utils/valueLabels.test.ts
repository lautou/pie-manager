// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, it, expect, afterEach } from 'vitest';
import i18n from '../i18n';
import { valueLabel } from './valueLabels';

afterEach(async () => { await i18n.changeLanguage('fr'); });

describe('valueLabel', () => {
  it('shows the stored French value as-is in French', () => {
    expect(valueLabel(i18n.t, 'instrumentType', 'Or physique')).toBe('Or physique');
    expect(valueLabel(i18n.t, 'transactionType', 'Dépôt/Retrait')).toBe('Dépôt/Retrait');
  });

  it('translates the label in English', async () => {
    await i18n.changeLanguage('en');
    expect(valueLabel(i18n.t, 'instrumentType', 'Or physique')).toBe('Physical gold');
    expect(valueLabel(i18n.t, 'instrumentType', 'SICAV/FCP')).toBe('Mutual fund');
    expect(valueLabel(i18n.t, 'feeType', 'Tenue de compte')).toBe('Account fee');
    expect(valueLabel(i18n.t, 'category', 'Frais')).toBe('Fee');
    expect(valueLabel(i18n.t, 'operation', 'Attribution')).toBe('Grant');
  });

  it('falls back to the raw value, or an empty label for no value', async () => {
    await i18n.changeLanguage('en');
    expect(valueLabel(i18n.t, 'feeType', 'Inconnu')).toBe('Inconnu');
    expect(valueLabel(i18n.t, 'feeType', null)).toBe('');
    expect(valueLabel(i18n.t, 'feeType', undefined)).toBe('');
  });
});
