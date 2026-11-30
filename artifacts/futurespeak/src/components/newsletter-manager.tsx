import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { ConfirmDialog } from '@/components/parts';
import { ErrorState, Notice, Skeleton } from '@/components/shell';
import { errMsg, errStatus, fmtDate, hasRole, mfaState, useAct, useMe } from '@/lib/fs';

type Camp = Record<string, unknown> & { id: string; subject: string; body: string; status: string };
type ListData = { rows: Camp[]; total: number | null; pages: number; eligible: number | null; mail: string };
type Draft = { id: string; subject: string; body: string; version?: number };

const STATUSES = ['', 'draft', 'review', 'approved', 'queued', 'delivering', 'completed', 'cancelled'];
const MAIL: Record<string, { tone: 'ok' | 'warn' | 'bad'; text: string }> = {
  needs_setup: { tone: 'bad', text: 'Mail is not set up: no SMTP server or sender is configured. Issues can be drafted and approved but not queued.' },
  delivery_disabled: { tone: 'warn', text: 'SMTP is configured but outside delivery is turned off on this server. Queuing will be refused until the operator enables it.' },
  configured_unverified: { tone: 'warn', text: 'SMTP is configured but has not been verified. Counts below come only from what the mail server accepts or rejects.' },
};
const s = (v: unknown) => (v == null ? '' : String(v));
const n = (v: unknown) => (typeof v === 'number' ? v : 0);
const chip = (st: string) => `chip ${['completed', 'approved'].includes(st) ? 'chip-accent' : ['cancelled', 'failed', 'partial_failure'].includes(st) ? 'chip-bad' : 'chip-warn'}`;

export function NewsletterManager() {
  const { data: me } = useMe();
  const { run } = useAct();
  const roles = (me as { roles?: string[] } | undefined)?.roles;
  const allowed = hasRole(roles, 'editor');
  const verified = mfaState(me).verified;
  const [q, setQ] = useState(''); const [qa, setQa] = useState('');
  const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const [data, setData] = useState<ListData | null>(null);
  const [err, setErr] = useState(''); const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState<Camp | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [when, setWhen] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const load = async (findId?: string): Promise<Camp[] | null> => {
    setLoading(true); setErr('');
    try {
      const r = await run('newsletter-campaigns', undefined, findId ? { page: 1, q: '', status: '' } : { page, q: qa, status });
      if (!r.ok) { setErr(r.message || 'Issues could not be loaded.'); return null; }
      const d = (r.data ?? {}) as Record<string, unknown>;
      const rows = Array.isArray(d.campaigns) ? (d.campaigns as Camp[]) : [];
      setData({ rows, total: typeof d.total === 'number' ? d.total : null, pages: typeof d.pages === 'number' ? d.pages : 1, eligible: typeof d.eligible === 'number' ? d.eligible : null, mail: s(d.mail) });
      if (findId) { setPage(1); setQ(''); setQa(''); setStatus(''); }
      setSel((cur) => (cur ? rows.find((x) => x.id === cur.id) ?? cur : null));
      return rows;
    } catch (x) { setErr(errMsg(x)); return null; } finally { setLoading(false); }
  };
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => { if (allowed) loadRef.current(); }, [allowed, page, qa, status]);

  if (!allowed) return null;

  const act = async (key: string, action: string, id: string, value?: Record<string, unknown>) => {
    setBusy(key); setNote(null);
    try { const r = await run(action, id, value); setNote({ ok: r.ok, text: r.message || (r.ok ? 'Done.' : 'Refused.') }); await load(); return r.ok; }
    catch (x) { setNote({ ok: false, text: errMsg(x) }); return false; }
    finally { setBusy(''); }
  };

  const save = async () => {
    if (!draft) return;
    const subject = draft.subject.trim(); const body = draft.body;
    if (subject.length < 3 || subject.length > 180) { setNote({ ok: false, text: 'Subject must be 3 to 180 characters.' }); return; }
    if (body.trim().length < 10 || body.length > 40000) { setNote({ ok: false, text: 'Body must be 10 to 40,000 characters.' }); return; }
    setBusy('save'); setNote(null);
    try {
      const r = await run('newsletter-campaign-save', draft.id || undefined, { subject, body, ...(draft.id && draft.version != null ? { version: draft.version } : {}) });
      if (!r.ok) { setNote({ ok: false, text: r.message || 'Not saved.' }); return; }
      const newId = s((r.data as Record<string, unknown> | undefined)?.id ?? draft.id);
      const okText = r.message || 'Draft saved. Any earlier approval was reset.';
      const rows = await load(newId);
      const row = rows?.find((x) => x.id === newId);
      setDraft(null);
      if (row) setSel(row);
      else { setSel(null); setNote({ ok: true, text: `${okText} Refresh the list to open it.` }); return; }
      setNote({ ok: true, text: okText });
    } catch (x) {
      setNote({ ok: false, text: errStatus(x) === 409 ? 'Someone else changed this issue since you opened it. Your text is kept here: copy it, reload, and reapply your edits.' : errMsg(x) });
    } finally { setBusy(''); }
  };

  const mail = data ? MAIL[data.mail] : undefined;
  const writeOk = verified;

  return (
    <section aria-labelledby="nl-mgr-h" className="space-y-4 min-w-0">
      <div className="flex flex-wrap gap-2 items-end">
        <div className="mr-auto">
          <h2 id="nl-mgr-h" className="font-display text-2xl">Newsletter issues</h2>
          <p className="hint">Sent only to confirmed subscribers. Opt-in is checked again for each recipient at send time.</p>
        </div>
        <button className="btn btn-ink btn-sm" disabled={!writeOk} onClick={() => { setSel(null); setNote(null); setDraft({ id: '', subject: '', body: '' }); }} data-testid="button-new-issue">New issue</button>
      </div>
      {!verified && <Notice tone="warn">Verify two-factor for this session to write, approve or send issues. <Link href="/account/security" className="underline">Security</Link></Notice>}
      {data && (mail ? <Notice tone={mail.tone}>{mail.text}</Notice> : <Notice tone="info">Mail server configured.</Notice>)}
      {data && <p className="text-sm">Eligible confirmed subscribers right now: <strong data-testid="text-eligible">{data.eligible ?? 0}</strong>{data.eligible === 0 ? '. Queuing an issue will reach nobody.' : '.'}</p>}

      {draft ? (
        <form className="panel p-5 space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <h3 className="font-display text-xl">{draft.id ? 'Edit draft' : 'New draft'}</h3>
          <div className="field"><label className="label" htmlFor="nl-subj">Subject</label><input id="nl-subj" className="input" maxLength={180} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} data-testid="input-issue-subject" /></div>
          <div className="field"><label className="label" htmlFor="nl-body">Body (plain text)</label><textarea id="nl-body" className="input font-mono text-sm min-h-[280px]" maxLength={40000} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} data-testid="input-issue-body" /><p className="hint">{draft.body.length.toLocaleString()} / 40,000. An unsubscribe link is added by the server.</p></div>
          {note && <Notice tone={note.ok ? 'ok' : 'bad'}>{note.text}</Notice>}
          <div className="flex gap-2"><button className="btn btn-ink" disabled={busy === 'save' || !writeOk} data-testid="button-save-issue">{busy === 'save' ? 'Saving...' : 'Save draft'}</button><button type="button" className="btn btn-ghost" onClick={() => { setDraft(null); setNote(null); }}>Close</button></div>
        </form>
      ) : sel ? (
        <article className="panel p-5 space-y-4" aria-labelledby="nl-sel-h">
          <div className="flex flex-wrap gap-2 items-start justify-between">
            <div><h3 id="nl-sel-h" className="font-display text-xl">{sel.subject}</h3>
              <p className="meta">v{s(sel.version) || '1'} · created {fmtDate(s(sel.created_at))}{sel.approved_at ? ` · approved ${fmtDate(s(sel.approved_at))}` : ''}{sel.scheduled_at ? ` · scheduled ${fmtDate(s(sel.scheduled_at), 'MMM d, h:mm a')}` : ''}</p></div>
            <span className="flex gap-1 flex-wrap"><span className={chip(sel.status)}>{sel.status}</span>{sel.deliveryStatus ? <span className={chip(s(sel.deliveryStatus))}>{s(sel.deliveryStatus).replace(/_/g, ' ')}</span> : null}</span>
          </div>
          <Counts c={sel} />
          {sel.dispatch_status ? <p className="text-sm">Dispatch: {s(sel.dispatch_status).replace(/_/g, ' ')}{sel.dispatch_error ? <span className="block err">{s(sel.dispatch_error)}</span> : null}</p> : null}
          <pre className="panel p-4 bg-muted/30 whitespace-pre-wrap break-words text-sm font-mono max-h-[420px] overflow-auto">{sel.body}</pre>
          {note && <Notice tone={note.ok ? 'ok' : 'bad'}>{note.text}</Notice>}
          <div className="flex flex-wrap gap-2 items-end">
            {sel.status === 'draft' && <>
              <button className="btn btn-outline btn-sm" disabled={!writeOk} onClick={() => { setNote(null); setDraft({ id: sel.id, subject: sel.subject, body: sel.body, version: typeof sel.version === 'number' ? sel.version : undefined }); }}>Edit draft</button>
              <button className="btn btn-ink btn-sm" disabled={!writeOk || !!busy} onClick={() => act('review', 'newsletter-campaign-review', sel.id)} data-testid="button-issue-review">Send to review</button>
            </>}
            {sel.status === 'review' && <button className="btn btn-ink btn-sm" disabled={!writeOk || !!busy} onClick={() => act('approve', 'newsletter-campaign-approve', sel.id)} data-testid="button-issue-approve">Approve</button>}
            {sel.status === 'approved' && <>
              <div className="field !mb-0"><label className="label" htmlFor="nl-when">Send at (optional, {tz})</label><input id="nl-when" type="datetime-local" className="input !min-h-9" value={when} onChange={(e) => setWhen(e.target.value)} /></div>
              <button className="btn btn-ink btn-sm" disabled={!writeOk || !!busy} onClick={async () => {
                const value: Record<string, unknown> = {};
                if (when) { const d = new Date(when); if (Number.isNaN(d.getTime())) { setNote({ ok: false, text: 'That date is not valid.' }); return; } value.scheduledAt = d.toISOString(); }
                if (await act('queue', 'newsletter-campaign-queue', sel.id, value)) setWhen('');
              }} data-testid="button-issue-queue">{busy === 'queue' ? 'Queuing...' : when ? 'Schedule' : 'Queue now'}</button>
            </>}
            {['review', 'approved', 'queued', 'delivering'].includes(sel.status) && <button className="btn btn-danger btn-sm" disabled={!writeOk || !!busy} onClick={() => setCancelOpen(true)} data-testid="button-issue-cancel">Cancel issue</button>}
            {(n(sel.failed) > 0 || s(sel.dispatch_status) === 'failed') && <button className="btn btn-outline btn-sm" disabled={!writeOk || !!busy} onClick={() => act('retry', 'newsletter-campaign-retry', sel.id)} data-testid="button-issue-retry">Retry failed</button>}
            {sel.status !== 'draft' && <button className="btn btn-ghost btn-sm" disabled={!writeOk} onClick={() => { setNote(null); setSel(null); setDraft({ id: '', subject: sel.subject, body: sel.body }); }}>Copy as new draft</button>}
            <button className="btn btn-ghost btn-sm ml-auto" onClick={() => { setSel(null); setNote(null); }}>Back to list</button>
          </div>
          {n(sel.uncertain) > 0 && <p className="hint">Uncertain messages may or may not have reached the mail server and are not retried automatically, to avoid duplicates.</p>}
          <ConfirmDialog open={cancelOpen} onOpenChange={setCancelOpen} title="Cancel this issue?" body="Messages not yet handed to the mail server are cancelled. Mail already accepted or in flight cannot be recalled." typed="CANCEL ISSUE" confirmLabel="Cancel issue"
            onConfirm={async () => { const r = await run('newsletter-campaign-cancel', sel.id, { confirmation: 'CANCEL ISSUE' }); if (!r.ok) throw new Error(r.message || 'Cancellation refused.'); setNote({ ok: true, text: r.message || 'Cancellation recorded.' }); setCancelOpen(false); await load(); }} />
        </article>
      ) : (
        <>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setQa(q.trim()); }}>
            <label className="sr-only" htmlFor="nl-q">Search issues</label>
            <input id="nl-q" type="search" className="input !min-h-9 w-full sm:!w-56" placeholder="Search subjects" value={q} onChange={(e) => setQ(e.target.value)} />
            <label className="sr-only" htmlFor="nl-st">Status</label>
            <select id="nl-st" className="input !min-h-9 w-full sm:!w-40" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>{STATUSES.map((x) => <option key={x} value={x}>{x || 'Any status'}</option>)}</select>
            <button className="btn btn-outline btn-sm">Search</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={() => load()}>Refresh</button>
          </form>
          {note && <Notice tone={note.ok ? 'ok' : 'bad'}>{note.text}</Notice>}
          {err ? <ErrorState error={new Error(err)} onRetry={load} /> : !data ? <Skeleton lines={3} /> : data.rows.length === 0 ? (
            <p className="hint panel p-4">{qa || status ? 'No issues match this search.' : 'No issues yet. Start a new issue to draft one.'}</p>
          ) : (
            <ul className={`panel divide-y divide-border ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
              {data.rows.map((c) => (
                <li key={c.id}><button className="w-full text-left p-4 hover:bg-muted/40 flex flex-wrap gap-3 justify-between" onClick={() => { setNote(null); setSel(c); }} data-testid={`row-issue-${c.id}`}>
                  <span className="min-w-0"><span className="font-medium block">{c.subject}</span><span className="meta">{fmtDate(s(c.created_at))}{c.recipients != null ? ` · ${n(c.recipients)} recipients · ${n(c.accepted)} accepted · ${n(c.failed)} failed` : ''}</span></span>
                  <span className="flex gap-1"><span className={chip(c.status)}>{c.status}</span>{c.deliveryStatus ? <span className={chip(s(c.deliveryStatus))}>{s(c.deliveryStatus).replace(/_/g, ' ')}</span> : null}</span>
                </button></li>
              ))}
            </ul>
          )}
          {data && data.pages > 1 && (
            <nav aria-label="Issue pages" className="flex items-center gap-3 text-sm">
              <button className="btn btn-outline btn-sm" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Previous</button>
              <span>Page {page} of {data.pages}{data.total != null ? ` · ${data.total} issues` : ''}</span>
              <button className="btn btn-outline btn-sm" disabled={page >= data.pages || loading} onClick={() => setPage(page + 1)}>Next</button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

function Counts({ c }: { c: Camp }) {
  const items: [string, unknown][] = [['Recipients', c.recipients], ['Accepted by mail server', c.accepted], ['Pending', c.pending], ['Failed', c.failed], ['Uncertain', c.uncertain], ['Cancelled', c.cancelled]];
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-border border border-border text-sm">
      {items.map(([k, v]) => <div key={k} className="bg-card p-3"><dt className="meta">{k}</dt><dd className="font-display text-2xl">{n(v)}</dd></div>)}
    </dl>
  );
}
