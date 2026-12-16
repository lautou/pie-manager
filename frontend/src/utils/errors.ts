// SPDX-License-Identifier: AGPL-3.0-or-later

interface AxiosErrorLike {
  response?: { data?: { detail?: unknown } };
}

/**
 * The message to show for a failed action:
 * - a FastAPI `{detail: "..."}` message from an Axios rejection;
 * - a request-validation (422) `detail` list, joined;
 * - otherwise `fallback` (network error, non-Axios throw, etc.). Never an Axios error's own
 *   message, a generic "Request failed with status code 400".
 */
export function extractApiErrorMessage(err: unknown, fallback: string): string {
  const detail = (err as AxiosErrorLike)?.response?.data?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((d) => (d as { msg?: unknown })?.msg).filter((m) => typeof m === 'string');
    if (messages.length) return messages.join(' ; ');
  }
  return fallback;
}
