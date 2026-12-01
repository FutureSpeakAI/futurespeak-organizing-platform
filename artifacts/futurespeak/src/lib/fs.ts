import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';
import {
  usePerformAction,
  useGetSite,
  useGetSession,
  getGetWorkspaceQueryKey,
  getGetSessionQueryKey,
  getSession,
  type ActionResult,
  type ContentRecord,
  type FlexibleData,
} from '@workspace/api-client-react';
import { format, formatDistanceToNowStrict } from 'date-fns';

export const FALLBACK_NAME = 'FutureSpeak.AI';

export function errMsg(e: unknown): string {
  if (!e) return 'Something went wrong.';
  const anyE = e as { data?: unknown; message?: string; status?: number };
  const d = anyE.data as { message?: string; error?: string } | null | undefined;
  if (d && typeof d === 'object') {
    if (d.message) return d.message;
    if (d.error) return d.error;
  }
  if (anyE.message) return anyE.message;
  return 'Something went wrong.';
}
export function errStatus(e: unknown): number | undefined {
  return (e as { status?: number })?.status;
}

export const str = (d: FlexibleData | undefined, k: string): string => {
  const v = d?.[k];
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
};
export const arr = (d: FlexibleData | undefined, k: string): string[] => {
  const v = d?.[k];
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
};
export const num = (d: FlexibleData | undefined, k: string): number | undefined => {
  const v = d?.[k];
  return typeof v === 'number' ? v : undefined;
};

export function safeReturn(r: string | null | undefined, fallback = '/account'): string {
  if (!r) return fallback;
  if (!r.startsWith('/') || r.startsWith('//') || r.startsWith('/\\')) return fallback;
  if (r.startsWith('/account/login') || r.startsWith('/account/register')) return fallback;
  return r;
}
export function qp(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}
export function here(): string {
  return window.location.pathname + window.location.search + window.location.hash;
}

/** Hash destinations must remain visible below the actual sticky header. */
export function revealDestination(el: HTMLElement) {
  const header = document.querySelector('header');
  el.style.scrollMarginTop = `${(header?.getBoundingClientRect().height ?? 80) + 20}px`;
  const target = el.id === 'discussion' ? el.querySelector<HTMLElement>('h2') ?? el : el;
  if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'start', behavior: 'instant' });
}

export function fmtDate(s?: string, f = 'MMM d, yyyy'): string {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return format(d, f);
}
export function ago(s?: string): string {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return formatDistanceToNowStrict(d, { addSuffix: true });
}
export function readMins(body: string): number {
  return Math.max(1, Math.round(body.split(/\s+/).length / 230));
}

export function hexToHsl(hex?: string): string | null {
  if (!hex) return null;
  const m = hex.trim().replace('#', '');
  const full = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

/* ---------- Better Auth ---------- */
export async function authFetch<T = Record<string, unknown>>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(`/api/auth/${path}`, {
    method,
    credentials: 'include',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const d = data as { message?: string; error?: string; code?: string } | null;
    const msg = (d && typeof d === 'object' && (d.message || d.error || d.code)) || (typeof data === 'string' && data) || `Request failed (${res.status})`;
    throw new Error(String(msg));
  }
  return data as T;
}

export async function downloadFile(url: string, filename: string): Promise<void> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) {
    let m = `Download failed (${res.status})`;
    try { const j = await res.json(); m = j.message || j.error || m; } catch { /* ignore */ }
    throw new Error(m);
  }
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
}

/* ---------- pending comments ---------- */
const pk = (root: string) => `fs:pending:${root}`;
export const pending = {
  get: (root: string) => { try { return sessionStorage.getItem(pk(root)) ?? ''; } catch { return ''; } },
  set: (root: string, v: string) => { try { v ? sessionStorage.setItem(pk(root), v) : sessionStorage.removeItem(pk(root)); } catch { /* ignore */ } },
};

/* ---------- site/session ---------- */
export function useSite() {
  const q = useGetSite({ query: { staleTime: 60_000, queryKey: ['/api/site'] } });
  return q;
}
export function useMe() {
  return useGetSession({ query: { staleTime: 15_000, queryKey: ['/api/session'] } });
}
/** Privileged actions need proof of two-factor in THIS session, not just enrollment. */
export function mfaState(me: unknown): { enrolled: boolean; verified: boolean } {
  const m = (me ?? {}) as { twoFactorEnabled?: boolean; mfaVerified?: boolean };
  return { enrolled: !!m.twoFactorEnabled, verified: m.mfaVerified === true };
}
export const STAFF = ['owner', 'administrator', 'editor', 'moderator', 'organizer'];
export function hasRole(roles: string[] | undefined, ...want: string[]) {
  if (!roles) return false;
  if (roles.includes('owner') || roles.includes('administrator')) return true;
  return want.some((w) => roles.includes(w));
}

/* ---------- actions ---------- */
export function useAct() {
  const m = usePerformAction();
  const qc = useQueryClient();
  const ref = useRef(m.mutateAsync);
  ref.current = m.mutateAsync;
  const run = useCallback(
    async (action: string, id?: string, value?: FlexibleData, kind?: string): Promise<ActionResult> => {
      const r = await ref.current({ data: { action, id, kind, value } });
      qc.invalidateQueries({ queryKey: ['/api/records'] });
      if (id) qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).includes(id) });
      qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      return r;
    },
    [qc],
  );
  return { run, pending: m.isPending };
}

export function interacted(ws: { interactions?: FlexibleData[] } | undefined, recordId: string, type: string) {
  return !!ws?.interactions?.some((i) => i.recordId === recordId && i.type === type);
}

type Linkable = Pick<ContentRecord, 'kind' | 'id'> & { parent?: string; data?: FlexibleData };
export function recordHref(r: Linkable): string {
  switch (r.kind) {
    case 'comment': return r.parent ? `/community/${r.parent}#c-${r.id}` : '#';
    case 'task': {
      const ev = r.data?.eventId, ini = r.data?.initiativeId;
      if (typeof ini === 'string' && ini) return `/initiatives/${ini}`;
      if (typeof ev === 'string' && ev) return `/events/${ev}`;
      return '#';
    }
    case 'person': return `/people/${r.id}`;
    case 'article': return `/news/${r.id}`;
    case 'topic': return `/community/${r.id}`;
    case 'initiative': return `/initiatives/${r.id}`;
    case 'event': return `/events/${r.id}`;
    case 'issue': return `/issues/${r.id}`;
    case 'issue-update': return r.parent ? `/issues/${r.parent}#update-${r.id}` : '#';
    default: return '#';
  }
}

export const INTEGRATION_OK = ['ready', 'configured', 'active', 'ok', 'enabled', 'connected'];
export function integrationLabel(status: string): string {
  const s = status.toLowerCase();
  if (s === 'configured_unverified') return 'configured, not tested';
  return s.replace(/_/g, ' ');
}
export function integration(list: { name: string; status: string; detail: string }[] | undefined, name: string) {
  const i = list?.find((x) => x.name.toLowerCase().includes(name));
  const st = (i?.status ?? '').toLowerCase();
  return { found: !!i, ok: !!i && INTEGRATION_OK.includes(st), usable: !!i && (INTEGRATION_OK.includes(st) || st === 'configured_unverified'), detail: i?.detail ?? '', status: i?.status ?? 'unknown' };
}

export const PASSWORD_MIN = 12;

/** Identity changed: drop every cached response from the previous identity, then load the fresh session. */
export async function resetIdentity(qc: QueryClient) {
  await qc.cancelQueries();
  qc.clear();
  try { await qc.fetchQuery({ queryKey: getGetSessionQueryKey(), queryFn: () => getSession() }); } catch { /* session error shown by consumers */ }
}
export function clearPendingDrafts() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); if (k && k.startsWith('fs:pending:')) keys.push(k); }
    keys.forEach((k) => sessionStorage.removeItem(k));
  } catch { /* ignore */ }
}

export function useRestricted(): { restricted: boolean; status: string; reason: string; until: string } {
  const { data: me } = useMe();
  const p = (me?.profile ?? {}) as Record<string, unknown>;
  const r = (p.restriction && typeof p.restriction === 'object' ? p.restriction : {}) as Record<string, unknown>;
  const status = String((me as unknown as Record<string, unknown> | undefined)?.status ?? r.status ?? p.status ?? 'active');
  const restricted = !!me?.authenticated && (status === 'banned' || status === 'timeout');
  return { restricted, status, reason: String(r.reason ?? p.restrictionReason ?? ''), until: String(r.until ?? p.restrictedUntil ?? '') };
}

export function copyText(t: string): Promise<boolean> {
  return navigator.clipboard?.writeText(t).then(() => true, () => false) ?? Promise.resolve(false);
}

/* ---------- runtime modules ---------- */
export type ModuleName = 'issues' | 'community' | 'organizing' | 'support' | 'advertising' | 'distribution';
/** Modules default to enabled; only an explicit `false` turns one off. */
export function useModules(): Record<ModuleName, boolean> {
  const { data: site } = useSite();
  const m = (site?.modules ?? {}) as Record<string, boolean | undefined>;
  const on = (k: ModuleName) => m[k] !== false;
  return { issues: on('issues'), community: on('community'), organizing: on('organizing'), support: on('support'), advertising: on('advertising'), distribution: on('distribution') };
}

/* ---------- content type labels ---------- */
export const CONTENT_TYPES: Record<string, { label: string; tone: string }> = {
  editorial: { label: 'Editorial', tone: '' },
  report: { label: 'Editorial', tone: '' },
  opinion: { label: 'Opinion', tone: 'chip-warn' },
  member: { label: 'Member post', tone: 'chip-accent' },
  announcement: { label: 'Announcement', tone: 'chip-ink' },
  sponsored: { label: 'Sponsored', tone: 'chip-sponsor' },
};
export function contentType(d: FlexibleData | undefined) {
  const t = str(d, 'contentType') || 'editorial';
  return CONTENT_TYPES[t] ?? { label: t, tone: '' };
}
