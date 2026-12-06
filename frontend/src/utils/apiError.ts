import { isAxiosError } from 'axios'

/**
 * A readable message from the `detail` of an API error body, which can be a
 * string, a list of validation errors or an object with a message.
 */
export function detailMessage(detail: unknown): string | undefined {
  if (typeof detail === 'string' && detail) return detail
  // Pydantic validation errors: "Value error, Password must contain: …"
  if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') {
    return String(detail[0].msg).replace(/^Value error,\s*/, '')
  }
  // Some endpoints send { field, message } or { code, message }
  if (detail && typeof detail === 'object' && typeof (detail as { message?: unknown }).message === 'string') {
    return (detail as { message: string }).message || undefined
  }
  return undefined
}

/** The message the API sent back, or the fallback when there isn't one. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (isAxiosError(error)) {
    return detailMessage(error.response?.data?.detail) ?? fallback
  }
  return fallback
}

/**
 * Like apiErrorMessage, for requests made with responseType 'blob' (file
 * downloads): their error bodies arrive as a Blob, so read it as JSON first.
 */
export async function blobErrorMessage(error: unknown, fallback: string): Promise<string> {
  if (isAxiosError(error) && error.response?.data instanceof Blob) {
    try {
      const body = JSON.parse(await error.response.data.text())
      const message = detailMessage(body?.detail)
      if (message) return message
    } catch {
      /* not JSON */
    }
  }
  return apiErrorMessage(error, fallback)
}

/** The HTTP status of a failed request, if there was a response at all. */
export function apiErrorStatus(error: unknown): number | undefined {
  return isAxiosError(error) ? error.response?.status : undefined
}
