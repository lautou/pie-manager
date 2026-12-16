// SPDX-License-Identifier: AGPL-3.0-or-later
import i18n from '../i18n';

interface AxiosErrorLike {
  response?: { data?: { detail?: unknown } };
}

/** A backend error detail (`app/core/errors.py`): `code` keys `apiErrors.<code>` in the locales. */
interface CodedDetail {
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
  if (isCodedDetail(detail)) {
    return i18n.t(`apiErrors.${detail.code}`, { ...detail.params, defaultValue: detail.message });
  }
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((d) => translateValidationItem(d as ValidationItem)).filter((m) => m !== undefined);
    if (messages.length) return messages.join(' ; ');
  }
  return fallback;
}
