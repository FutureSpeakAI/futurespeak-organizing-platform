import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, KeyRound, Download, Trash2, Monitor, MailWarning, Bookmark, Bell } from 'lucide-react';
import { useCreateRecord, useUpdateRecord, useListRecords, getListRecordsQueryKey, getGetWorkspaceQueryKey, type ContentRecord } from '@workspace/api-client-react';
import { Page, PageHead, Skeleton, ErrorState, Empty, Notice, Mark } from '@/components/shell';
import { ImageField, ConfirmDialog, useWorkspace, Toggle } from '@/components/parts';
import { LinkedAccounts } from '@/components/linked-accounts';
import { mfaState, errStatus, resetIdentity, clearPendingDrafts, PASSWORD_MIN, useRestricted, authFetch, errMsg, qp, safeReturn, useMe, useSite, useAct, str, fmtDate, ago, integration, downloadFile, recordHref, FALLBACK_NAME, INTEGRATION_OK } from '@/lib/fs';
import { useToast } from '@/hooks/use-toast';

function AuthFrame({ title, lede, children }: { title: string; lede?: string; children: ReactNode }) {
  const { data: site } = useSite();
  return (
    <div className="min-h-[80dvh] grid lg:grid-cols-[1fr_1.1fr]">
      <div className="band hidden lg:flex flex-col justify-between p-12 relative overflow-hidden">
        <svg viewBox="0 0 400 400" className="absolute -right-24 -bottom-24 w-[520px] opacity-40" aria-hidden="true">
          {Array.from({ length: 7 }).map((_, i) => <path key={i} d={`M${40 + i * 30} 400c0-${150 - i * 12} ${100 - i * 8}-${240 - i * 20} ${250 - i * 22}-${240 - i * 20}`} stroke={i % 2 ? 'hsl(var(--accent))' : 'hsl(var(--primary))'} strokeWidth="2" fill="none" />)}
        </svg>
        <Mark size={44} />
        <div className="relative">
          <p className="kicker mb-4">Read / Discuss / Organize</p>
          <p className="font-display text-5xl leading-[1.05] max-w-md">{site?.tagline || 'Read closely. Argue in good faith. Show up.'}</p>
          <p className="meta mt-6">{site?.name || FALLBACK_NAME}</p>
        </div>
      </div>
      <div className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-[420px] rise">
          <h1 className="font-display text-4xl font-semibold">{title}</h1>
          {lede && <p className="font-serif text-lg text-muted-foreground mt-2">{lede}</p>}
          <div className="mt-8">{children}</div>
        </div>
      </div>
    </div>
  );
}

function F({ id, label, type = 'text', value, onChange, error, autoComplete, hint }: { id: string; label: string; type?: string; value: string; onChange: (v: string) => void; error?: string; autoComplete?: string; hint?: string }) {
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} type={type} className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-e` : undefined} autoComplete={autoComplete} data-testid={`input-${id}`} />
      {hint && !error && <p className="hint">{hint}</p>}
      {error && <p id={`${id}-e`} className="err" role="alert">{error}</p>}
    </div>
  );
}

function Social({ returnTo }: { returnTo: string }) {
  const { data: site } = useSite();
  const [err, setErr] = useState('');
  if (!site?.providers?.length) return null;
  return (
    <div className="mt-6">
      <div className="flex items-center gap-3 my-4"><div className="rule-thin flex-1" /><span className="meta">or</span><div className="rule-thin flex-1" /></div>
      <div className="grid gap-2">
        {site.providers.map((p) => (
          <button key={p} className="btn btn-outline capitalize" data-testid={`button-social-${p}`} onClick={async () => {
            try { const r = await authFetch<{ url?: string }>('sign-in/social', { provider: p, callbackURL: window.location.origin + returnTo }); if (r.url) window.location.href = r.url; }
            catch (e) { setErr(errMsg(e)); }
          }}>Continue with {p}</button>
        ))}
      </div>
      {err && <p className="err mt-2">{err}</p>}
    </div>
  );
}

export function Login() {
  const returnTo = safeReturn(qp('returnTo'));
  const [, nav] = useLocation();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [f, setF] = useState({ email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (me?.authenticated) nav(returnTo, { replace: true }); }, [me?.authenticated, nav, returnTo]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!f.email || !f.password) { setErr('Email and password are required.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await authFetch<{ twoFactorRedirect?: boolean }>('sign-in/email', f);
      if (r?.twoFactorRedirect) { nav(`/account/two-factor?returnTo=${encodeURIComponent(returnTo)}`); return; }
      await resetIdentity(qc);
      nav(returnTo);
    } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  }
  return (
    <AuthFrame title="Sign in" lede="Pick up where you left off. Any draft you started is waiting.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <F id="email" label="Email" type="email" autoComplete="email" value={f.email} onChange={(v) => setF({ ...f, email: v })} />
        <F id="password" label="Password" type="password" autoComplete="current-password" value={f.password} onChange={(v) => setF({ ...f, password: v })} />
        {err && <Notice tone="bad">{err}</Notice>}
        <button className="btn btn-ink w-full h-11" disabled={busy} data-testid="button-login">{busy ? 'Signing in...' : 'Sign in'}</button>
      </form>
      <Social returnTo={returnTo} />
      <div className="mt-6 flex justify-between text-sm">
        <Link href="/account/recover" className="underline">Forgot password</Link>
        <Link href={`/account/register?returnTo=${encodeURIComponent(returnTo)}`} className="underline font-medium">Create an account</Link>
      </div>
    </AuthFrame>
  );
}

export function Register() {
  const returnTo = safeReturn(qp('returnTo'));
  const [, nav] = useLocation();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = 'Enter the name you want shown with your posts.';
    if (!/^\S+@\S+\.\S+$/.test(f.email)) er.email = 'Enter a valid email address.';
    if (f.password.length < PASSWORD_MIN) er.password = `Use at least ${PASSWORD_MIN} characters.`;
    setErrs(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      await authFetch('sign-up/email', { name: f.name.trim(), email: f.email, password: f.password });
      await resetIdentity(qc);
      nav(returnTo);
    } catch (x) { setErrs({ form: errMsg(x) }); } finally { setBusy(false); }
  }
  return (
    <AuthFrame title="Join the conversation" lede="One account to read, reply, RSVP and pitch in.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <F id="name" label="Display name" autoComplete="name" value={f.name} onChange={(v) => setF({ ...f, name: v })} error={errs.name} />
        <F id="email" label="Email" type="email" autoComplete="email" value={f.email} onChange={(v) => setF({ ...f, email: v })} error={errs.email} />
        <F id="password" label="Password" type="password" autoComplete="new-password" value={f.password} onChange={(v) => setF({ ...f, password: v })} error={errs.password} hint={`At least ${PASSWORD_MIN} characters. A passphrase works well.`} />
        {errs.form && <Notice tone="bad">{errs.form}</Notice>}
        <button className="btn btn-ink w-full h-11" disabled={busy} data-testid="button-register">{busy ? 'Creating account...' : 'Create account'}</button>
        <p className="hint">By joining you agree to the <Link href="/guidelines" className="underline">guidelines</Link> and <Link href="/privacy" className="underline">privacy notice</Link>.</p>
      </form>
      <Social returnTo={returnTo} />
      <p className="mt-6 text-sm">Already a member? <Link href={`/account/login?returnTo=${encodeURIComponent(returnTo)}`} className="underline font-medium">Sign in</Link></p>
    </AuthFrame>
  );
}

export function Recover() {
  const { data: site } = useSite();
  const mail = integration(site?.integrations, 'mail');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AuthFrame title="Recover access" lede="We'll email a reset link if an account exists.">
      {site && !mail.usable ? (
        <Notice tone="warn"><strong>Email recovery is unavailable.</strong> This installation has not configured outgoing mail{mail.detail ? ` (${mail.detail})` : ''}. Contact the site operator to regain access.</Notice>
      ) : msg?.ok ? <Notice tone="ok">{msg.text}</Notice> : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          if (!/^\S+@\S+\.\S+$/.test(email)) { setMsg({ ok: false, text: 'Enter a valid email address.' }); return; }
          setBusy(true);
          try { await authFetch('request-password-reset', { email, redirectTo: window.location.origin + '/account/reset' }); setMsg({ ok: true, text: 'If that address has an account, a reset link is on its way.' }); }
          catch (x) { setMsg({ ok: false, text: errMsg(x) }); } finally { setBusy(false); }
        }}>
          <F id="email" label="Email" type="email" value={email} onChange={setEmail} />
          {msg && !msg.ok && <Notice tone="bad">{msg.text}</Notice>}
          <button className="btn btn-ink w-full" disabled={busy} data-testid="button-recover">{busy ? 'Sending...' : 'Send reset link'}</button>
        </form>
      )}
      <p className="mt-6 text-sm"><Link href="/account/login" className="underline">Back to sign in</Link></p>
    </AuthFrame>
  );
}

export function Reset() {
  const token = qp('token') ?? '';
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <AuthFrame title="Choose a new password">
      {!token ? <Notice tone="bad">This reset link is missing its token or has expired. <Link href="/account/recover" className="underline">Request a new one.</Link></Notice> : msg?.ok ? (
        <div className="space-y-4"><Notice tone="ok">{msg.text}</Notice><Link href="/account/login" className="btn btn-ink">Sign in</Link></div>
      ) : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          if (pw.length < PASSWORD_MIN) { setMsg({ ok: false, text: `Use at least ${PASSWORD_MIN} characters.` }); return; }
          if (pw !== pw2) { setMsg({ ok: false, text: 'Passwords do not match.' }); return; }
          setBusy(true);
          try { await authFetch('reset-password', { newPassword: pw, token }); setMsg({ ok: true, text: 'Password updated. Sign in with your new password.' }); }
          catch (x) { setMsg({ ok: false, text: errMsg(x) }); } finally { setBusy(false); }
        }}>
          <F id="pw" label="New password" type="password" autoComplete="new-password" value={pw} onChange={setPw} />
          <F id="pw2" label="Confirm password" type="password" autoComplete="new-password" value={pw2} onChange={setPw2} />
          {msg && <Notice tone="bad">{msg.text}</Notice>}
          <button className="btn btn-ink w-full" disabled={busy} data-testid="button-reset">{busy ? 'Saving...' : 'Set password'}</button>
        </form>
      )}
    </AuthFrame>
  );
}

export function TwoFactor() {
  const returnTo = safeReturn(qp('returnTo'));
  const [, nav] = useLocation();
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <AuthFrame title="Two-step check" lede={backup ? 'Enter one of your saved backup codes.' : 'Enter the 6-digit code from your authenticator app.'}>
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!code.trim()) { setErr('Enter a code.'); return; }
        setBusy(true); setErr('');
        try { await authFetch(backup ? 'two-factor/verify-backup-code' : 'two-factor/verify-totp', { code: code.trim() }); await resetIdentity(qc); nav(returnTo); }
        catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
      }}>
        <div className="field">
          <label className="label" htmlFor="code">{backup ? 'Backup code' : 'Authentication code'}</label>
          <input id="code" className="input font-mono text-2xl tracking-[0.4em] text-center" inputMode={backup ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={backup ? 24 : 6} value={code} onChange={(e) => setCode(e.target.value)} autoFocus aria-invalid={!!err} data-testid="input-2fa-code" />
        </div>
        {err && <Notice tone="bad">{err}</Notice>}
        <button className="btn btn-ink w-full" disabled={busy} data-testid="button-verify-2fa">{busy ? 'Verifying...' : 'Verify'}</button>
      </form>
      <button className="btn btn-ghost btn-sm mt-4" onClick={() => { setBackup(!backup); setCode(''); setErr(''); }}>{backup ? 'Use authenticator app instead' : 'Use a backup code'}</button>
    </AuthFrame>
  );
}

/* ----------------------- signed-in area ----------------------- */
function RequireAuth({ children }: { children: ReactNode }) {
  const { data: me, isLoading, error, refetch } = useMe();
  const [, nav] = useLocation();
  useEffect(() => {
    if (me && !me.authenticated) nav(`/account/login?returnTo=${encodeURIComponent(window.location.pathname)}`, { replace: true });
  }, [me, nav]);
  if (isLoading) return <Page narrow><Skeleton /></Page>;
  if (error) return <Page narrow><ErrorState error={error} onRetry={() => refetch()} /></Page>;
  if (!me?.authenticated) return null;
  return <>{children}</>;
}

const ACCOUNT_TABS = [['/account', 'Overview'], ['/account/profile', 'Profile'], ['/account/security', 'Security']] as const;
function AccountShell({ children, title }: { children: ReactNode; title: string }) {
  const [loc] = useLocation();
  const { data: me } = useMe();
  return (
    <RequireAuth>
      <Page>
        <PageHead kicker={me?.name ? `Signed in as ${me.name}` : 'Account'} title={title} />
        <nav aria-label="Account" className="flex gap-1 -mt-6 mb-10 border-b border-border overflow-x-auto">
          {ACCOUNT_TABS.map(([h, l]) => <Link key={h} href={h} aria-current={loc === h ? 'page' : undefined} className={`px-4 py-2.5 text-sm -mb-px border-b-2 ${loc === h ? 'border-primary text-primary font-semibold' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{l}</Link>)}
        </nav>
        {me && me.emailVerified === false && <VerifyBanner />}
        {children}
      </Page>
    </RequireAuth>
  );
}

function VerifyBanner() {
  const { data: me } = useMe();
  const { data: site } = useSite();
  const mail = integration(site?.integrations, 'mail');
  const [msg, setMsg] = useState('');
  return (
    <div className="mb-8"><Notice tone="warn">
      <div className="flex flex-wrap gap-3 items-center">
        <MailWarning size={16} /><span>Your email address is not verified.</span>
        {mail.usable ? (
          <button className="btn btn-outline btn-sm" onClick={async () => { try { await authFetch('send-verification-email', { email: me?.email, callbackURL: window.location.origin + '/account' }); setMsg('Verification email requested. Check your inbox.'); } catch (x) { setMsg(errMsg(x)); } }}>Send verification email</button>
        ) : <span className="hint">Verification email is unavailable until the operator configures mail.</span>}
        {msg && <span className="text-sm">{msg}</span>}
      </div>
    </Notice></div>
  );
}

function CommitmentRow({ c }: { c: Record<string, unknown> }) {
  const { run, pending } = useAct();
  const { toast } = useToast();
  const data = (c.data && typeof c.data === 'object' ? c.data : c) as Record<string, unknown>;
  const href = recordHref({ kind: String(c.kind), id: String(c.recordId), data: data as never, parent: typeof c.parent === 'string' ? c.parent : undefined });
  const st = String(c.status ?? '');
  const [cc, setCc] = useState(false);
  const go = async (a: string, v?: Record<string, unknown>) => { try { const r = await run(a, String(c.recordId), v, 'task'); toast({ title: r.message || 'Updated' }); } catch (e) { toast({ title: 'Could not update', description: errMsg(e), variant: 'destructive' }); } };
  return (
    <li className="py-3 flex flex-wrap justify-between gap-3 items-center">
      <div>{href !== '#' ? <Link href={href} className="font-display text-lg hover:text-primary">{String(c.title ?? 'Commitment')}</Link> : <span className="font-display text-lg">{String(c.title ?? 'Commitment')}</span>}
        <span className="block meta">{String(c.kind)}{href === '#' ? ' · no public page' : ''}</span></div>
      <div className="flex gap-2 items-center">
        <span className={`chip ${st === 'event_cancelled' || st === 'cancelled' ? 'chip-bad' : st === 'assigned' || st === 'waitlisted' || st === 'submitted' ? 'chip-warn' : 'chip-accent'}`}>{st === 'event_cancelled' ? 'event cancelled' : st.replace(/_/g, ' ')}</span>
        {c.kind === 'task' && st === 'assigned' && <><label className="flex gap-1 items-center text-xs"><input type="checkbox" checked={cc} onChange={(e) => setCc(e.target.checked)} />Email OK</label><button className="btn btn-ink btn-sm" disabled={pending} onClick={() => go('claim-task', { consent: cc })}>Accept</button><button className="btn btn-outline btn-sm" disabled={pending} onClick={() => go('release-task')}>Decline</button></>}
        {c.kind === 'task' && (st === 'claimed' || st === 'submitted') && <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => go('release-task')}>Release</button>}
      </div>
    </li>
  );
}

const NOTE_TYPE: Record<string, string> = { issues: 'Issue update', replies: 'Reply or follow update', events: 'Event update', tasks: 'Task update' };
function Inbox({ items, unreadCount }: { items: Record<string, unknown>[]; unreadCount?: number }) {
  const { run, pending } = useAct();
  const { toast } = useToast();
  const unread = typeof unreadCount === 'number' ? unreadCount : items.filter((n) => !n.readAt).length;
  const readAll = async () => { try { const r = await run('read-all-notifications'); toast({ title: r.ok ? (r.message || 'Inbox marked read') : 'Not updated', description: r.ok ? undefined : r.message, variant: r.ok ? undefined : 'destructive' }); } catch (e) { toast({ title: 'Not updated', description: errMsg(e), variant: 'destructive' }); } };
  const read = async (id: string) => { try { const r = await run('read-notification', id); if (!r.ok) toast({ title: 'Not updated', description: r.message, variant: 'destructive' }); } catch (e) { toast({ title: 'Not updated', description: errMsg(e), variant: 'destructive' }); } };
  return (
    <section aria-labelledby="inbox-h">
      <div className="flex justify-between items-baseline rule pt-3 mb-3"><h2 id="inbox-h" className="font-display text-2xl">Inbox</h2><span className="flex gap-3 items-center"><span className="meta" aria-live="polite" data-testid="text-unread-count">{unread} unread</span>{unread > 0 && <button className="btn btn-ghost btn-sm" disabled={pending} onClick={readAll} data-testid="button-read-all">Mark all read</button>}</span></div>
      {items.length === 0 ? <p className="font-serif italic text-muted-foreground">No notifications. Replies to threads you follow, event changes and task updates appear here.</p> : (
        <ul className="divide-y divide-border">{items.map((n) => {
          const id = String(n.id); const destination = recordHref({ id: String(n.recordId), kind: String(n.kind),parent:n.parent?String(n.parent):undefined, data: (n.data ?? {}) as never });const href=n.type==="replies"&&destination!=="#"?`${destination}#discussion`:destination;
          return (
            <li key={id} className={`py-3 flex flex-wrap justify-between gap-3 items-center ${n.readAt ? 'opacity-70' : ''}`}>
              <div>
                <p className="meta">{NOTE_TYPE[String(n.type)] ?? 'Update'} · {ago(String(n.createdAt))}{!n.readAt && <span className="chip chip-accent ml-2">new</span>}</p>
                {href !== '#' ? <Link href={href} onClick={() => { if (!n.readAt) read(id); }} className="font-display text-lg hover:text-primary">{String(n.title || 'View')}</Link> : <span className="font-display text-lg">{String(n.title || 'Update')}</span>}
              </div>
              {!n.readAt && <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => read(id)} data-testid={`button-read-${id}`}>Mark read</button>}
            </li>
          );
        })}</ul>
      )}
    </section>
  );
}

const KIND_NAME: Record<string, string> = { article: 'Story', topic: 'Discussion', issue: 'Issue', initiative: 'Initiative', event: 'Event', comment: 'Comment' };

function Drafts({ drafts }: { drafts: Record<string, unknown>[] }) {
  const { run, pending } = useAct();
  const qc = useQueryClient();
  const { toast } = useToast();
  if (drafts.length === 0) return null;
  return (
    <section aria-labelledby="drafts-h">
      <div className="flex justify-between items-baseline rule pt-3 mb-3"><h2 id="drafts-h" className="font-display text-2xl">Unfinished drafts</h2><span className="meta">private to you</span></div>
      <ul className="divide-y divide-border">{drafts.map((d) => {
        const key = String(d.key); const rid = String(d.recordId ?? ''); const kind = String(d.kind ?? 'comment');
        const href = kind === 'article' ? `/news/${rid}` : rid ? `/community/${rid}#discussion` : '#';
        return (
          <li key={key} className="py-3 flex flex-wrap justify-between gap-3 items-start" data-testid={`row-draft-${key}`}>
            <div className="min-w-0 flex-1">
              <p className="meta">{kind === 'comment' ? 'Reply draft' : 'Article draft'} · saved {ago(String(d.updatedAt ?? ''))}</p>
              {d.title ? <p className="font-display text-lg">{String(d.title)}</p> : null}
              <p className="font-serif text-muted-foreground line-clamp-2">{String(d.body ?? '')}</p>
            </div>
            <div className="flex gap-2">
              {href !== '#' && <Link href={href} className="btn btn-outline btn-sm" data-testid={`link-resume-draft-${key}`}>Resume</Link>}
              <button className="btn btn-ghost btn-sm" disabled={pending} data-testid={`button-delete-draft-${key}`} onClick={async () => { try { const r = await run('delete-draft', key, { version: typeof d.version === 'number' ? d.version : undefined }); toast({ title: r.ok ? 'Draft deleted' : 'Not deleted', description: r.ok ? undefined : r.message, variant: r.ok ? undefined : 'destructive' }); } catch (e) { qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() }); toast({ title: 'Not deleted', description: errStatus(e) === 409 ? 'This draft was updated in another window, so it was kept. The list has been refreshed; check the newer text before deleting.' : errMsg(e), variant: 'destructive' }); } }}>Delete</button>
            </div>
          </li>
        );
      })}</ul>
      <p className="hint mt-2">Reply drafts restore automatically when you return to the discussion. They are deleted once the reply posts.</p>
    </section>
  );
}

function Followed({ items }: { items: ContentRecord[] }) {
  const issues = items.filter((r) => r.kind === 'issue');
  const threads = items.filter((r) => r.kind !== 'issue');
  return (
    <section aria-labelledby="follow-h">
      <h2 id="follow-h" className="font-display text-2xl rule pt-3 mb-3">Following</h2>
      {items.length === 0 ? <p className="font-serif italic text-muted-foreground">Follow an issue or a discussion to get its updates in your inbox. <Link href="/issues" className="underline">Browse issues.</Link></p> : (
        <div className="space-y-6">
          {[['Issues', issues], ['Discussions and stories', threads]].map(([label, list]) => (list as ContentRecord[]).length > 0 && (
            <div key={label as string}>
              <p className="kicker mb-1">{label as string}</p>
              <ul className="divide-y divide-border">{(list as ContentRecord[]).map((r) => (
                <li key={r.id} className="py-3 flex flex-wrap justify-between gap-3 items-center" data-testid={`row-followed-${r.id}`}>
                  <div className="min-w-0"><Link href={`${recordHref(r)}${r.kind === 'topic' ? '#discussion' : ''}`} className="font-display text-lg hover:text-primary">{r.title}</Link><span className="block meta">{KIND_NAME[r.kind] ?? r.kind} · updated {ago(r.updatedAt)}{typeof r.replyCount === 'number' ? ` · ${r.replyCount} responses` : ''}</span></div>
                  <Toggle id={r.id} action="follow" label="Follow" onLabel="Unfollow" icon={Bell} kind={r.kind} />
                </li>
              ))}</ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function OwnershipOffers({ offers }: { offers: Record<string, unknown>[] }) {
  const { run } = useAct();
  const qc = useQueryClient();
  const [, nav] = useLocation();
  const { toast } = useToast();
  const [accept, setAccept] = useState('');
  const [decline, setDecline] = useState('');
  const [cancel, setCancel] = useState('');
  const { data: me } = useMe();
  const live = offers.filter((o) => !o.expiresAt || new Date(String(o.expiresAt)).getTime() > Date.now());
  if (live.length === 0) return null;
  const m = mfaState(me);
  return (
    <section aria-labelledby="own-h" className="panel p-5 border-primary/40">
      <h2 id="own-h" className="font-display text-2xl mb-3">Site ownership</h2>
      <ul className="space-y-4">{live.map((o) => {
        const id = String(o.id); const incoming = o.direction === 'incoming';
        return (
          <li key={id}>
            <p>{incoming ? <><strong>{String(o.fromName ?? 'The owner')}</strong> offered you ownership of this site.</> : 'You offered ownership to another member.'} <span className="meta">Expires {fmtDate(String(o.expiresAt ?? ''), 'MMM d, h:mm a')}</span></p>
            {incoming ? (
              <>
                <p className="hint mt-1">Accepting makes you owner. The current owner becomes an administrator. You must have verified two-factor in this session.</p>
                {!m.verified && <p className="text-sm mt-1"><Link href="/account/security" className="underline">Verify two-factor for this session</Link> before accepting.</p>}
                <div className="flex gap-2 mt-2"><button className="btn btn-ink btn-sm" disabled={!m.verified} onClick={() => setAccept(id)} data-testid={`button-accept-ownership-${id}`}>Accept</button><button className="btn btn-outline btn-sm" onClick={() => setDecline(id)}>Decline</button></div>
              </>
            ) : <button className="btn btn-outline btn-sm mt-2" onClick={() => setCancel(id)} data-testid={`button-cancel-ownership-${id}`}>Cancel offer</button>}
          </li>
        );
      })}</ul>
      <ConfirmDialog open={!!accept} onOpenChange={(o) => { if (!o) setAccept(''); }} title="Accept site ownership?" body="You become the owner with full control. The current owner becomes an administrator. This is logged." typed="ACCEPT OWNERSHIP" confirmLabel="Accept ownership"
        onConfirm={async () => { const r = await run('accept-ownership', accept, { confirmation: 'ACCEPT OWNERSHIP' }); if (!r.ok) throw new Error(r.message); await resetIdentity(qc); toast({ title: r.message || 'You are now the owner' }); nav('/admin'); }} />
      <ConfirmDialog open={!!decline} onOpenChange={(o) => { if (!o) setDecline(''); }} title="Decline ownership?" body="The offer is withdrawn. The owner can send a new one later." confirmLabel="Decline"
        onConfirm={async () => { const r = await run('cancel-ownership', decline); if (!r.ok) throw new Error(r.message); toast({ title: r.message || 'Declined' }); }} />
      <ConfirmDialog open={!!cancel} onOpenChange={(o) => { if (!o) setCancel(''); }} title="Cancel ownership offer?" body="The recipient will no longer be able to accept." confirmLabel="Cancel offer"
        onConfirm={async () => { const r = await run('cancel-ownership', cancel); if (!r.ok) throw new Error(r.message); toast({ title: r.message || 'Offer cancelled' }); }} />
    </section>
  );
}

function SafetyList({ interactions }: { interactions: Record<string, unknown>[] }) {
  const { run, pending } = useAct();
  const { toast } = useToast();
  const rows = interactions.filter((i) => i.type === 'mute' || i.type === 'block');
  return (
    <section className="panel p-5">
      <h2 className="kicker mb-3">Muted and blocked</h2>
      {rows.length === 0 ? <p className="hint">Nothing muted or blocked. Use Mute thread or Block on any discussion.</p> : (
        <ul className="space-y-2">{rows.map((i) => {
          const id = String(i.recordId); const t = String(i.type);
          return <li key={t + id} className="flex justify-between gap-2 items-center text-sm"><span><span className="chip mr-2">{t === 'mute' ? 'muted thread' : 'blocked'}</span>{t === 'block' ? <Link href={`/people/${id}`} className="underline">{String(i.title ?? i.name ?? 'Member')}</Link> : <Link href={`/community/${id}`} className="underline">{String(i.title ?? 'Thread')}</Link>}</span>
            <button className="btn btn-ghost btn-sm" disabled={pending} onClick={async () => { try { const r = await run(t, id, { enabled: false }); toast({ title: r.message || 'Removed' }); } catch (e) { toast({ title: 'Failed', description: errMsg(e), variant: 'destructive' }); } }}>{t === 'mute' ? 'Unmute' : 'Unblock'}</button></li>;
        })}</ul>
      )}
    </section>
  );
}

function Contributions() {
  const { data: me } = useMe();
  const { restricted } = useRestricted();
  const params = { kind: 'article', view: 'mine' };
  const q = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params) } });
  const [edit, setEdit] = useState<ContentRecord | 'new' | null>(null);
  const mine = (q.data?.items ?? []).filter((a) => a.authorId === me?.id);
  return (
    <section>
      <div className="flex justify-between items-baseline rule pt-3 mb-3">
        <h2 className="font-display text-2xl">Contributions</h2>
        {!restricted && !edit && <button className="btn btn-outline btn-sm" onClick={() => setEdit('new')} data-testid="button-new-contribution">New contribution</button>}
      </div>
      {edit ? <ContributionEditor rec={edit === 'new' ? null : edit} onDone={() => { setEdit(null); q.refetch(); }} /> :
        q.isLoading ? <Skeleton lines={2} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : mine.length === 0 ? <p className="font-serif italic text-muted-foreground">Pitch a story or write an explainer. Editors review submissions before anything is published.</p> : (
          <ul className="divide-y divide-border">{mine.map((a) => (
            <li key={a.id} className="py-3 flex justify-between gap-3 items-center">
              <div><p className="font-display text-lg">{a.title || '(untitled)'}</p><p className="meta">v{a.version} · updated {ago(a.updatedAt)}</p></div>
              <div className="flex gap-2 items-center"><span className={`chip ${a.status === 'published' ? 'chip-accent' : a.status === 'submitted' ? 'chip-warn' : ''}`}>{a.status === 'submitted' ? 'with editors' : a.status}</span>
                {a.status === 'published' ? <Link href={`/news/${a.id}`} className="btn btn-ghost btn-sm">View</Link> : ['draft', 'submitted'].includes(a.status) && !restricted && <button className="btn btn-ghost btn-sm" onClick={() => setEdit(a)}>Edit</button>}</div>
            </li>
          ))}</ul>
        )}
    </section>
  );
}

function ContributionEditor({ rec, onDone }: { rec: ContentRecord | null; onDone: () => void }) {
  const { data: site } = useSite();
  const create = useCreateRecord();
  const upd = useUpdateRecord();
  const [cur, setCur] = useState<ContentRecord | null>(rec);
  const [f, setF] = useState({ title: rec?.title ?? '', excerpt: str(rec?.data, 'excerpt'), body: rec?.body ?? '', category: rec?.category ?? '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (status: 'draft' | 'submitted') => {
    setMsg(null);
    if (f.title.trim().length < 5) { setMsg({ ok: false, text: 'Add a headline (5+ characters).' }); return; }
    if (status === 'submitted' && f.body.trim().length < 200) { setMsg({ ok: false, text: 'Submissions need at least 200 characters of body text.' }); return; }
    const payload = { title: f.title.trim(), body: f.body, status, category: f.category || undefined, data: { ...(cur?.data ?? {}), excerpt: f.excerpt, contentType: 'member' }, ...(cur ? { version: cur.version } : {}) };
    try {
      const r = cur ? await upd.mutateAsync({ kind: 'article', id: cur.id, data: payload }) : await create.mutateAsync({ kind: 'article', data: payload });
      setCur(r);
      if (status === 'submitted') onDone(); else setMsg({ ok: true, text: `Draft saved (v${r.version}).` });
    } catch (x) { setMsg({ ok: false, text: errStatus(x) === 409 ? 'This draft changed in another window. Reload before saving again.' : errMsg(x) }); }
  };
  const busy = create.isPending || upd.isPending;
  return (
    <div className="panel p-5 space-y-4">
      <F id="ct-h" label="Headline" value={f.title} onChange={(v) => setF({ ...f, title: v })} />
      <div className="field"><label className="label" htmlFor="ct-x">Standfirst</label><textarea id="ct-x" className="input !min-h-[4rem]" value={f.excerpt} onChange={(e) => setF({ ...f, excerpt: e.target.value })} /></div>
      <div className="field"><label className="label" htmlFor="ct-c">Section</label><select id="ct-c" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">None</option>{(site?.categories ?? []).map((c) => <option key={c}>{c}</option>)}</select></div>
      <div className="field"><label className="label" htmlFor="ct-b">Body</label><textarea id="ct-b" className="input font-serif min-h-[16rem]" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /><p className="hint">Blank line between paragraphs. Link your sources.</p></div>
      {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
      <div className="flex flex-wrap gap-2"><button className="btn btn-outline" disabled={busy} onClick={() => save('draft')}>Save draft</button><button className="btn btn-ink" disabled={busy} onClick={() => save('submitted')} data-testid="button-submit-contribution">Submit to editors</button><button className="btn btn-ghost" onClick={onDone}>Close</button></div>
      <p className="hint">Only editors can publish. You can keep editing until an editor picks it up.</p>
    </div>
  );
}

export function Dashboard() {
  const { data: me } = useMe();
  const ws = useWorkspace(!!me?.authenticated);
  const counts = ws.data?.counts ?? {};
  return (
    <AccountShell title="Your desk">
      {ws.isLoading ? <Skeleton lines={6} /> : ws.error ? <ErrorState error={ws.error} onRetry={() => ws.refetch()} /> : ws.data && (
        <div className="grid lg:grid-cols-[1.4fr_1fr] gap-12">
          <div className="space-y-12">
            {Object.keys(counts).length > 0 && (
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-border border border-border rounded-md overflow-hidden">
                {Object.entries(counts).map(([k, v]) => <div key={k} className="bg-card p-4"><dt className="meta capitalize">{k.replace(/([A-Z])/g, ' $1')}</dt><dd className="font-display text-3xl mt-1">{String(v)}</dd></div>)}
              </dl>
            )}
            <OwnershipOffers offers={((ws.data as unknown as { ownershipOffers?: Record<string, unknown>[] }).ownershipOffers) ?? []} />
            <Inbox items={((ws.data as unknown as { notifications?: Record<string, unknown>[] }).notifications) ?? []} unreadCount={ws.data.unreadCount} />
            <Drafts drafts={ws.data.drafts ?? []} />
            <Followed items={ws.data.followed ?? []} />
            <Notices />
            <section>
              <h2 className="font-display text-2xl rule pt-3 mb-3">Commitments</h2>
              {ws.data.commitments.length === 0 ? <p className="font-serif italic text-muted-foreground">No RSVPs or tasks yet. <Link href="/events" className="underline">Find an event.</Link></p> : (
                <ul className="divide-y divide-border">{ws.data.commitments.map((c, i) => (
                  <CommitmentRow key={i} c={c} />
                ))}</ul>
              )}
            </section>
            <Contributions />
            <section>
              <h2 className="font-display text-2xl rule pt-3 mb-3">Saved</h2>
              {ws.data.saved.length === 0 ? <p className="font-serif italic text-muted-foreground">Nothing saved. Use Save on any story or discussion.</p> : (
                <ul className="divide-y divide-border">{ws.data.saved.map((r) => <li key={r.id} className="py-3 flex flex-wrap justify-between gap-3 items-center" data-testid={`row-saved-${r.id}`}><div className="min-w-0"><Link href={recordHref(r)} className="font-display text-lg hover:text-primary">{r.title}</Link><span className="block meta">{KIND_NAME[r.kind] ?? r.kind} · {fmtDate(r.createdAt)}</span></div><div className="flex gap-2"><Link href={`${recordHref(r)}${['article', 'topic'].includes(r.kind) ? '#discussion' : ''}`} className="btn btn-ghost btn-sm">Resume</Link><Toggle id={r.id} action="bookmark" label="Save" onLabel="Unsave" icon={Bookmark} kind={r.kind} /></div></li>)}</ul>
              )}
            </section>
          </div>
          <aside className="space-y-8">
            <section className="panel p-5">
              <h2 className="kicker mb-3">Recognition</h2>
              {ws.data.achievements.length === 0 ? <p className="hint">Earned for onboarding, helpful answers, accepted sources and confirmed volunteering. Never for money or volume.</p> : (
                <ul className="space-y-3">{ws.data.achievements.map((a, i) => { const ev = String(a.evidence ?? ''); const href = ev.startsWith('/') && !ev.startsWith('//') ? ev : /^https?:\/\//.test(ev) ? ev : ''; return <li key={i} className={a.revoked ? 'opacity-50' : ''}><span className={`font-medium ${a.revoked ? 'line-through' : ''}`}>{String(a.name ?? a.event)}</span>{a.revoked ? <span className="chip ml-2">withdrawn</span> : null}<span className="block meta">{href ? <a href={href} className="underline">Evidence</a> : ev}{a.createdAt ? ` · ${fmtDate(String(a.createdAt))}` : ''}</span></li>; })}</ul>
              )}
              <p className="hint mt-3">Recognition is private unless you choose to show it in <Link href="/account/profile" className="underline">Profile</Link>. You can hide it again at any time.</p>
            </section>
            <SafetyList interactions={ws.data.interactions} />
            <section className="panel p-5">
              <h2 className="kicker mb-3">Account</h2>
              <p className="text-sm">{me?.email}</p>
              <p className="meta mt-1">Roles: {me?.roles?.join(', ') || 'member'}</p>
              <p className="meta mt-1">Two-factor: {mfaState(me).enrolled ? (mfaState(me).verified ? 'on, verified this session' : 'on, not verified this session') : 'off'}</p>
              <Link href="/account/security" className="btn btn-outline btn-sm mt-4">Security settings</Link>
            </section>
          </aside>
        </div>
      )}
    </AccountShell>
  );
}

function decisionText(r: { data: Record<string, unknown> }) {
  const d = r.data ?? {};
  return String(d.decisionReason ?? d.moderationReason ?? d.decision ?? '');
}
function Notices() {
  const { data: me } = useMe();
  const restriction = useRestricted();
  const reports = useListRecords({ kind: 'report' }, { query: { queryKey: getListRecordsQueryKey({ kind: 'report' }), refetchInterval: 60_000 } });
  const appeals = useListRecords({ kind: 'appeal' }, { query: { queryKey: getListRecordsQueryKey({ kind: 'appeal' }), refetchInterval: 60_000 } });
  const create = useCreateRecord();
  const qc = useQueryClient();
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const appealed = new Set((appeals.data?.items ?? []).map((a) => a.parent ?? ''));
  const notices = reports.data?.items ?? [];
  const options: { id: string; label: string }[] = [];
  if (restriction.restricted) options.push({ id: 'account', label: `Account ${restriction.status}${restriction.reason ? `: ${restriction.reason}` : ''}` });
  notices.forEach((n) => {
    const tid = str(n.data, 'targetId');
    const mineReport = n.authorId === me?.id;
    if (mineReport && ['resolved', 'dismissed'].includes(n.status)) options.push({ id: n.id, label: `Decision on your report: ${n.body.slice(0, 60)}` });
    if (!mineReport && tid) options.push({ id: tid, label: `Moderation of your content (${n.status})${decisionText(n) ? `: ${decisionText(n).slice(0, 60)}` : ''}` });
  });
  const open = options.filter((o) => !appealed.has(o.id));
  return (
    <section id="notices" className="scroll-mt-24">
      <h2 className="font-display text-2xl rule pt-3 mb-3">Notices and appeals</h2>
      {reports.isLoading ? <Skeleton lines={2} /> : reports.error ? <ErrorState error={reports.error} onRetry={() => reports.refetch()} /> : notices.length === 0 && !restriction.restricted ? (
        <p className="font-serif italic text-muted-foreground">No moderation notices. Reports you file appear here with their outcome.</p>
      ) : (
        <ul className="divide-y divide-border mb-6">
          {restriction.restricted && <li className="py-3"><span className="chip chip-bad">account {restriction.status}</span><p className="mt-1">{restriction.reason || 'No reason recorded.'}</p></li>}
          {notices.map((n) => (
            <li key={n.id} className="py-3" data-testid={`notice-${n.id}`}>
              <div className="flex flex-wrap gap-2 items-center"><span className={`chip ${n.status === 'open' ? 'chip-warn' : 'chip-accent'}`}>{n.status}</span><span className="meta">{n.authorId === me?.id ? 'Report you filed' : 'Moderation of your content'} · {ago(n.updatedAt)}</span></div>
              <p className="mt-1 text-sm">{n.body || str(n.data, 'reason')}</p>
              {decisionText(n) && <p className="text-sm mt-1"><span className="kicker mr-2">Decision</span>{decisionText(n)}</p>}
            </li>
          ))}
        </ul>
      )}
      {(appeals.data?.items.length ?? 0) > 0 && (
        <div className="mb-6"><p className="kicker mb-2">Your appeals</p><ul className="space-y-2">{appeals.data!.items.map((a) => <li key={a.id} className="text-sm flex gap-2 items-start"><span className={`chip ${a.status === 'open' ? 'chip-warn' : 'chip-accent'}`}>{a.status}</span><span>{a.body}{decisionText(a) && <span className="block hint">Decision: {decisionText(a)}</span>}</span></li>)}</ul></div>
      )}
      {open.length > 0 && (
        <form className="panel p-5 space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          if (!target) { setMsg({ ok: false, text: 'Choose the decision you are appealing.' }); return; }
          if (reason.trim().length < 10) { setMsg({ ok: false, text: 'Explain why in at least 10 characters.' }); return; }
          try {
            await create.mutateAsync({ kind: 'appeal', data: { title: 'Appeal', body: reason.trim(), status: 'open', parent: target, data: { reason: reason.trim() } } });
            setMsg({ ok: true, text: 'Appeal filed. A moderator will review it.' }); setTarget(''); setReason('');
            qc.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'appeal' }) });
          } catch (x) { setMsg({ ok: false, text: errMsg(x) }); }
        }}>
          <fieldset className="space-y-2"><legend className="label mb-1">Appeal a decision</legend>
            {open.map((o) => <label key={o.id} className="flex gap-2 items-start text-sm"><input type="radio" name="appeal-target" className="mt-1" checked={target === o.id} onChange={() => setTarget(o.id)} />{o.label}</label>)}
          </fieldset>
          <div className="field"><label className="label" htmlFor="ap-r">Why should it be reconsidered?</label><textarea id="ap-r" className="input !min-h-[5rem]" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
          <button className="btn btn-ink btn-sm" disabled={create.isPending} data-testid="button-appeal">{create.isPending ? 'Filing...' : 'File appeal'}</button>
        </form>
      )}
      {open.length === 0 && msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
    </section>
  );
}

export function Profile() {
  const { data: me } = useMe();
  const ws = useWorkspace(!!me?.authenticated);
  const { run, pending } = useAct();
  const { toast } = useToast();
  const p = me?.profile ?? {};
  const [f, setF] = useState({ name: '', bio: '', locality: '', avatar: '', publicBio: false, publicAvatar: false, publicLocality: false, publicHistory: false, publicAchievements: false });
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const [cadence, setCadence] = useState('in_app');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [init, setInit] = useState(false);
  const { restricted } = useRestricted();
  useEffect(() => {
    if (me?.authenticated && !init) {
      setInit(true);
      setF({ name: me.name ?? '', bio: str(p, 'bio') || str(p, 'about'), publicBio: p.publicBio === true, publicAvatar: p.publicAvatar === true, locality: str(p, 'locality'), avatar: str(p, 'avatar'), publicLocality: !!p.publicLocality, publicHistory: !!p.publicHistory, publicAchievements: p.publicAchievements === true && !!p.achievementVisibilityConsentAt });
    }
  }, [me, init, p]);
  const prefSrc = ws.data?.preferences;
  useEffect(() => {
    if (prefSrc) {
      setPrefs({ issues: true, ...(Object.fromEntries(Object.entries(prefSrc).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>) });
      setCadence(typeof prefSrc.cadence === 'string' ? prefSrc.cadence : 'in_app');
    }
  }, [prefSrc]);
  const prefKeys = [['issues', 'Issues I follow: updates and outcomes'], ['replies', 'Replies'], ['events', 'Events'], ['tasks', 'Tasks']] as const;
  const { data: siteInfo } = useSite();
  const mailReady = (siteInfo?.integrations ?? []).some((i) => /mail|smtp|email/i.test(i.name) && INTEGRATION_OK.includes(i.status.toLowerCase()));
  const emailVerified = (me as { emailVerified?: boolean } | undefined)?.emailVerified === true;
  return (
    <AccountShell title="Profile">
      <div className="grid lg:grid-cols-[1.4fr_1fr] gap-12">
        <form className="space-y-5" onSubmit={async (e) => {
          e.preventDefault();
          if (f.name.trim().length < 2) { setMsg({ ok: false, text: 'Display name is required.' }); return; }
          try { const r = await run('profile', undefined, f); setMsg({ ok: r.ok, text: r.message || 'Profile saved' }); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); }
        }}>
          <F id="p-name" label="Display name" value={f.name} onChange={(v) => setF({ ...f, name: v })} />
          <div className="field"><label className="label" htmlFor="p-bio">Bio</label><textarea id="p-bio" className="input" maxLength={600} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /><p className="hint">{f.bio.length}/600</p></div>
          <F id="p-loc" label="Locality" value={f.locality} onChange={(v) => setF({ ...f, locality: v })} hint="Neighbourhood or town. Helps organizers find nearby volunteers." />
          <ImageField id="p-avatar" label="Avatar" value={f.avatar} onChange={(v) => setF({ ...f, avatar: v })} />
          <fieldset className="panel p-4 space-y-3"><legend className="kicker px-1">Public profile</legend><p className="hint">Everything is private until you switch it on. Your display name is always shown on your posts.</p>
            {([['publicBio', 'Show my bio'], ['publicAvatar', 'Show my avatar'], ['publicLocality', 'Show my locality'], ['publicHistory', 'Show my recent contributions'], ['publicAchievements', 'Show my recognition']] as const).map(([k, l]) => (
              <label key={k} className="flex gap-3 items-center text-sm"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{l}</label>
            ))}
          </fieldset>
          <section className="panel p-5 bg-muted/40" aria-labelledby="pv-h" data-testid="panel-profile-preview">
            <h2 id="pv-h" className="kicker mb-3">Preview: what others will see after you save</h2>
            <div className="flex gap-4 items-start">
              {f.publicAvatar && f.avatar ? <img src={f.avatar} alt="" className="h-14 w-14 rounded-full object-cover" /> : <span className="grid place-items-center h-14 w-14 rounded-full bg-secondary font-display text-xl">{(f.name || '?').slice(0, 1).toUpperCase()}</span>}
              <div className="min-w-0">
                <p className="font-display text-2xl">{f.name || 'Your name'}</p>
                {f.publicLocality && f.locality && <p className="meta">{f.locality}</p>}
                {f.publicBio && f.bio && <p className="font-serif mt-2">{f.bio}</p>}
                <p className="hint mt-2">{[f.publicHistory && 'recent contributions', f.publicAchievements && 'recognition'].filter(Boolean).join(' and ') ? `Also shows your ${[f.publicHistory && 'recent contributions', f.publicAchievements && 'recognition'].filter(Boolean).join(' and ')}.` : 'Only your display name is public.'}</p>
              </div>
            </div>
          </section>
          {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
          <div className="flex gap-2"><button className="btn btn-ink" disabled={pending || restricted} data-testid="button-save-profile">{pending ? 'Saving...' : 'Save profile'}</button>{me?.id && <Link href={`/people/${me.id}`} className="btn btn-ghost">View public profile</Link>}</div>
        </form>
        <section className="panel p-5 self-start">
          <h2 className="kicker mb-2">Notification preferences</h2>
          <p className="hint mb-4">Replies, events and tasks control what appears in your inbox on this site. If you also turn on email, a short generic notice is queued for those same updates, but only when your email address is verified. Otherwise they stay in your inbox here.</p>
          {!emailVerified && <p className="hint mb-3">Your email is not verified, so notices stay in your inbox here. Use Account &gt; Overview to send a verification email.</p>}
          {!mailReady && <p className="hint mb-3">This installation has not finished mail setup, so queued email may not be delivered.</p>}
          {ws.isLoading ? <Skeleton lines={3} /> : (
            <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); try { const r = await run('preferences', undefined, { ...prefs, cadence: prefs.email ? cadence : 'in_app' }); toast({ title: r.ok ? 'Preferences saved' : 'Not saved', description: r.ok ? undefined : r.message, variant: r.ok ? undefined : 'destructive' }); } catch (x) { toast({ title: 'Could not save', description: errMsg(x), variant: 'destructive' }); } }}>
              {prefKeys.map(([k, l]) => <label key={k} className="flex justify-between items-center text-sm gap-3">{l}<input type="checkbox" checked={!!prefs[k]} onChange={(e) => setPrefs({ ...prefs, [k]: e.target.checked })} data-testid={`checkbox-pref-${k}`} /></label>)}
              <label className="flex justify-between items-center text-sm gap-3 rule pt-3">Also email me about these updates<input type="checkbox" checked={!!prefs.email} onChange={(e) => setPrefs({ ...prefs, email: e.target.checked })} data-testid="checkbox-pref-email" /></label>
              <div className="field">
                <label className="label" htmlFor="pref-cadence">Email schedule</label>
                <select id="pref-cadence" className="input" disabled={!prefs.email} value={prefs.email ? cadence : 'in_app'} onChange={(e) => setCadence(e.target.value)} data-testid="select-pref-cadence">
                  <option value="in_app">Inbox only, no email</option>
                  <option value="immediate">As they happen</option>
                  <option value="daily">Daily digest</option>
                  <option value="weekly">Weekly digest</option>
                </select>
                <p className="hint">{prefs.email ? 'This sets when email is scheduled. It does not confirm delivery, which depends on mail setup and your verified address.' : 'Email is off. Turn it on above to choose a schedule.'}</p>
              </div>
              <button className="btn btn-outline btn-sm mt-2" disabled={pending}>Save preferences</button>
            </form>
          )}
          <p className="hint mt-4 rule pt-3">The newsletter is a separate list. To join, use the <Link href="/#newsletter" className="underline">newsletter form</Link> and confirm from the email it sends. To leave, use the unsubscribe link in any newsletter issue.</p>
        </section>
      </div>
    </AccountShell>
  );
}

type Sess = { id?: string; token: string; userAgent?: string; ipAddress?: string; createdAt?: string; expiresAt?: string };
export function Security() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [, nav] = useLocation();
  const { run } = useAct();
  const { toast } = useToast();
  const [sessions, setSessions] = useState<Sess[] | null>(null);
  const [sErr, setSErr] = useState('');
  const [pw, setPw] = useState('');
  const [enroll, setEnroll] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [mfaMsg, setMfaMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const load = async () => { setSErr(''); try { setSessions(await authFetch<Sess[]>('list-sessions', undefined, 'GET')); } catch (x) { setSErr(errMsg(x)); } };
  useEffect(() => { if (me?.authenticated) load(); }, [me?.authenticated]);
  const secret = enroll ? new URL(enroll.totpURI.replace('otpauth://', 'https://')).searchParams.get('secret') : '';
  return (
    <AccountShell title="Security & data">
      <div className="grid lg:grid-cols-2 gap-10">
        <section className="panel p-6" aria-labelledby="mfa-h">
          <h2 id="mfa-h" className="font-display text-2xl flex gap-2 items-center"><ShieldCheck size={20} className="text-primary" />Two-factor authentication</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-5">Required for editors, moderators, organizers and admins before any privileged change.</p>
          {mfaState(me).enrolled ? (mfaState(me).verified ? <Notice tone="ok">Two-factor is on and verified for this session.</Notice> : (
            <div className="space-y-3">
              <Notice tone="warn">Two-factor is on, but this session has not been verified. Enter a code to unlock privileged tools.</Notice>
              <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setMfaMsg(null); try { await authFetch('two-factor/verify-totp', { code: code.trim() }); setCode(''); await resetIdentity(qc); setMfaMsg({ ok: true, text: 'Session verified.' }); } catch (x) { setMfaMsg({ ok: false, text: errMsg(x) }); } finally { setBusy(false); } }}>
                <label htmlFor="s-code" className="sr-only">Authenticator code</label>
                <input id="s-code" className="input font-mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" data-testid="input-session-mfa" />
                <button className="btn btn-ink" disabled={busy || code.trim().length < 6} data-testid="button-verify-session">Verify</button>
              </form>
            </div>
          )) : enroll ? (
            <div className="space-y-4">
              <p className="text-sm">Add this account to your authenticator app using the setup key, then enter the code it shows.</p>
              <div className="panel p-3 bg-muted/50"><p className="meta">Setup key</p><p className="font-mono text-sm break-all select-all" data-testid="text-totp-secret">{secret || enroll.totpURI}</p></div>
              <details className="text-xs"><summary className="cursor-pointer">Show full otpauth URI</summary><p className="font-mono break-all mt-2 select-all">{enroll.totpURI}</p></details>
              <div><p className="label mb-2">Backup codes. Store them somewhere safe; each works once.</p><ul className="grid grid-cols-2 gap-1 font-mono text-sm panel p-3">{enroll.backupCodes.map((c) => <li key={c}>{c}</li>)}</ul>
                <button className="btn btn-ghost btn-sm mt-2" onClick={() => { const b = new Blob([enroll.backupCodes.join('\n')], { type: 'text/plain' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'backup-codes.txt'; a.click(); }}><Download size={13} />Download codes</button></div>
              <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await authFetch('two-factor/verify-totp', { code }); await resetIdentity(qc); setEnroll(null); setMfaMsg({ ok: true, text: 'Two-factor authentication is now on.' }); } catch (x) { setMfaMsg({ ok: false, text: errMsg(x) }); } finally { setBusy(false); } }}>
                <label htmlFor="v-code" className="sr-only">Code</label>
                <input id="v-code" className="input font-mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
                <button className="btn btn-ink" disabled={busy}>Confirm</button>
              </form>
            </div>
          ) : (
            <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setMfaMsg(null); try { const r = await authFetch<{ totpURI: string; backupCodes: string[] }>('two-factor/enable', { password: pw }); setEnroll(r); setPw(''); } catch (x) { setMfaMsg({ ok: false, text: errMsg(x) }); } finally { setBusy(false); } }}>
              <F id="mfa-pw" label="Confirm your password" type="password" autoComplete="current-password" value={pw} onChange={setPw} />
              <button className="btn btn-ink" disabled={busy || !pw} data-testid="button-enable-2fa"><KeyRound size={15} />{busy ? 'Starting...' : 'Set up two-factor'}</button>
            </form>
          )}
          {mfaMsg && <div className="mt-3"><Notice tone={mfaMsg.ok ? 'ok' : 'bad'}>{mfaMsg.text}</Notice></div>}
        </section>

        <LinkedAccounts />
        <section className="panel p-6" aria-labelledby="sess-h">
          <h2 id="sess-h" className="font-display text-2xl flex gap-2 items-center"><Monitor size={20} className="text-primary" />Active sessions</h2>
          <div className="mt-4">
            {sErr ? <ErrorState error={new Error(sErr)} onRetry={load} /> : !sessions ? <Skeleton lines={2} /> : sessions.length === 0 ? <p className="hint">No sessions reported.</p> : (
              <ul className="divide-y divide-border">{sessions.map((s) => (
                <li key={s.token} className="py-3 flex justify-between gap-3 items-center">
                  <div className="min-w-0"><p className="text-sm truncate">{s.userAgent || 'Unknown device'}</p><p className="meta">{s.ipAddress || ''} {s.createdAt && `· started ${ago(s.createdAt)}`}</p></div>
                  <button className="btn btn-outline btn-sm" onClick={async () => { try { await authFetch('revoke-session', { token: s.token }); toast({ title: 'Session revoked' }); load(); qc.invalidateQueries(); } catch (x) { toast({ title: 'Could not revoke', description: errMsg(x), variant: 'destructive' }); } }}>Revoke</button>
                </li>
              ))}</ul>
            )}
          </div>
        </section>

        <section className="panel p-6" aria-labelledby="exp-h">
          <h2 id="exp-h" className="font-display text-2xl flex gap-2 items-center"><Download size={20} className="text-primary" />Export your data</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-4">A JSON file with your profile, posts, commitments and preferences.</p>
          <button className="btn btn-outline" data-testid="button-export" onClick={async () => { try { await downloadFile('/api/account/export', 'account-export.json'); } catch (x) { toast({ title: 'Export failed', description: errMsg(x), variant: 'destructive' }); } }}>Download export</button>
        </section>

        <section className="panel p-6 border-destructive/40" aria-labelledby="del-h">
          <h2 id="del-h" className="font-display text-2xl flex gap-2 items-center text-destructive"><Trash2 size={20} />Delete account</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-4">Permanently removes your account and personal data. Public contributions may be retained without your name, per the privacy notice.</p>
          <button className="btn btn-danger" onClick={() => setDel(true)} data-testid="button-delete-account">Delete my account</button>
          <ConfirmDialog open={del} onOpenChange={setDel} title="Delete your account?" body="This cannot be undone." confirmLabel="Delete permanently" typed="DELETE"
            onConfirm={async () => { const r = await run('delete-account', undefined, { confirmation: 'DELETE' }); if (!r.ok) throw new Error(r.message); clearPendingDrafts(); await resetIdentity(qc); nav('/'); }} />
        </section>
      </div>
    </AccountShell>
  );
}

/* ----------------------- setup ----------------------- */
export function Setup() {
  const site = useSite();
  const { data: me } = useMe();
  const { run, pending } = useAct();
  const qc = useQueryClient();
  const [f, setF] = useState({ secret: '', name: '', tagline: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, canonicalUrl: window.location.origin, contactEmail: '', policyText: '', supportPayee: '', supportWording: '', primary: '', accent: '', logo: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (site.isLoading) return <Page narrow><Skeleton /></Page>;
  if (site.error) return <Page narrow><ErrorState error={site.error} onRetry={() => site.refetch()} /></Page>;
  const s = site.data!;
  return (
    <Page narrow>
      <PageHead kicker="Installation" title="First-run setup" lede="Name the publication, set its colours, and claim the owner role with the one-time setup secret." />
      {!s.setupRequired ? <Empty title="Setup is complete" body="This installation is already configured. Owners can change settings from the desk."><Link href="/admin/settings" className="btn btn-outline">Open settings</Link></Empty> :
        !s.setupEnabled ? <Notice tone="warn"><strong>Setup is blocked.</strong> The operator must configure a one-time setup secret on the server before this installation can be claimed.</Notice> :
        !me?.authenticated ? <Notice tone="info">First <Link href="/account/register?returnTo=/setup" className="underline font-medium">create an account</Link> or <Link href="/account/login?returnTo=/setup" className="underline font-medium">sign in</Link>. That account becomes the owner.</Notice> : (
          <form className="space-y-5" onSubmit={async (e) => {
            e.preventDefault();
            if (!f.secret || !f.name) { setMsg({ ok: false, text: 'Setup secret and site name are required.' }); return; }
            try { const r = await run('setup', undefined, f); setMsg({ ok: r.ok, text: r.message }); if (r.ok) qc.invalidateQueries(); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); }
          }}>
            <F id="s-secret" label="Setup secret" type="password" value={f.secret} onChange={(v) => setF({ ...f, secret: v })} hint="Provided by whoever deployed this server." />
            <SettingsFields f={f} setF={(x) => setF({ ...f, ...x })} />
            {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
            <button className="btn btn-ink" disabled={pending} data-testid="button-setup">{pending ? 'Saving...' : 'Complete setup'}</button>
          </form>
        )}
    </Page>
  );
}

export type SettingsForm = { name: string; tagline: string; timezone: string; canonicalUrl: string; contactEmail: string; policyText: string; supportPayee: string; supportWording: string; primary: string; accent: string; logo: string };
export function SettingsFields({ f, setF, disabled }: { f: SettingsForm; setF: (x: Partial<SettingsForm>) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled} className="space-y-5">
      <div className="grid sm:grid-cols-2 gap-4">
        <F id="s-name" label="Publication name" value={f.name} onChange={(v) => setF({ name: v })} />
        <F id="s-tz" label="Timezone" value={f.timezone} onChange={(v) => setF({ timezone: v })} hint="IANA name, e.g. America/Chicago" />
      </div>
      <F id="s-tag" label="Tagline" value={f.tagline} onChange={(v) => setF({ tagline: v })} />
      <div className="grid sm:grid-cols-2 gap-4">
        <F id="s-url" label="Canonical URL" value={f.canonicalUrl} onChange={(v) => setF({ canonicalUrl: v })} />
        <F id="s-mail" label="Contact email" type="email" value={f.contactEmail} onChange={(v) => setF({ contactEmail: v })} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        {(['primary', 'accent'] as const).map((k) => (
          <div key={k} className="field"><label className="label capitalize" htmlFor={`s-${k}`}>{k} colour</label>
            <div className="flex gap-2"><input type="color" aria-label={`${k} picker`} value={/^#[0-9a-f]{6}$/i.test(f[k]) ? f[k] : '#1f4fc0'} onChange={(e) => setF({ [k]: e.target.value })} className="h-10 w-12 rounded border" /><input id={`s-${k}`} className="input font-mono" value={f[k]} onChange={(e) => setF({ [k]: e.target.value })} placeholder="#rrggbb" /></div>
          </div>
        ))}
      </div>
      <ImageField id="s-logo" label="Logo" value={f.logo} onChange={(v) => setF({ logo: v })} />
      <div className="grid sm:grid-cols-2 gap-4">
        <F id="s-payee" label="Support legal payee" value={f.supportPayee} onChange={(v) => setF({ supportPayee: v })} hint="Shown publicly on the support page. Leave empty to disable support payments." />
        <F id="s-wording" label="Support heading" value={f.supportWording} onChange={(v) => setF({ supportWording: v })} hint="Public wording, e.g. Support this community" />
      </div>
      <div className="field"><label className="label" htmlFor="s-policy">Additional policy text</label><p className="hint">Shown publicly on the Guidelines page.</p><textarea id="s-policy" className="input" value={f.policyText} onChange={(e) => setF({ policyText: e.target.value })} /></div>
    </fieldset>
  );
}
