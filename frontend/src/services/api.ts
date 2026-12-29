import {
  Teacher,
  Student,
  PaginatedStudents,
  PullRequest,
  TrackingScope,
  SyncLog,
  DashboardCards,
  LeaderboardEntry,
  ActivityData,
  StudentStatistics,
} from '../types';

const API_BASE = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL.replace(/\/+$/, '')}/api`
  : '/api';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export const SLOW_START_MESSAGE = 'The server may be waking up. This can take about a minute.';
export const canUseSessionCookie = new URL(API_BASE, window.location.href).origin === window.location.origin;
const CACHE_TTL_MS = 30_000;
const responseCache = new Map<string, { data: unknown; expiresAt: number }>();

const pending = new Map<string, Promise<unknown>>();
let version = 0;

export function invalidateApiCache() {
  version++;
  responseCache.clear();
  pending.clear();
}

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const isRead = (options.method || 'GET') === 'GET';
  const cacheable = isRead && !endpoint.startsWith('/sync-') && !endpoint.startsWith('/auth/');
  // A directory search owns its abort signal. Never share a cancellable request.
  const share = isRead && !options.signal;
  const token = localStorage.getItem('opentrack_token');
  const key = JSON.stringify([token, endpoint]);
  const cached = responseCache.get(key);
  if (cacheable && cached && Date.now() < cached.expiresAt) return cached.data as T;
  if (share && pending.has(key)) return pending.get(key) as Promise<T>;

  const startVersion = version;
  // Leave enough time for Render Free to wake up. Do not replay login or mutation requests.
  const timeoutMs = endpoint === '/auth/me' || endpoint === '/auth/login' ? 90_000
    : endpoint.startsWith('/dashboard/') ? 30_000 : 0;
  const controller = timeoutMs && !options.signal ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : undefined;
  const work = fetchJson<T>(endpoint, controller ? { ...options, signal: controller.signal } : options, token)
    .catch(error => {
      if (controller?.signal.aborted) throw new ApiError('The server took too long to respond. Please try again.', 408);
      throw error;
    });
  if (share) pending.set(key, work);
  try {
    const data = await work;
    if (!isRead && endpoint !== '/assistant') invalidateApiCache();
    if (cacheable && version === startVersion && !options.signal?.aborted) {
      if (responseCache.size >= 64) responseCache.delete(responseCache.keys().next().value!);
      responseCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    }
    return data;
  } finally {
    window.clearTimeout(timer);
    if (pending.get(key) === work) pending.delete(key);
  }
}

async function fetchJson<T>(endpoint: string, options: RequestInit, token: string | null): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body) headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (response.status === 401 && token === localStorage.getItem('opentrack_token')) {
    // If unauthorized, clear token and notify
    invalidateApiCache();
    localStorage.removeItem('opentrack_token');
    window.dispatchEvent(new Event('auth-unauthorized'));
  }

  if (!response.ok) {
    let errorMsg = `HTTP Error ${response.status}`;
    try {
      const errData = await response.json();
      if (errData && errData.detail) {
        errorMsg = typeof errData.detail === 'string' ? errData.detail : JSON.stringify(errData.detail);
      }
    } catch {
      // ignore
    }
    throw new ApiError(errorMsg, response.status);
  }

  return response.json() as Promise<T>;
}

type Counts = { total: number; merged: number; open: number; closed: number };
export type Comparison = {
  students: (Counts & {
    id: number; name: string; username: string; synced_at: string | null;
    repositories: number; owners: number; external_merged: number; external_closed: number;
    score: number | null; merge_rate: number | null;
    points?: { acceptance: number; volume: number; reach: number } | null;
    missing_stars?: number;
    examples: { repo: string; number: number; title: string; merged: boolean }[];
  })[];
  owners: {
    name: string;
    program_years?: number;
    activity: Record<number, (Counts & {
      credits?: { repo: string; stars: number | null; credited: number; points: number }[];
    }) | undefined>;
    programs: Partial<Record<'gsoc' | 'lfx' | 'outreachy', Record<string, string>>>;
  }[];
  owner_count: number;
};

export const api = {
  ask: (question: string, studentId: number | null, previous: string | undefined, signal: AbortSignal) =>
    request<{
      answer: string;
      comparison?: Comparison;
      choices?: { label: string; username: string; question: string }[];
      rows: { label: string; value: string; student_id?: number; repo?: string; number?: number }[];
    }>('/assistant', {
      method: 'POST', signal,
      body: JSON.stringify({ question, student_id: studentId, previous }),
    }),
  // Wake the public API once while the visitor fills out the form. No polling.
  warmUp: async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 90_000);
    try {
      await fetch(new URL('/', new URL(API_BASE, window.location.href)), {
        credentials: 'omit', signal: controller.signal, cache: 'no-store',
      });
    } catch {
      // Login handles connection failures independently.
    } finally {
      window.clearTimeout(timer);
    }
  },
  // Auth
  login: async (email: string, password: string) => {
    const data = await request<{ access_token: string; expires_in: number; teacher?: Teacher }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    localStorage.setItem('opentrack_token', data.access_token);
    return data;
  },
  logout: async () => {
    try {
      await request('/auth/logout', { method: 'POST' });
    } finally {
      invalidateApiCache();
      localStorage.removeItem('opentrack_token');
    }
  },
  getMe: () => request<Teacher>('/auth/me'),
  updateMe: (data: { full_name: string }) =>
    request<Teacher>('/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  // Students
  getStudents: (
    params?: {
      q?: string;
      is_active?: boolean;
      date_range?: string;
      date_from?: string;
      date_to?: string;
      page?: number;
      limit?: number;
    },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.is_active !== undefined) query.set('is_active', String(params.is_active));
    if (params?.date_range) query.set('date_range', params.date_range);
    if (params?.date_from) query.set('date_from', params.date_from);
    if (params?.date_to) query.set('date_to', params.date_to);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qStr = query.toString();
    return request<PaginatedStudents>(`/students${qStr ? `?${qStr}` : ''}`, { signal });
  },
  getStudent: (id: number) => request<Student>(`/students/${id}`),
  createStudent: (github_username: string, display_name?: string, sync_now = false) =>
    request<Student>(`/students?sync_now=${sync_now}`, {
      method: 'POST',
      body: JSON.stringify({ github_username, display_name }),
    }),
  updateStudent: (id: number, data: { display_name?: string; is_active?: boolean }) =>
    request<Student>(`/students/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteStudent: (id: number, hardDelete = true) =>
    request<{ message: string }>(`/students/${id}?hard_delete=${hardDelete}`, {
      method: 'DELETE',
    }),
  getStudentStatistics: (
    id: number,
    params?: {
      date_range?: string;
      date_from?: string;
      date_to?: string;
      filter_by?: string;
      tz?: string;
    } | string
  ) => {
    let query = new URLSearchParams();
    if (typeof params === 'string') {
      if (params) query.set('date_range', params);
    } else if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
      });
    }
    const qStr = query.toString();
    return request<StudentStatistics>(`/students/${id}/statistics${qStr ? `?${qStr}` : ''}`);
  },

  // Scopes
  getScopes: () => request<TrackingScope[]>('/scopes'),
  createScope: (data: { scope_type: string; scope_value: string; display_name?: string }) =>
    request<TrackingScope>('/scopes', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateScope: (id: number, data: { is_active?: boolean; display_name?: string }) =>
    request<TrackingScope>(`/scopes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteScope: (id: number) => request<{ message: string }>(`/scopes/${id}`, { method: 'DELETE' }),

  // Pull Requests
  getPullRequests: (params?: {
    student_id?: number;
    status?: string;
    organization?: string;
    repository?: string;
    date_from?: string;
    date_to?: string;
    date_range?: string;
    filter_by?: string;
    tz?: string;
    sort_by?: string;
    order?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
      });
    }
    return request<{
      items: PullRequest[];
      total: number;
      page: number;
      limit: number;
      total_pages: number;
    }>(`/pull-requests?${query.toString()}`);
  },

  // Sync
  syncStudent: (id: number, force_full = false, background = true) =>
    request<{ message: string; status: string; job_id?: number; details?: any }>(
      `/students/${id}/sync?force_full=${force_full}&background=${background}`,
      { method: 'POST' }
    ),
  syncAll: (background = true) =>
    request<{ message: string; status: string }>(`/sync-all?background=${background}`, {
      method: 'POST',
    }),
  getSyncLogs: (limit = 30) => request<SyncLog[]>(`/sync-logs?limit=${limit}`),
  getSyncJob: (id: number) =>
    request<{ id: number; student_id: number; status: string; detail?: string }>(`/sync-jobs/${id}`),
  getSyncStatus: () =>
    request<{
      is_syncing: boolean;
      active_students_syncing: number[];
      last_sync: any;
    }>('/sync-status'),

  // Dashboard
  getDashboardSummary: (date_range?: string, date_from?: string, date_to?: string) => {
    const query = new URLSearchParams();
    if (date_range) query.set('date_range', date_range);
    if (date_from) query.set('date_from', date_from);
    if (date_to) query.set('date_to', date_to);
    return request<DashboardCards>(`/dashboard/summary?compact=true&${query.toString()}`);
  },
  getLeaderboard: (limit = 10, sort_by = 'merged', date_range?: string) => {
    const query = new URLSearchParams({ limit: String(limit), sort_by });
    if (date_range) query.set('date_range', date_range);
    return request<LeaderboardEntry[]>(`/dashboard/leaderboard?${query.toString()}`);
  },
  getActivity: (days?: number, date_range?: string) => {
    const query = new URLSearchParams();
    if (days) query.set('days', String(days));
    if (date_range) query.set('date_range', date_range);
    return request<ActivityData>(`/dashboard/activity?compact=true&${query.toString()}`);
  },

  // Reports
  getCsvDownloadUrl: (params?: { student_id?: number; status?: string; date_from?: string; date_to?: string }) => {
    const query = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
      });
    }
    return `${API_BASE}/reports/csv?${query.toString()}`;
  },
};
