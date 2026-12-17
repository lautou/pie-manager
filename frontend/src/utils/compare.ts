// SPDX-License-Identifier: AGPL-3.0-or-later

/** Compares two strings in French collation order (accents, case), the order every text sort
 *  uses: product names and the French values the backend stores are French. */
export const compareText = (a: string, b: string): number => a.localeCompare(b, 'fr');
