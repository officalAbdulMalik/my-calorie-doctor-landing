import './admin.css';
import {
  captureRedirect,
  NotAdminError,
  report,
  sendMagicLink,
  session,
  SignedOutError,
  signInWithPassword,
  signOut,
  type Filters,
  type Row,
} from './api';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const root = document.getElementById('admin-root') as HTMLElement;
const nf = new Intl.NumberFormat('en-US');
const num = (v: unknown): number => (v == null || v === '' ? NaN : Number(v));
const fmt = (v: unknown): string => (Number.isFinite(num(v)) ? nf.format(num(v)) : '–');
const pct = (v: unknown): string => (Number.isFinite(num(v)) ? `${num(v).toFixed(1)}%` : '–');
const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso: string): string => {
  const [, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);
const daysAgo = (n: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return iso(d);
};

const PRESETS: { id: string; label: string; range: () => [string, string] }[] = [
  { id: 'today', label: 'Today', range: () => [daysAgo(0), daysAgo(0)] },
  { id: 'yesterday', label: 'Yesterday', range: () => [daysAgo(1), daysAgo(1)] },
  { id: '7', label: 'Last 7 days', range: () => [daysAgo(7), daysAgo(1)] },
  { id: '14', label: 'Last 14 days', range: () => [daysAgo(14), daysAgo(1)] },
  { id: '30', label: 'Last 30 days', range: () => [daysAgo(30), daysAgo(1)] },
  { id: '90', label: 'Last 90 days', range: () => [daysAgo(90), daysAgo(1)] },
];
const LEGACY_BUILD = '1.0.9+2';

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

function renderSignIn(message = ''): void {
  const email = el('input', { type: 'email', id: 'si-email', autocomplete: 'email', required: '', placeholder: 'you@example.com' });
  const password = el('input', { type: 'password', id: 'si-password', autocomplete: 'current-password', placeholder: 'Password' });
  const status = el('p', { class: 'si-status', role: 'status' }, message);
  const submit = el('button', { type: 'submit', class: 'btn btn-primary' }, 'Sign in');
  const link = el('button', { type: 'button', class: 'btn btn-ghost' }, 'Email me a sign-in link');

  const form = el(
    'form',
    { class: 'si-card' },
    el('img', { src: '/images/logo-96.png', alt: '', width: '48', height: '48' }),
    el('h1', {}, 'Admin'),
    el('p', { class: 'muted' }, 'Sign in with an admin account to see app analytics.'),
    el('label', { for: 'si-email' }, 'Email'),
    email,
    el('label', { for: 'si-password' }, 'Password'),
    password,
    submit,
    link,
    status,
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!email.value || !password.value) {
      status.textContent = 'Enter your email and password, or use a sign-in link.';
      return;
    }
    submit.disabled = true;
    status.textContent = 'Signing in…';
    try {
      await signInWithPassword(email.value.trim(), password.value);
      startDashboard();
    } catch (err) {
      status.textContent = (err as Error).message;
      submit.disabled = false;
    }
  });

  link.addEventListener('click', async () => {
    if (!email.value || !email.validity.valid) {
      status.textContent = 'Enter your email first.';
      email.focus();
      return;
    }
    link.disabled = true;
    status.textContent = 'Sending…';
    try {
      await sendMagicLink(email.value.trim());
      status.textContent = `Check ${email.value.trim()} for a sign-in link.`;
    } catch (err) {
      status.textContent = (err as Error).message;
    }
    link.disabled = false;
  });

  root.replaceChildren(el('main', { class: 'si-wrap' }, form));
  email.focus();
}

// ---------------------------------------------------------------------------
// Filters (kept in the URL so a view can be bookmarked or shared)
// ---------------------------------------------------------------------------

function readFilters(): Filters & { preset: string } {
  const q = new URLSearchParams(location.search);
  const preset = q.get('period') ?? '7';
  const p = PRESETS.find((x) => x.id === preset);
  const valid = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  let [start, end] = (p ?? PRESETS[2]).range();
  if (!p) {
    start = valid(q.get('start')) ?? start;
    end = valid(q.get('end')) ?? end;
    if (start > end) [start, end] = [end, start];
  }
  const platform = ['android', 'iOS'].includes(q.get('platform') ?? '') ? (q.get('platform') as string) : '';
  const build = /^[0-9A-Za-z.+_-]{0,40}$/.test(q.get('build') ?? '') ? (q.get('build') ?? '') : '';
  return { preset: p ? preset : 'custom', start, end, platform, build };
}

function writeFilters(f: Filters & { preset: string }): void {
  const q = new URLSearchParams();
  q.set('period', f.preset);
  if (f.preset === 'custom') {
    q.set('start', f.start);
    q.set('end', f.end);
  }
  if (f.platform) q.set('platform', f.platform);
  if (f.build) q.set('build', f.build);
  history.replaceState(null, '', `${location.pathname}?${q}`);
}

// ---------------------------------------------------------------------------
// Dashboard layout
// ---------------------------------------------------------------------------

type Slot = { el: HTMLElement; render: (rows: Row[]) => void };
const slots = new Map<string, Slot[]>();
const data = new Map<string, Row[]>();
let loadId = 0;

function card(id: string, title: string, sub: string, ...body: Node[]): HTMLElement {
  return el('section', { class: 'card', id }, el('h2', {}, title), el('p', { class: 'sub' }, sub), ...body);
}

function slot(section: string, cls: string, render: (rows: Row[], node: HTMLElement) => void): HTMLElement {
  const node = el('div', { class: `slot ${cls}` });
  node.append(el('div', { class: 'skeleton' }));
  const list = slots.get(section) ?? [];
  list.push({ el: node, render: (rows) => render(rows, node) });
  slots.set(section, list);
  return node;
}

function startDashboard(): void {
  const s = session();
  if (!s) return renderSignIn();
  slots.clear();
  data.clear();
  const f = readFilters();

  // Filter bar
  const period = el('select', { id: 'f-period', 'aria-label': 'Period' });
  for (const p of PRESETS) period.append(new Option(p.label, p.id));
  period.append(new Option('Custom', 'custom'));
  period.value = f.preset;
  const start = el('input', { type: 'date', id: 'f-start', min: '2026-09-01', max: '2030-12-31', value: f.start });
  const end = el('input', { type: 'date', id: 'f-end', min: '2026-09-01', max: '2030-12-31', value: f.end });
  const platform = el('select', { id: 'f-platform', 'aria-label': 'Platform' });
  platform.append(new Option('All platforms', ''), new Option('Android', 'android'), new Option('iOS', 'iOS'));
  platform.value = f.platform;
  const build = el('select', { id: 'f-build', 'aria-label': 'Build' });
  build.append(new Option('All builds', ''));
  if (f.build) build.append(new Option(f.build, f.build));
  build.value = f.build;
  const refreshBtn = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Refresh');

  const apply = (preset: string) => {
    const next = { ...readFilters(), preset, platform: platform.value, build: build.value };
    const p = PRESETS.find((x) => x.id === preset);
    if (p) [next.start, next.end] = p.range();
    else {
      if (!(start.value && start.validity.valid && end.value && end.validity.valid)) return;
      [next.start, next.end] = start.value <= end.value ? [start.value, end.value] : [end.value, start.value];
    }
    writeFilters(next);
    startDashboard();
  };
  period.addEventListener('change', () => apply(period.value));
  start.addEventListener('change', () => apply('custom'));
  end.addEventListener('change', () => apply('custom'));
  platform.addEventListener('change', () => apply(period.value));
  build.addEventListener('change', () => apply(period.value));
  refreshBtn.addEventListener('click', () => startDashboard());

  const signOutBtn = el('button', { type: 'button', class: 'btn btn-ghost btn-sm' }, 'Sign out');
  signOutBtn.addEventListener('click', async () => {
    await signOut();
    renderSignIn();
  });

  const lead = el('p', { class: 'lead' });
  const header = el(
    'header',
    { class: 'top' },
    el(
      'div',
      { class: 'brandrow' },
      el('img', { src: '/images/logo-96.png', alt: '', width: '32', height: '32' }),
      el('span', {}, 'Mycaloriedoctor'),
      el('span', { class: 'who' }, s.email),
      refreshBtn,
      signOutBtn,
    ),
    el('div', { class: 'titlerow' }, el('div', {}, el('h1', {}, 'Admin'), lead)),
    el(
      'div',
      { class: 'filters' },
      el('label', {}, 'Period', period),
      el('label', {}, 'From', start),
      el('label', {}, 'To', end),
      el('label', {}, 'Platform', platform),
      el('label', {}, 'Build', build),
    ),
  );

  const kpiGrid = el('section', { class: 'kpis', id: 'kpis' });
  const kpis: { key: string; label: string; note?: string }[] = [
    { key: 'new', label: 'New devices' },
    { key: 'signin', label: 'Signed in' },
    { key: 'paywall', label: 'Reached paywall' },
    { key: 'purchases', label: 'Purchases' },
    { key: 'conv', label: 'Install to purchase' },
    { key: 'd1', label: 'Day 1 retention', note: 'Opened the app again the next day' },
  ];
  const kpiNodes = new Map<string, { v: HTMLElement; c: HTMLElement }>();
  for (const k of kpis) {
    const v = el('div', { class: 'k-v' }, el('span', { class: 'skeleton skeleton-text' }));
    const c = el('div', { class: 'k-c' }, k.note ?? '');
    kpiNodes.set(k.key, { v, c });
    kpiGrid.append(el('div', { class: 'card kpi' }, el('div', { class: 'k-l' }, k.label), v, c));
  }

  const notice = el('div', { class: 'notice', hidden: '' });

  const page = el(
    'main',
    { class: 'wrap' },
    header,
    notice,
    kpiGrid,
    el(
      'div',
      { class: 'grid2' },
      card('funnel', 'Funnel: where new devices drop off', 'Devices first seen in this period that ever reached each step. The dark tick is the previous period.', slot('funnel', 'funnel', drawFunnel)),
      card(
        'daily',
        'New devices per day',
        'By the day a device first opened the app. Hover a day for sign-ins and purchases.',
        legend([['iOS', 'c1'], ['Android', 'c2'], ['Signed in', 'c3']]),
        slot('daily', 'chart', drawDaily),
      ),
    ),
    el(
      'div',
      { class: 'grid2' },
      card('retention', 'Retention, day 1 to day 30', 'Share of devices first seen in this period that opened the app on each later day. Days not yet reached are left out.', slot('retcurve', 'chart', drawRetention)),
      card(
        'cohorts',
        'Weekly cohorts',
        'Devices by the week they first opened the app, for the 8 weeks before this period and the period itself. Blank means that day hasn’t come yet.',
        slot('retcohort', 'table', table([['week', 'Week of'], ['devices', 'Devices', 'n'], ['d1_pct', 'Day 1', 'p'], ['d7_pct', 'Day 7', 'p'], ['d30_pct', 'Day 30', 'p']])),
      ),
    ),
    card(
      'screens',
      'Screens',
      'Every screen with an event in this period. Time on screen and completion come from screen exits.',
      slot('screens', 'table', table([['screen', 'Screen'], ['devices', 'Devices', 'n'], ['exits', 'Exits', 'n'], ['median_secs', 'Median time (s)', 's'], ['completed_pct', 'Completed', 'p']])),
    ),
    card(
      'steps',
      'Onboarding steps',
      'Devices that viewed each step in this period, as a share of the first step.',
      el(
        'div',
        { class: 'grid2 inner' },
        el('div', {}, el('h3', {}, 'Questions flow'), slot('steps', 'steps', (r, n) => drawSteps(r, n, 'screen_viewed'))),
        el('div', {}, el('h3', {}, 'Profile form'), slot('steps', 'steps', (r, n) => drawSteps(r, n, 'profile_form_step_viewed'))),
      ),
    ),
    el(
      'div',
      { class: 'grid2' },
      card(
        'auth',
        'Sign-in by method',
        'Devices in this period. Completions and failures without a method are matched to the method the device last picked.',
        slot('auth', 'table', table([['method', 'Method'], ['started', 'Started', 'n'], ['completed', 'Signed in', 'n'], ['failed_devices', 'Failed (devices)', 'n'], ['failures', 'Failures', 'n']])),
      ),
      card(
        'paywall',
        'Paywall by plan',
        'Devices in this period at each purchase step.',
        slot('paywall', 'table', table([['plan', 'Plan'], ['selected', 'Selected', 'n'], ['started', 'Started', 'n'], ['completed', 'Bought', 'n'], ['cancelled', 'Cancelled', 'n'], ['failed', 'Failed', 'n']])),
      ),
    ),
    card(
      'authfail',
      'Top sign-in failures',
      'The 25 most common errors in this period.',
      slot('authfail', 'table', table([['platform', 'Platform'], ['screen', 'Screen'], ['method', 'Method'], ['reason', 'Reason', 'w'], ['failures', 'Failures', 'n'], ['devices', 'Devices', 'n']])),
    ),
    card(
      'usage',
      'In-app usage',
      'Food scans, logged meals and new accounts per day. These cover all platforms and builds; the platform and build filters don’t apply.',
      legend([['Scans', 'c1'], ['Meals logged', 'c2'], ['New accounts', 'c3']]),
      slot('usage', 'chart', drawUsage),
    ),
    card(
      'events',
      'All events',
      'Every event logged in this period, with devices in the previous period of the same length.',
      slot('events', 'table', table([['event_name', 'Event'], ['events', 'Events', 'n'], ['devices', 'Devices', 'n'], ['prev_devices', 'Previous', 'n'], ['_change', 'Change', 'chg']])),
    ),
    notes(),
  );

  root.replaceChildren(page);

  // Load everything in parallel; each section draws as soon as it arrives.
  const id = ++loadId;
  const sections = ['funnel', 'retcurve', 'daily', 'retcohort', 'screens', 'steps', 'auth', 'paywall', 'authfail', 'usage', 'events', 'builds'];
  let failures = 0;
  for (const name of sections) {
    report(name, f)
      .then((rows) => {
        if (id !== loadId) return;
        data.set(name, rows);
        if (name === 'builds') fillBuilds(build, rows, f.build);
        for (const s of slots.get(name) ?? []) s.render(rows);
        if (name === 'funnel' || name === 'retcurve') drawKpis(kpiNodes, lead);
      })
      .catch((err) => {
        if (id !== loadId) return;
        if (err instanceof SignedOutError) return renderSignIn('Your session ended. Sign in again.');
        if (err instanceof NotAdminError) return showNotAdmin(s.email);
        failures++;
        for (const s of slots.get(name) ?? []) s.el.replaceChildren(el('p', { class: 'err' }, `This section didn’t load: ${(err as Error).message}`));
        notice.hidden = false;
        notice.textContent = `${failures} section${failures > 1 ? 's' : ''} didn’t load. Try Refresh.`;
      });
  }
}

function showNotAdmin(email: string): void {
  loadId++;
  const btn = el('button', { type: 'button', class: 'btn btn-primary' }, 'Use another account');
  btn.addEventListener('click', async () => {
    await signOut();
    renderSignIn();
  });
  root.replaceChildren(
    el(
      'main',
      { class: 'si-wrap' },
      el(
        'div',
        { class: 'si-card' },
        el('h1', {}, 'No admin access'),
        el('p', { class: 'muted' }, `${email || 'This account'} is signed in but isn’t on the admin list. Ask an admin to add it in Supabase (table admin_users).`),
        btn,
      ),
    ),
  );
}

function fillBuilds(select: HTMLSelectElement, rows: Row[], current: string): void {
  const opts = [new Option('All builds', '')];
  for (const r of rows) {
    const name = String(r.build);
    opts.push(new Option(name === LEGACY_BUILD ? `${name} (all older builds)` : `${name} · since ${shortDate(String(r.first_seen))}`, name));
  }
  if (current && !rows.some((r) => String(r.build) === current)) opts.push(new Option(current, current));
  select.replaceChildren(...opts);
  select.value = current;
}

function legend(items: [string, string][]): HTMLElement {
  return el('div', { class: 'legend' }, ...items.map(([t, c]) => el('span', {}, el('i', { class: c }), t)));
}

function notes(): HTMLElement {
  const items = [
    'A device is one app install (its anonymous id). Its first event sets the day it counts as new.',
    'The funnel and headline rates follow devices first seen in the period, wherever they got to later, so recent days keep filling in.',
    'The previous period has the same length and ends the day before this one starts. To compare builds, pick the build, or set the period to start on its release day.',
    'Retention counts a device on day N if it logged app_opened that day (UTC). Only days that have fully passed count.',
    `Builds released before December 2026 all report ${LEGACY_BUILD}, a fixed label from old app code, so that option means every older build together.`,
    'The new questions flow skips the profile form and AI consent, so those steps can show fewer devices than later ones.',
    'Dates are UTC.',
  ];
  return el('details', { class: 'notes' }, el('summary', {}, 'How these numbers are worked out'), el('ul', {}, ...items.map((t) => el('li', {}, t))));
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function drawKpis(nodes: Map<string, { v: HTMLElement; c: HTMLElement }>, lead: HTMLElement): void {
  const funnel = data.get('funnel');
  const ret = data.get('retcurve');
  const step = (n: number) => funnel?.find((r) => num(r.step) === n) ?? {};
  const rate = (a: unknown, b: number) => (b ? (100 * (num(a) || 0)) / b : NaN);
  if (funnel) {
    const opened = num(step(0).devices) || 0;
    const prevOpened = num(step(0).prev_devices) || 0;
    const set = (key: string, v: number, prev: number, isPct: boolean) => {
      const n = nodes.get(key)!;
      n.v.textContent = isPct ? pct(v) : fmt(v);
      n.c.replaceChildren();
      if (!Number.isFinite(v) || !Number.isFinite(prev)) {
        n.c.textContent = 'No earlier period';
        return;
      }
      const diff = v - prev;
      const span = el('span', { class: diff > 0 ? 'up' : diff < 0 ? 'down' : '' }, isPct ? `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} pts` : `${diff >= 0 ? '+' : ''}${fmt(diff)}`);
      n.c.append(span, ` vs ${isPct ? pct(prev) : fmt(prev)} before`);
    };
    set('new', opened, prevOpened, false);
    set('signin', rate(step(3).devices, opened), rate(step(3).prev_devices, prevOpened), true);
    set('paywall', rate(step(9).devices, opened), rate(step(9).prev_devices, prevOpened), true);
    set('purchases', num(step(11).devices) || 0, num(step(11).prev_devices) || 0, false);
    const conv = rate(step(11).devices, opened);
    const prevConv = rate(step(11).prev_devices, prevOpened);
    set('conv', conv, prevConv, true);
    lead.replaceChildren(
      el('b', {}, fmt(opened)),
      ' new devices opened the app in this period. ',
      el('b', {}, pct(rate(step(3).devices, opened))),
      ' signed in and ',
      el('b', {}, pct(conv)),
      ' bought, compared with ',
      el('b', {}, pct(prevConv)),
      ' in the previous period of the same length.',
    );
  }
  if (ret) {
    const d1 = ret.find((r) => num(r.day) === 1);
    nodes.get('d1')!.v.textContent = d1 ? pct(d1.pct) : '–';
  }
}

function drawFunnel(rows: Row[], node: HTMLElement): void {
  const list = rows.map((r) => ({ label: String(r.label), event: String(r.event_name), n: num(r.devices) || 0, prev: num(r.prev_devices) || 0 }));
  const top = Math.max(1, ...list.map((r) => Math.max(r.n, r.prev)));
  const base = list[0]?.n ?? 0;
  node.replaceChildren(
    ...list.map((r, i) =>
      el(
        'div',
        { class: 'fr' },
        el('div', { class: 'lab', title: r.event }, r.label),
        el(
          'div',
          { class: 'trk' },
          el('div', { class: 'bar', style: `width:${(100 * r.n) / top}%` }),
          el('div', { class: 'prev', style: `left:calc(${(100 * r.prev) / top}% - 1px)` }),
        ),
        el('div', { class: 'val' }, fmt(r.n), el('small', {}, i === 0 ? `prev ${fmt(r.prev)}` : `${pct(base ? (100 * r.n) / base : NaN)} · prev ${fmt(r.prev)}`)),
      ),
    ),
  );
}

function drawSteps(rows: Row[], node: HTMLElement, event: string): void {
  const list = rows
    .filter((r) => r.event_name === event)
    .map((r) => ({ label: String(r.step_label).replace(/_/g, ' '), i: num(r.step_index), n: num(r.devices) || 0 }))
    .sort((a, b) => a.i - b.i);
  if (!list.length) return void node.replaceChildren(el('p', { class: 'muted' }, 'No devices reached this flow in this period.'));
  const first = list[0].n || 1;
  const top = Math.max(1, ...list.map((r) => r.n));
  node.replaceChildren(
    ...list.map((r) =>
      el(
        'div',
        { class: 'sr' },
        el('div', { class: 'lab' }, r.label),
        el('div', { class: 'trk' }, el('div', { class: 'bar', style: `width:${(100 * r.n) / top}%` })),
        el('div', { class: 'val' }, `${fmt(r.n)} · ${Math.round((100 * r.n) / first)}%`),
      ),
    ),
  );
}

type Col = [key: string, label: string, kind?: 'n' | 'p' | 's' | 'w' | 'chg'];

function table(cols: Col[]): (rows: Row[], node: HTMLElement) => void {
  return (rows, node) => {
    const head = el('tr', {}, ...cols.map(([, label, kind]) => el('th', { class: kind && kind !== 'w' ? 'n' : '' }, label)));
    const body = el('tbody');
    if (!rows.length) body.append(el('tr', {}, el('td', { colspan: String(cols.length), class: 'muted' }, 'Nothing in this period.')));
    for (const r of rows) {
      const tr = el('tr');
      for (const [key, , kind] of cols) {
        const td = el('td');
        const v = r[key];
        if (kind === 'n') (td.className = 'n'), (td.textContent = v == null ? '' : fmt(v));
        else if (kind === 'p') (td.className = 'n'), (td.textContent = v == null ? '' : pct(v));
        else if (kind === 's') (td.className = 'n'), (td.textContent = v == null ? '' : num(v).toFixed(1));
        else if (kind === 'chg') {
          const a = num(r.devices) || 0;
          const b = num(r.prev_devices) || 0;
          td.className = `n ${b ? (a > b ? 'up' : a < b ? 'down' : '') : ''}`;
          td.textContent = b ? `${a >= b ? '+' : ''}${Math.round((100 * (a - b)) / b)}%` : a ? 'new' : '';
        } else {
          td.className = kind === 'w' ? 'wrap' : '';
          td.textContent = v == null ? '' : String(v);
        }
        tr.append(td);
      }
      body.append(tr);
    }
    node.replaceChildren(el('div', { class: 'scroll' }, el('table', {}, el('thead', {}, head), body)));
  };
}

// ---------------------------------------------------------------------------
// Charts (plain SVG, sized to their box, redrawn on resize)
// ---------------------------------------------------------------------------

const H = 260;
const M = { t: 14, r: 10, b: 28, l: 40 };

function niceMax(v: number): number {
  if (v <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / (p / 2)) * (p / 2);
}

function yAxis(W: number, max: number, suffix = ''): string {
  let out = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max * i) / 4;
    const y = M.t + (H - M.t - M.b) * (1 - i / 4);
    out += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}"/><text class="tick" x="${M.l - 6}" y="${y + 4}" text-anchor="end">${esc(Number.isInteger(v) ? nf.format(v) : v.toFixed(1))}${suffix}</text>`;
  }
  return out;
}

function chart(node: HTMLElement, draw: (W: number) => string, label: string, tipFor: (x: number) => { html: string; left: number; top: number } | null): void {
  const box = el('div', { class: 'chartbox' });
  const tip = el('div', { class: 'tip', hidden: '' });
  node.replaceChildren(box, tip);
  const render = () => {
    const W = Math.max(280, box.clientWidth);
    box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(label)}">${draw(W)}</svg>`;
  };
  render();
  new ResizeObserver(() => render()).observe(box);
  box.addEventListener('mousemove', (e) => {
    const rect = box.getBoundingClientRect();
    const t = tipFor(e.clientX - rect.left);
    if (!t) return void (tip.hidden = true);
    tip.innerHTML = t.html;
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, t.left - w / 2), box.clientWidth - w)}px`;
    tip.style.top = `${Math.max(0, t.top - tip.offsetHeight - 10)}px`;
  });
  box.addEventListener('mouseleave', () => (tip.hidden = true));
}

const tipHtml = (title: string, lines: [string, string][]) =>
  `<b>${esc(title)}</b>${lines.map(([k, v]) => `<div>${esc(k)}: ${esc(v)}</div>`).join('')}`;

function drawDaily(rows: Row[], node: HTMLElement): void {
  const list = rows.map((r) => ({ day: String(r.day), ios: num(r.ios) || 0, android: num(r.android) || 0, total: num(r.new_devices) || 0, signed: num(r.signed_in) || 0, paywall: num(r.saw_paywall) || 0, bought: num(r.purchased) || 0 }));
  const max = niceMax(Math.max(1, ...list.map((r) => r.total)));
  let geo = { step: 0, bw: 0 };
  const y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / max);
  chart(
    node,
    (W) => {
      const step = (W - M.l - M.r) / Math.max(1, list.length);
      const bw = Math.max(2, step * 0.7);
      geo = { step, bw };
      const every = Math.ceil(list.length / Math.max(2, Math.floor(W / 64)));
      let s = yAxis(W, max);
      list.forEach((r, i) => {
        const x = M.l + i * step + (step - bw) / 2;
        s += `<rect class="c1" x="${x}" width="${bw}" y="${y(r.ios)}" height="${y(0) - y(r.ios)}"/>`;
        s += `<rect class="c2" x="${x}" width="${bw}" y="${y(r.ios + r.android)}" height="${y(0) - y(r.android)}"/>`;
        if (i % every === 0) s += `<text class="tick" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(shortDate(r.day))}</text>`;
      });
      s += `<polyline class="line c3" points="${list.map((r, i) => `${M.l + i * step + step / 2},${y(r.signed)}`).join(' ')}"/>`;
      return s;
    },
    'New devices per day by platform, with signed-in devices as a line',
    (px) => {
      const i = Math.floor((px - M.l) / geo.step);
      const r = list[i];
      if (!r) return null;
      return {
        html: tipHtml(shortDate(r.day), [['New devices', fmt(r.total)], ['iOS', fmt(r.ios)], ['Android', fmt(r.android)], ['Signed in', fmt(r.signed)], ['Saw paywall', fmt(r.paywall)], ['Bought', fmt(r.bought)]]),
        left: M.l + i * geo.step + geo.step / 2,
        top: y(r.total),
      };
    },
  );
}

function drawRetention(rows: Row[], node: HTMLElement): void {
  const list = rows.map((r) => ({ day: num(r.day), p: num(r.pct), active: num(r.active) || 0, eligible: num(r.eligible) || 0 })).filter((r) => r.day > 0 && Number.isFinite(r.p));
  if (!list.length) return void node.replaceChildren(el('p', { class: 'muted' }, 'No device in this period has reached day 1 yet. Pick a longer or earlier period.'));
  const max = niceMax(Math.max(...list.map((r) => r.p)));
  let W0 = 600;
  const x = (d: number) => M.l + ((W0 - M.l - M.r) * (d - 1)) / 29;
  const y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / max);
  chart(
    node,
    (W) => {
      W0 = W;
      let s = yAxis(W, max, '%');
      for (const d of [1, 7, 14, 21, 30]) s += `<text class="tick" x="${x(d)}" y="${H - 8}" text-anchor="${d === 1 ? 'start' : d === 30 ? 'end' : 'middle'}">D${d}</text>`;
      s += `<polyline class="line c1" points="${list.map((r) => `${x(r.day)},${y(r.p)}`).join(' ')}"/>`;
      for (const r of list.filter((r) => [1, 7, 30].includes(r.day))) {
        const anchor = r.day === 1 ? 'start' : r.day === 30 ? 'end' : 'middle';
        s += `<circle class="c1" cx="${x(r.day)}" cy="${y(r.p)}" r="4"/><text class="label" x="${x(r.day) + (r.day === 1 ? 6 : 0)}" y="${y(r.p) - 9}" text-anchor="${anchor}">D${r.day} ${r.p.toFixed(1)}%</text>`;
      }
      return s;
    },
    'Share of new devices that opened the app on each day after install',
    (px) => {
      const d = Math.round(1 + ((px - M.l) * 29) / (W0 - M.l - M.r));
      const r = list.find((x) => x.day === d);
      if (!r) return null;
      return { html: tipHtml(`Day ${r.day}`, [['Came back', `${fmt(r.active)} of ${fmt(r.eligible)}`], ['Rate', pct(r.p)]]), left: x(r.day), top: y(r.p) };
    },
  );
}

function drawUsage(rows: Row[], node: HTMLElement): void {
  const list = rows.map((r) => ({ day: String(r.day), scans: num(r.scans) || 0, meals: num(r.meals) || 0, acc: num(r.new_accounts) || 0, scanners: num(r.scanners) || 0, loggers: num(r.loggers) || 0 }));
  const max = niceMax(Math.max(1, ...list.map((r) => Math.max(r.scans, r.meals, r.acc))));
  let step = 1;
  const y = (v: number) => M.t + (H - M.t - M.b) * (1 - v / max);
  const cx = (i: number) => M.l + i * step + step / 2;
  chart(
    node,
    (W) => {
      step = (W - M.l - M.r) / Math.max(1, list.length);
      const every = Math.ceil(list.length / Math.max(2, Math.floor(W / 64)));
      let s = yAxis(W, max);
      list.forEach((r, i) => {
        if (i % every === 0) s += `<text class="tick" x="${cx(i)}" y="${H - 8}" text-anchor="middle">${esc(shortDate(r.day))}</text>`;
      });
      ([['scans', 'c1'], ['meals', 'c2'], ['acc', 'c3']] as const).forEach(([k, c]) => {
        s += `<polyline class="line ${c}" points="${list.map((r, i) => `${cx(i)},${y(r[k])}`).join(' ')}"/>`;
        if (list.length <= 31) s += list.map((r, i) => `<circle class="${c}" cx="${cx(i)}" cy="${y(r[k])}" r="2.5"/>`).join('');
      });
      return s;
    },
    'Food scans, meals logged and new accounts per day',
    (px) => {
      const i = Math.floor((px - M.l) / step);
      const r = list[i];
      if (!r) return null;
      return {
        html: tipHtml(shortDate(r.day), [['Scans', `${fmt(r.scans)} by ${fmt(r.scanners)} people`], ['Meals logged', `${fmt(r.meals)} by ${fmt(r.loggers)} people`], ['New accounts', fmt(r.acc)]]),
        left: cx(i),
        top: y(Math.max(r.scans, r.meals)),
      };
    },
  );
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

captureRedirect();
if (session()) startDashboard();
else renderSignIn();
