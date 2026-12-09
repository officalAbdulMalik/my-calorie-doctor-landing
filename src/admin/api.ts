// Talks to Supabase Auth and the admin_report() function over plain fetch,
// so the admin page needs no extra dependency. The publishable key is public
// by design; every number comes from admin_report(), which refuses anyone
// whose signed-in email is not in public.admin_users.

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL ?? 'https://zizhqmvonofaaqnfwdao.supabase.co';
const SUPABASE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  'sb_publishable_v4zeGk90vphml9Wqd_ub4Q_Bi6hpr-R';

const STORAGE_KEY = 'mcd_admin_session';

export type Session = {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  email: string;
};

export class NotAdminError extends Error {}
export class SignedOutError extends Error {}

function save(session: Session | null): void {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode: the session lasts for this tab only.
  }
  current = session;
}

function load(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

let current: Session | null = load();

function fromTokenResponse(body: Record<string, unknown>): Session {
  const user = (body.user ?? {}) as { email?: string };
  const expiresIn = Number(body.expires_in ?? 3600);
  return {
    access_token: String(body.access_token),
    refresh_token: String(body.refresh_token),
    expires_at: Number(body.expires_at ?? Math.floor(Date.now() / 1000) + expiresIn),
    email: user.email ?? '',
  };
}

async function authRequest(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = json.error_description ?? json.msg ?? json.message ?? `Request failed (${res.status})`;
    throw new Error(String(msg));
  }
  return json;
}

/** Picks up a session from a magic-link redirect (#access_token=...). */
export function captureRedirect(): void {
  if (!location.hash.includes('access_token=')) return;
  const p = new URLSearchParams(location.hash.slice(1));
  const access = p.get('access_token');
  const refresh = p.get('refresh_token');
  if (access && refresh) {
    let email = '';
    try {
      email = JSON.parse(atob(access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email ?? '';
    } catch {
      // The email is only shown in the header; the session still works.
    }
    save({
      access_token: access,
      refresh_token: refresh,
      expires_at: Number(p.get('expires_at') ?? Math.floor(Date.now() / 1000) + 3600),
      email,
    });
  }
  history.replaceState(null, '', location.pathname + location.search);
}

export function session(): Session | null {
  return current;
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  save(fromTokenResponse(await authRequest('token?grant_type=password', { email, password })));
}

export async function sendMagicLink(email: string): Promise<void> {
  const redirect = encodeURIComponent(`${location.origin}/admin`);
  await authRequest(`otp?redirect_to=${redirect}`, { email, create_user: false });
}

export async function signOut(): Promise<void> {
  const s = current;
  save(null);
  if (!s) return;
  await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}` },
  }).catch(() => undefined);
}

let refreshing: Promise<void> | null = null;

async function refresh(): Promise<void> {
  if (!current) throw new SignedOutError();
  const token = current.refresh_token;
  refreshing ??= authRequest('token?grant_type=refresh_token', { refresh_token: token })
    .then((body) => {
      const next = fromTokenResponse(body);
      if (!next.email && current) next.email = current.email;
      save(next);
    })
    .catch(() => {
      save(null);
      throw new SignedOutError();
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function validToken(): Promise<string> {
  if (!current) throw new SignedOutError();
  if (current.expires_at - 60 < Date.now() / 1000) await refresh();
  if (!current) throw new SignedOutError();
  return current.access_token;
}

export type Filters = { start: string; end: string; platform: string; build: string };
export type Row = Record<string, unknown>;

export async function report(section: string, f: Filters, retried = false): Promise<Row[]> {
  const token = await validToken();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/admin_report`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_section: section,
      p_start: f.start,
      p_end: f.end,
      p_platform: f.platform,
      p_build: f.build,
    }),
  });
  if (res.status === 401 && !retried) {
    await refresh();
    return report(section, f, true);
  }
  const json = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (json ?? {}) as { code?: string; message?: string };
    if (err.code === '42501' || res.status === 403) throw new NotAdminError(err.message ?? 'not an admin');
    if (res.status === 401) throw new SignedOutError();
    throw new Error(err.message ?? `Request failed (${res.status})`);
  }
  return Array.isArray(json) ? (json as Row[]) : [];
}
