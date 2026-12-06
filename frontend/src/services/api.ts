import axios, { InternalAxiosRequestConfig, AxiosResponse } from 'axios'
import { useAuthStore } from '../stores/authStore'
import { redirectToExpiredLogin } from '../utils/session'

const configuredApiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim()
const API_BASE_URL = configuredApiBaseUrl ? configuredApiBaseUrl.replace(/\/$/, '') : '/api/v1'

// Queue for synchronizing concurrent 401 responses.  When a 401 arrives the
// first request triggers logout + navigation; all other in-flight 401s
// wait for that handler to finish before rejecting with their own error so
// no rejection is silently dropped and no duplicate navigation occurs.
let isHandling401 = false
const pending401s: Array<{
  reject: (reason: unknown) => void
  error: unknown
}> = []

function buildApiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${API_BASE_URL}${normalizedPath}`
}

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
})

// Add auth token and request ID to every request
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = useAuthStore.getState().token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  // Generate a UUID for end-to-end request tracing.  Honours any
  // server-supplied X-Request-ID from previous responses so correlated
  // requests retain the same ID.
  const existingId = config.headers['X-Request-ID']
  config.headers['X-Request-ID'] = existingId || crypto.randomUUID()
  return config
})

const AUTH_ENDPOINTS = ['/auth/login', '/auth/register', '/auth/forgot-password', '/auth/reset-password']

function detailToText(detail: unknown): string | null {
  if (typeof detail === 'string') return detail.trim() || null
  if (Array.isArray(detail)) {
    // FastAPI validation errors: [{ loc, msg, type }, ...]
    const messages = detail
      .map((item) => detailToText(isRecord(item) ? item.msg ?? item.message : item))
      .filter((text): text is string => !!text)
      .map((text) => text.replace(/^Value error, /, ''))
    return messages.length ? Array.from(new Set(messages)).join(' ') : null
  }
  if (isRecord(detail)) return detailToText(detail.message ?? detail.msg ?? detail.detail)
  return null
}

/**
 * A sentence to show for a failed request. Reads FastAPI's `detail` whether
 * it is a string, a list of validation errors or an object, so the UI
 * never shows "[object Object]".
 */
export function getApiErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status
    const detail = detailToText(isRecord(error.response?.data) ? error.response?.data.detail : null)
    if (detail) return detail
    if (!error.response) {
      return error.code === 'ECONNABORTED'
        ? 'The server took too long to answer. It may be waking up; try again in a minute.'
        : 'Can’t reach the server. It may be waking up; try again in a minute.'
    }
    if (status === 502 || status === 503 || status === 504) {
      return 'The server is waking up or busy. Try again in a minute.'
    }
    return fallback
  }
  if (error instanceof Error && error.message) return error.message
  return fallback
}

// Only a 401 on a signed-in request ends the session. Network errors,
// timeouts and 502/503/504 while the hosted server wakes up never do.
api.interceptors.response.use(
  (response: AxiosResponse) => response,
  (error: unknown) => {
    if (!axios.isAxiosError(error)) {
      return Promise.reject(error)
    }
    // Callers that show err.message get the server's explanation.
    error.message = getApiErrorMessage(error, error.message)

    const url = error.config?.url || ''
    const isAuthEndpoint = AUTH_ENDPOINTS.some((endpoint) => url.includes(endpoint))
    const sentToken = !!error.config?.headers?.Authorization
    const isUnAuthorized = error.response?.status === 401 && sentToken && !isAuthEndpoint

    if (isUnAuthorized) {
      if (isHandling401) {
        // Another 401 is already being processed.  Queue this rejection so it
        // fires after the handler completes instead of being silently dropped.
        return new Promise((_, reject) => {
          pending401s.push({ reject, error })
        })
      }

      isHandling401 = true
      const currentError = error

      // Sign out and open the sign-in page, which returns here afterwards.
      useAuthStore.getState().logout()
      redirectToExpiredLogin()

      // Reject all queued promises with their original error so no caller is
      // left hanging after the handler finishes.
      const queue = pending401s.splice(0)
      isHandling401 = false
      queue.forEach(({ reject, error }) => reject(error))

      return Promise.reject(currentError)
    }
    return Promise.reject(error)
  }
)

function isRecord(data: unknown): data is Record<string, unknown> {
  return data !== null && typeof data === 'object' && !Array.isArray(data)
}

function ensureObjectResponse<T extends Record<string, unknown>>(
  data: unknown,
  resourceName: string
): T {
  if (isRecord(data)) {
    return data as T
  }

  throw new Error(`${resourceName} response was empty or invalid.`)
}

function ensureListResponse<T>(
  data: unknown,
  resourceName: string
): T[] {
  if (Array.isArray(data)) {
    return data as T[]
  }

  if (isRecord(data) && Array.isArray(data.items)) {
    return data.items as T[]
  }

  throw new Error(`${resourceName} response was empty or invalid.`)
}

function ensureStringField(
  data: Record<string, unknown>,
  fieldName: string,
  resourceName: string
) {
  if (typeof data[fieldName] !== 'string' || !data[fieldName]) {
    throw new Error(`${resourceName} response was missing ${fieldName}.`)
  }
}

function ensureNumberField(
  data: Record<string, unknown>,
  fieldName: string,
  resourceName: string
) {
  if (typeof data[fieldName] !== 'number') {
    throw new Error(`${resourceName} response was missing ${fieldName}.`)
  }
}

interface ClassificationResponse extends Record<string, unknown> {
  risk_level: string
  confidence: number
  reasoning?: string
  reasons: string[]
  requirements: string[]
  next_steps: string[]
}

export interface RagSource {
  title: string
  excerpt: string
}

export interface RagQueryResponse extends Record<string, unknown> {
  answer: string
  sources?: RagSource[]
  answer_id?: string
}

function ensureStringArrayField(
  data: Record<string, unknown>,
  fieldName: string,
  resourceName: string
) {
  if (!Array.isArray(data[fieldName])) {
    throw new Error(`${resourceName} response was missing ${fieldName}.`)
  }
}

// Auth API
export const authApi = {
  login: async (email: string, password: string) => {
    const formData = new URLSearchParams()
    formData.append('username', email)
    formData.append('password', password)
    const { data } = await api.post('/auth/login', formData, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    })
    return data
  },
  register: async (userData: {
    email: string
    password: string
    full_name?: string
    company_name?: string
  }) => {
    const { data } = await api.post('/auth/register', userData)
    return data
  },
  getMe: async (token?: string) => {
    const { data } = await api.get('/auth/me', {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
    return data
  },
  updateMe: async (payload: {
  full_name?: string
  company_name?: string
  onboarding_completed?: boolean
}) => {
  const { data } = await api.patch('/users/me', payload)
  return data
},
}

// AI Systems API
export const aiSystemsApi = {
  list: async (params?: {
    sort_by?: string
    order?: string
    page?: number
    limit?: number
    search?: string
    risk_level?: string
    compliance_status?: string
  }) => {
    // The backend pages with skip/limit (default limit 50); callers pass a 1-based page.
    const { page, ...rest } = params ?? {}
    const query = page && page > 1 ? { ...rest, skip: (page - 1) * (rest.limit ?? 50) } : rest
    const { data } = await api.get('/ai-systems/', { params: query })
    return ensureListResponse(data, 'AI systems')
  },
  get: async (id: number) => {
    const { data } = await api.get(`/ai-systems/${id}`)
    return data
  },
  create: async (system: {
    name: string
    description?: string
    use_case?: string
    sector?: string
  }) => {
    const { data } = await api.post('/ai-systems/', system)
    return data
  },
  update: async (id: number, system: Record<string, unknown>) => {
    const { data } = await api.put(`/ai-systems/${id}`, system)
    return data
  },
  delete: async (id: number) => {
    await api.delete(`/ai-systems/${id}`)
  },
  exportCsv: async () => {
    const token = useAuthStore.getState().token
    const { data } = await api.get('/ai-systems/export', {
      responseType: 'blob',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
    return data
  },
}

// Checklist ticks for an assessed system, { item_id: done }. Returns the updated system.
export const saveChecklist = async (id: number, progress: Record<string, boolean>) => {
  const { data } = await api.put(`/ai-systems/${id}/checklist`, progress)
  return data
}

// Classification API
export const classificationApi = {
  classify: async (data: Record<string, unknown>) => {
    const response = await api.post('/classification/classify', data)
    const responseData = ensureObjectResponse<Record<string, unknown>>(
      response.data,
      'Classification'
    )
    ensureStringField(responseData, 'risk_level', 'Classification')
    ensureNumberField(responseData, 'confidence', 'Classification')
    ensureStringArrayField(responseData, 'reasons', 'Classification')
    ensureStringArrayField(responseData, 'requirements', 'Classification')
    ensureStringArrayField(responseData, 'next_steps', 'Classification')
    return responseData as ClassificationResponse
  },
  classifyAndSave: async (systemId: number, data: Record<string, unknown>) => {
    const response = await api.post(`/classification/classify/${systemId}`, data)
    const responseData = ensureObjectResponse<Record<string, unknown>>(
      response.data,
      'Classification'
    )
    ensureStringField(responseData, 'risk_level', 'Classification')
    ensureNumberField(responseData, 'confidence', 'Classification')
    ensureStringArrayField(responseData, 'reasons', 'Classification')
    ensureStringArrayField(responseData, 'requirements', 'Classification')
    ensureStringArrayField(responseData, 'next_steps', 'Classification')
    return responseData as ClassificationResponse
  },
}

// Documents API
export const documentsApi = {
  list: async (params?: { skip?: number; limit?: number }) => {
    const { data } = await api.get('/documents/', { params })
    return ensureListResponse(data, 'Documents')
  },
  get: async (id: number) => {
    const { data } = await api.get(`/documents/${id}`)
    return data
  },
  generate: async (request: {
    document_type: string
    ai_system_id: number
  }) => {
    const { data } = await api.post('/documents/generate', request)
    return data
  },
  update: async (id: number, data: { content: string }) => {
    const { data: response } = await api.put(`/documents/${id}`, data)
    return response
  },
  delete: async (id: number) => {
    await api.delete(`/documents/${id}`)
  },
  getVersions: async (documentId: number) => {
    const { data } = await api.get(`/documents/${documentId}/versions`)
    return data
  },
  getDiff: async (documentId: number, v1: number, v2: number) => {
    const { data } = await api.get(`/documents/${documentId}/diff`, {
      params: { v1, v2 },
    })
    return data
  },
}

// Notifications API
export const notificationsApi = {
  list: (unreadOnly = false) =>
    api.get(`/notifications?unread_only=${unreadOnly}`).then((r: AxiosResponse) => r.data.items),
  markRead: (ids: number[]) =>
    api.post('/notifications/read', { ids }),
  markAllRead: () =>
    api.post('/notifications/read-all'),
  delete: (id: number) =>
    api.delete(`/notifications/${id}`),
}

// ---------------------------------------------------------------------------
// RAG Intelligence API
// ---------------------------------------------------------------------------

export interface RagCitation {
  source: string
  excerpt: string
}

export interface RagStreamMeta {
  answer_id: string
  model: string
  citations: RagCitation[]
}

export interface RagStreamDone {
  finish_reason: string
  duration_ms: number
}

export interface RagStreamError {
  code: string
  message: string
}

export interface RagStreamCallbacks {
  onMeta?: (meta: RagStreamMeta) => void
  onToken?: (delta: string) => void
  onDone?: (done: RagStreamDone) => void
  onError?: (error: RagStreamError) => void
}

/**
 * Parse a buffer of SSE text into discrete (event, data) frames.
 * Returns the parsed events plus any trailing partial frame that should
 * be carried into the next chunk.
 */
function parseSseBuffer(
  buffer: string,
): { events: Array<{ event: string; data: string }>; remainder: string } {
  const events: Array<{ event: string; data: string }> = []
  // Frames are separated by a blank line (\n\n). Anything after the last
  // \n\n is a partial frame to carry forward.
  const lastSep = buffer.lastIndexOf('\n\n')
  if (lastSep === -1) {
    return { events, remainder: buffer }
  }
  const complete = buffer.slice(0, lastSep)
  const remainder = buffer.slice(lastSep + 2)

  for (const block of complete.split('\n\n')) {
    if (!block.trim()) continue
    let event: string | null = null
    let data: string | null = null
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) event = line.slice(7).trim()
      else if (line.startsWith('data: ')) data = line.slice(6)
    }
    if (event && data !== null) events.push({ event, data })
  }
  return { events, remainder }
}

export const ragApi = {
  /**
   * Stream a regulatory answer as Server-Sent Events.
   *
   * Uses `fetch` + ReadableStream rather than EventSource because EventSource
   * is GET-only. The `signal` lets the caller abort the request (Stop button);
   * the backend honours abort and stops generating tokens.
   *
   * Returns a promise that resolves when the stream ends naturally (after
   * `done`) or rejects if the request fails before any events arrive. Stream
   * events are surfaced through the callbacks, not the return value.
   */
  query: async (question: string) => {
    const { data } = await api.post('/rag/query', {
      question,
    })
    const responseData = ensureObjectResponse<Record<string, unknown>>(
      data,
      'RAG answer'
    )
    ensureStringField(responseData, 'answer', 'RAG answer')
    return responseData as RagQueryResponse
  },
  feedback: async (payload: { answer_id: string; vote: 'up' | 'down' }) => {
    const { data } = await api.post('/rag/feedback', {
      answer_id: payload.answer_id,
      vote: payload.vote,
    })
    return data
  },
  streamQuery: async (
    question: string,
    callbacks: RagStreamCallbacks,
    signal?: AbortSignal,
  ): Promise<void> => {
    const token = useAuthStore.getState().token
    const requestId = crypto.randomUUID()
    const resp = await fetch(buildApiUrl('/rag/query/stream'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Request-ID': requestId,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ question }),
      signal,
    })

    if (!resp.ok || !resp.body) {
      let detail: string | undefined
      try {
        detail = (await resp.json()).detail
      } catch {
        /* non-JSON error */
      }
      throw new Error(detail || `RAG stream failed with status ${resp.status}`)
    }

    const reader = resp.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''

    try {
      for (;;) {
        
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        const { events, remainder } = parseSseBuffer(buffer)
        buffer = remainder
        for (const { event, data } of events) {
          try {
            const parsed = JSON.parse(data)
            if (event === 'meta') callbacks.onMeta?.(parsed)
            else if (event === 'token') callbacks.onToken?.(parsed.delta)
            else if (event === 'done') callbacks.onDone?.(parsed)
            else if (event === 'error') callbacks.onError?.(parsed)
          } catch {
            /* malformed JSON in a frame — skip rather than abort */
          }
        }
      }
    } finally {
      reader.releaseLock()
    }
  },
}


// Health API — uses root URL, not /api/v1
export interface HealthResponse {
  status: "healthy" | "degraded";
  database: "connected" | "disconnected";
  version: string;
  service: string;
}

// /health is served at the backend root, not under /api/v1. With an absolute
// VITE_API_BASE_URL use that origin; otherwise the dev server proxies /health.
const HEALTH_URL = /^https?:\/\//.test(API_BASE_URL)
  ? `${new URL(API_BASE_URL).origin}/health`
  : '/health'

export const checkHealth = async (): Promise<HealthResponse> => {
  const response = await axios.get<HealthResponse>(HEALTH_URL)
  return response.data;
}

export interface GuardScanResponse {
  decision: 'allow' | 'sanitize' | 'block' | string
  confidence: number
  reasoning: string
  sanitized_prompt?: string | null
  matched_patterns?: string[]
}

// Guard explainability (issue #77). Per-token attribution returned by SHAP/LIME.
export interface GuardTokenAttribution {
  token: string
  attribution: number
  char_span: [number, number]
}

export interface GuardExplainResponse {
  predicted_label: string
  predicted_proba: number
  base_value: number
  tokens: GuardTokenAttribution[]
  method: 'shap' | 'lime'
  model_version: string
  latency_ms: number
}

// Matches backend GuardScanLogResponse: the log keeps a SHA-256 hash of the
// prompt, never the prompt itself.
export interface GuardScanLog {
  id: number
  prompt_hash: string
  decision: 'allow' | 'sanitize' | 'block'
  confidence: number
  matched_patterns: string[]
  created_at: string
}

export interface GuardHistoryResponse {
  items: GuardScanLog[]
  limit: number
  next_cursor: string | null
}

export const guardApi = {
  scan: async (prompt: string): Promise<GuardScanResponse> => {
    const { data } = await api.post('/guard/scan', { prompt })
    const responseData = ensureObjectResponse<Record<string, unknown>>(
      data,
      'Guard scan'
    )
    ensureStringField(responseData, 'decision', 'Guard scan')
    ensureNumberField(responseData, 'confidence', 'Guard scan')
    ensureStringField(responseData, 'reasoning', 'Guard scan')
    return responseData as unknown as GuardScanResponse
  },
  explain: async (
    text: string,
    opts: { method?: 'shap' | 'lime'; maxEvals?: number } = {},
  ): Promise<GuardExplainResponse> => {
    const { data } = await api.post('/guard/explain', {
      text,
      method: opts.method ?? 'shap',
      max_evals: opts.maxEvals ?? 200,
    })
    return data
  },
  stats: async (window: GuardStatsWindow = '7d'): Promise<GuardStatsResponse> => {
    const { data } = await api.get<GuardStatsResponse>('/guard/stats', { params: { window } })
    return data
  },
}

export type GuardStatsWindow = '24h' | '7d' | '30d' | 'all'

export interface GuardStatsBreakdown {
  count: number
  pct: number
}

export interface GuardStatsResponse {
  window: string
  total_scans: number
  by_decision: Record<string, GuardStatsBreakdown>
  by_detection_type: Record<string, GuardStatsBreakdown>
  top_matched_patterns: { pattern: string; count: number }[]
  scans_per_day: { date: string; count: number; allow: number; sanitize: number; block: number }[]
}

export interface ComplianceWidgetSummary {
  total: number
  compliant: number
  pending_review: number
  high_risk: number
  documents_missing: number
}

export const analyticsApi = {
  summary: async () => {
    const { data } = await api.get('/analytics/summary')
    return data
  },
  widgetSummary: async (): Promise<ComplianceWidgetSummary> => {
    const { data } = await api.get('/analytics/summary')
    const responseData = ensureObjectResponse<Record<string, unknown>>(
      data,
      'Analytics summary'
    )
    const widget = responseData.widget_summary
    if (!widget || typeof widget !== 'object') {
      throw new Error('Analytics summary response was missing widget_summary.')
    }
    return widget as ComplianceWidgetSummary
  },
  complianceTimeline: async (systemId: number, days = 30) => {
    const { data } = await api.get('/analytics/compliance-timeline', {
      params: { system_id: systemId, days },
    })
    return data
  },
  systemRisk: async () => {
    const { data } = await api.get('/analytics/system-risk')
    return data
  },
}

export const guardHistoryApi = {
  list: async (params?: {
    cursor?: string | null
    limit?: number
    decision?: string
    intent?: string
  }): Promise<GuardHistoryResponse> => {
    const { data } = await api.get<GuardHistoryResponse>(
      '/guard/history',
      { params }
    )

    return data
  },
}

export default api
