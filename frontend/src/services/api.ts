import axios, { InternalAxiosRequestConfig, AxiosResponse } from 'axios'
import { useAuthStore } from '../stores/authStore'
import { detailMessage } from '../utils/apiError'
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

  // Remove the default JSON Content-Type for FormData requests.
  // The browser must set multipart/form-data with the correct boundary.
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    config.headers.delete('Content-Type')
  }

  // Generate a UUID for end-to-end request tracing. Honours any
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
    // Only a request that carried the current token ends the session. One
    // sent with a token that has since been replaced (after a password
    // change, say) says nothing about the session as it is now.
    const sentWith = String(error.config?.headers?.Authorization ?? '').replace(/^Bearer /, '')
    const sentCurrentToken = sentWith !== '' && sentWith === useAuthStore.getState().token
    const isUnAuthorized = error.response?.status === 401 && sentCurrentToken && !isAuthEndpoint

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
  changePassword: async (currentPassword: string, newPassword: string) => {
    const { data } = await api.post('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
    })
    // access_token: a new token for this session, as every older one stops working
    return data as { message?: string; access_token?: string }
  },
  stats: async (): Promise<UserStats> => {
    const { data } = await api.get<UserStats>('/users/me/stats')
    return data
  },
  getDashboardLayout: async (): Promise<DashboardLayout> => {
    const { data } = await api.get<DashboardLayout>('/users/me/dashboard-layout')
    return data
  },
  saveDashboardLayout: async (layout: DashboardLayout): Promise<DashboardLayout> => {
    const { data } = await api.put<DashboardLayout>('/users/me/dashboard-layout', layout)
    return data
  },
}

export interface UserStats {
  total_systems: number
  total_documents: number
  risk_breakdown: Record<string, number>
  compliant_systems: number
}

/** A grid item: `i` is the section id, `x` and `y` its place. */
export interface DashboardLayoutItem {
  i: string
  x?: number
  y?: number
  w?: number
  h?: number
}

export interface DashboardLayout {
  layout: DashboardLayoutItem[]
  hidden?: string[]
}

export interface AISystemRecord {
  id: number
  name: string
  description: string | null
  version: string | null
  use_case: string | null
  sector: string | null
  risk_level: string | null
  compliance_status: string
  compliance_score?: number | null
  created_at: string
  updated_at: string
}

export interface BulkImportResult {
  created: number
  errors: { row?: number; error?: string; [key: string]: unknown }[]
}

export interface ComplianceGapItem {
  requirement: string
  article_reference: string
  status: 'missing' | 'partial' | 'done'
  action_needed: string
}

export interface ComplianceGaps {
  system_id: number
  system_name: string
  risk_level: string
  compliance_status: string
  total_requirements: number
  done_count: number
  partial_count: number
  missing_count: number
  requirements: ComplianceGapItem[]
}

export interface AISystemChange {
  id: number
  ai_system_id: number
  changed_by_id: number
  old_values: Record<string, unknown>
  new_values: Record<string, unknown>
  changed_at: string
}

export interface Paginated<T> {
  items: T[]
  total: number
  skip: number
  limit: number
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
  importCsv: async (file: File): Promise<BulkImportResult> => {
    const form = new FormData()
    form.append('file', file)
    // The request interceptor removes the JSON default for FormData,
    // allowing the browser to set the multipart boundary.
    const { data } = await api.post<BulkImportResult>('/ai-systems/import', form)
    return data
  },
  clone: async (id: number): Promise<AISystemRecord> => {
    const { data } = await api.post<AISystemRecord>(`/ai-systems/${id}/clone`)
    return data
  },
  gaps: async (id: number): Promise<ComplianceGaps> => {
    const { data } = await api.get<ComplianceGaps>(`/ai-systems/${id}/gaps`)
    return data
  },
  history: async (id: number, params: { skip?: number; limit?: number } = {}): Promise<Paginated<AISystemChange>> => {
    const { data } = await api.get<Paginated<AISystemChange>>(`/ai-systems/${id}/history`, { params })
    return data
  },
  setStatus: async (id: number, complianceStatus: string): Promise<AISystemRecord> => {
    const { data } = await api.patch<AISystemRecord>(`/ai-systems/${id}/status`, {
      compliance_status: complianceStatus,
    })
    return data
  },
}

/** Public badge for an AI system. Served by the backend at the site root, like /health. */
export function badgeUrl(systemId: number, format: 'svg' | 'json' = 'svg'): string {
  const origin = /^https?:\/\//.test(API_BASE_URL) ? new URL(API_BASE_URL).origin : window.location.origin
  return `${origin}/badge/${systemId}${format === 'json' ? '?format=json' : ''}`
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
  explain: async (description: string): Promise<RiskExplanation> => {
    const { data } = await api.post<RiskExplanation>('/classification/explain', { description })
    return data
  },
  history: async (page = 1, limit = 10): Promise<ClassificationHistory> => {
    const { data } = await api.get<ClassificationHistory>('/classification/history', { params: { page, limit } })
    return data
  },
  riskFactors: async (): Promise<RiskFactor[]> => {
    const { data } = await api.get<RiskFactor[]>('/classification/risk-factors')
    return data
  },
  /** Re-run the saved questionnaire answers of each system through the classifier. */
  rerun: async (systemIds: number[]): Promise<BulkClassificationResult> => {
    const { data } = await api.post<BulkClassificationResult>('/classification/bulk', { system_ids: systemIds })
    return data
  },
}

export interface RiskExplanation {
  risk_level: string
  confidence: number
  triggered_factors: { factor_id: string; question: string; article: string; triggered_by: string[] }[]
  triggered_keywords: string[]
  relevant_articles: { article: string; title: string; summary: string }[]
  reasons: string[]
  requirements: string[]
  recommendations: string[]
  description_analyzed: string
  disclaimer?: string
}

export interface ClassificationHistory {
  page: number
  limit: number
  total: number
  items: { system_id: number; system_name: string; risk_level: string; timestamp: string }[]
}

export interface RiskFactor {
  id: string
  question: string
  article: string
  triggers_level: string
}

export interface BulkClassificationResult {
  results: {
    system_id: number
    classification?: { risk_level: string; confidence: number } | null
    error?: string | null
  }[]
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
  }): Promise<GeneratedDocument> => {
    const { data } = await api.post<GeneratedDocument>('/documents/generate', request)
    return data
  },
  /** Rename a document. Content edits go through `update`, which keeps versions. */
  rename: async (id: number, title: string): Promise<ComplianceDocumentRecord> => {
    const { data } = await api.patch<ComplianceDocumentRecord>(`/documents/${id}`, { title })
    return data
  },
  /** Move a document through review; the server refuses moves the workflow doesn't allow. */
  setStatus: async (id: number, status: string): Promise<ComplianceDocumentRecord> => {
    const { data } = await api.patch<ComplianceDocumentRecord>(`/documents/${id}/status`, { status })
    return data
  },
  /** Draft the document again with AI. The current text is kept as a version. */
  regenerate: async (id: number, reason?: string): Promise<GeneratedDocument> => {
    const { data } = await api.post<GeneratedDocument>(`/documents/${id}/regenerate`, {
      reason: reason?.trim() || null,
    })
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
  templates: async (): Promise<DocumentTemplate[]> => {
    const { data } = await api.get<DocumentTemplate[]>('/documents/templates')
    return data
  },
  /** A document written by hand rather than generated. */
  create: async (doc: {
    title: string
    document_type: string
    ai_system_id?: number | null
    content?: string | null
  }): Promise<ComplianceDocumentRecord> => {
    const { data } = await api.post<ComplianceDocumentRecord>('/documents/', doc)
    return data
  },
  pdf: async (id: number): Promise<Blob> => {
    const { data } = await api.get<Blob>(`/documents/${id}/pdf`, { responseType: 'blob' })
    return data
  },
  share: async (id: number): Promise<{ share_url: string; expires_in_days: number }> => {
    const { data } = await api.post<{ share_url: string; expires_in_days: number }>(`/documents/${id}/share`)
    return data
  },
  /** Read a shared document. Works signed out: the token is the permission. */
  getShared: async (token: string): Promise<SharedDocument> => {
    const { data } = await axios.get<SharedDocument>(
      buildApiUrl(`/documents/share/${encodeURIComponent(token)}`),
    )
    return data
  },
}

/** What a share link shows: the text, without internal ids or paths. */
export type SharedDocument = Pick<
  ComplianceDocumentRecord,
  'title' | 'document_type' | 'content' | 'version' | 'updated_at'
>

export interface DocumentTemplate {
  type: string
  name: string
  description: string
}

export interface ComplianceDocumentRecord {
  id: number
  title: string
  document_type: string
  status: string
  content: string | null
  file_path?: string | null
  version: string
  ai_system_id: number | null
  created_at: string
  updated_at: string
  /** The content is a template, saved because AI drafting was unavailable */
  is_template?: boolean
}

/** A generated or redrafted document, with why a template was saved instead of an AI draft. */
export interface GeneratedDocument extends ComplianceDocumentRecord {
  notice?: string | null
}

/** The token at the end of a share_url, which the app's own /shared/:token page reads. */
export function shareTokenFromUrl(shareUrl: string): string {
  return shareUrl.split('/').filter(Boolean).pop() ?? ''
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
  unreadCount: async (): Promise<number> => {
    const { data } = await api.get<{ unread_count: number }>('/notifications/unread-count')
    return typeof data?.unread_count === 'number' ? data.unread_count : 0
  },
  deleteRead: () => api.delete('/notifications/read'),
}

// Webhooks: the API posts a signed JSON body to these URLs when an event happens.
export interface Webhook {
  id: number
  url: string
  is_active: boolean
  events: string[]
  created_at: string
}

export const webhooksApi = {
  list: async (): Promise<Webhook[]> => {
    const { data } = await api.get<Webhook[]>('/webhooks')
    return data
  },
  create: async (payload: { url: string; secret?: string; events: string[] }): Promise<Webhook> => {
    const { data } = await api.post<Webhook>('/webhooks', payload)
    return data
  },
  delete: async (id: number) => {
    await api.delete(`/webhooks/${id}`)
  },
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

/** Plain words for stream failures that come without a message. */
const STREAM_STATUS_MESSAGES: Partial<Record<number, string>> = {
  429: 'Too many questions in a short time. Wait a minute, then ask again.',
  502: 'The server is starting up. Try again in a minute.',
  503: 'The answer service is unavailable right now. Try again in a minute.',
  504: 'The server took too long to answer. Try again.',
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
      let detail: unknown
      try {
        detail = (await resp.json()).detail
      } catch {
        /* non-JSON error */
      }
      throw new Error(
        detailMessage(detail) ??
          STREAM_STATUS_MESSAGES[resp.status] ??
          `Couldn't get an answer (error ${resp.status}). Try again.`,
      )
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
  /**
   * Whether "Ask the regulation" can answer. `shared_index` is true when the
   * server also searches a built-in EU AI Act index for every user.
   */
  health: async (): Promise<RagHealth> => {
    const { data } = await api.get<RagHealth>('/rag/health')
    return data
  },
  /** Upload PDFs to the signed-in user's library and rebuild its search index. */
  ingest: async (files: File[], onProgress?: (fraction: number) => void): Promise<RagIngestResult> => {
    const form = new FormData()
    files.forEach((file) => form.append('files', file))
    const { data } = await api.post<RagIngestResult>('/rag/ingest', form, {
      // Indexing a large PDF can take a while after the upload itself
      timeout: 5 * 60 * 1000,
      onUploadProgress: (event) => {
        if (onProgress && event.total) onProgress(event.loaded / event.total)
      },
    })
    return data
  },
  documents: async (): Promise<{ items: RagLibraryDocument[]; total: number }> => {
    const { data } = await api.get<{ items: RagLibraryDocument[]; total: number }>('/rag/documents')
    return data
  },
  deleteDocument: async (id: number): Promise<RagDeleteResult> => {
    const { data } = await api.delete<RagDeleteResult>(`/rag/documents/${id}`)
    return data
  },
  history: async (page = 1, pageSize = 10): Promise<RagHistory> => {
    const { data } = await api.get<RagHistory>('/rag/history', { params: { page, page_size: pageSize } })
    return data
  },
  /** Scale plan: drop every cached answer so the next ask reads the library again. */
  clearCache: async (): Promise<{ status: string; entries_deleted: number }> => {
    const { data } = await api.delete<{ status: string; entries_deleted: number }>('/rag/cache')
    return data
  },
  /** Scale plan: drop the cached answer for one logged question. */
  clearCachedQuestion: async (questionHash: string): Promise<{ status: string; entries_deleted: number }> => {
    const { data } = await api.delete<{ status: string; entries_deleted: number }>(`/rag/cache/${questionHash}`)
    return data
  },
  /** Scale plan: sources whose answers were voted down more than `threshold` of the time. */
  weakSources: async (threshold = 0.3): Promise<RagWeakSources> => {
    const { data } = await api.get<RagWeakSources>('/rag/low-quality-chunks', { params: { threshold } })
    return data
  },
}

export interface RagHealth {
  module: string
  status: string
  index_loaded?: boolean
  shared_index?: boolean
  llm_configured?: boolean
  message?: string
}

export interface RagIngestResult {
  files_processed: number
  chunks_created: number
  index_size_bytes: number
}

export interface RagLibraryDocument {
  id: number
  filename: string
  original_filename: string
  content_type?: string | null
  file_size_bytes: number
  chunks_count: number
  uploaded_by_id?: number | null
  created_at: string
  updated_at: string
}

export interface RagDeleteResult {
  deleted_document_id: number
  documents_remaining: number
  index_rebuilt: boolean
  index_size_bytes: number
}

export interface RagHistoryItem {
  id: number
  question_hash: string
  question_length: number | null
  answer_hash: string | null
  answer_length: number | null
  source_count: number
  created_at: string
}

export interface RagHistory {
  page: number
  page_size: number
  results: RagHistoryItem[]
}

export interface RagWeakSources {
  threshold: number
  low_quality_chunks: { chunk: string; thumbs_down: number; total: number; ratio: number }[]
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
  scanBatch: async (prompts: string[]): Promise<GuardBatchResponse> => {
    const { data } = await api.post<GuardBatchResponse>('/guard/scan/batch', { prompts })
    return data
  },
  /** Run one layer of the guard on its own. Nothing is logged. */
  testLayer: async (prompt: string, mode: GuardTestMode): Promise<GuardTestResponse> => {
    const { data } = await api.post<GuardTestResponse>('/guard/test', { prompt, mode })
    return data
  },
  config: async (): Promise<GuardConfig> => {
    const { data } = await api.get<GuardConfig>('/guard/config')
    return data
  },
  saveConfig: async (config: GuardConfig): Promise<GuardConfig> => {
    const { data } = await api.patch<{ config: GuardConfig }>('/guard/config', config)
    return data.config
  },
  info: async (): Promise<GuardInfo> => {
    const { data } = await api.get<GuardInfo>('/guard/info')
    return data
  },
  exportLogs: async (params: {
    format: 'csv' | 'json'
    decision?: string
    start_date?: string
    end_date?: string
  }): Promise<Blob> => {
    const { data } = await api.get<Blob>('/guard/logs/export', { params, responseType: 'blob' })
    return data
  },
}

export type GuardTestMode = 'regex_only' | 'classifier_only' | 'full'

export interface GuardTestResponse {
  mode: GuardTestMode
  result: Record<string, unknown>
}

export interface GuardBatchResponse {
  results: GuardScanResponse[]
  total: number
  processed: number
}

export interface GuardConfig {
  sanitization_level: 'low' | 'medium' | 'high'
  malicious_threshold: number
  suspicious_threshold: number
}

export interface GuardInfo {
  module: string
  status: string
  device: string
  model_name: string
  sanitization_level: string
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
  auditLogs: async (params: {
    skip?: number
    limit?: number
    decision?: string
    days?: number
  }): Promise<Paginated<GuardAuditLog>> => {
    const { data } = await api.get<Paginated<GuardAuditLog>>('/analytics/audit-logs', { params })
    return data
  },
}

export interface GuardAuditLog {
  id: number
  user_id: number
  prompt_hash: string
  decision: string
  confidence: number
  matched_patterns: string[]
  detection_type: string
  regex_flag: boolean
  regex_score: number
  intent: string
  ml_confidence: number
  combined_score: number
  prompt_length?: number | null
  ip_address?: string | null
  scanned_at: string
  created_at: string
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
