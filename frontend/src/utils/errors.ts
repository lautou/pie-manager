// SPDX-License-Identifier: AGPL-3.0-or-later
import i18n from '../i18n';

interface AxiosErrorLike {
  response?: { data?: { detail?: unknown } };
}

/** A backend error detail (`app/core/errors.py`): `code` keys `apiErrors.<code>` in the locales. */
export interface CodedDetail {
  code: string;
  message: string;
  params?: Record<string, unknown>;
}

/** One item of a request-validation (422) detail list; `type` is a code for custom validators. */
interface ValidationItem {
  type?: unknown;
  msg?: unknown;
  ctx?: Record<string, unknown>;
}

const isCodedDetail = (detail: unknown): detail is CodedDetail =>
  typeof detail === 'object' && detail !== null && !Array.isArray(detail)
  && typeof (detail as CodedDetail).code === 'string' && typeof (detail as CodedDetail).message === 'string';

/**
 * A coded detail in the UI language: its `apiErrors.<code>` translation, else its English
 * `message`. A param holding a list of coded details (a rejected import row's own errors) is
 * translated item by item and joined.
 */
export function translateCodedDetail(detail: CodedDetail): string {
  const params = Object.fromEntries(Object.entries(detail.params ?? {}).map(([key, value]) => [
    key,
    Array.isArray(value) && value.every(isCodedDetail) ? value.map(translateCodedDetail).join(' ; ') : value,
  ]));
  return i18n.t(`apiErrors.${detail.code}`, { ...params, defaultValue: detail.message });
}

const translateValidationItem = (item: ValidationItem): string | undefined => {
  const key = `apiErrors.${String(item?.type)}`;
  if (typeof item?.type === 'string' && i18n.exists(key)) return i18n.t(key, { ...item.ctx });
  return typeof item?.msg === 'string' ? item.msg : undefined;
};

/**
 * The message to show for a failed action:
 * - a coded `{detail: {code, message, params}}`, translated via `apiErrors.<code>`, else its
 *   English `message`;
 * - a plain string `detail`;
 * - a request-validation (422) `detail` list, each item translated when its `type` has an
 *   `apiErrors` key, else its own `msg`, joined;
 * - otherwise `fallback` (network error, non-Axios throw, etc.). Never an Axios error's own
 *   message, a generic "Request failed with status code 400".
 */
export function extractApiErrorMessage(err: unknown, fallback: string): string {
  const detail = (err as AxiosErrorLike)?.response?.data?.detail;
  if (isCodedDetail(detail)) return translateCodedDetail(detail);
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((d) => translateValidationItem(d as ValidationItem)).filter((m) => m !== undefined);
    if (messages.length) return messages.join(' ; ');
  }
  return fallback;
}
