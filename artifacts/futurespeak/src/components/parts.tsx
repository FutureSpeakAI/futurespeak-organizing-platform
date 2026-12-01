import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { Bookmark, Bell, Flag, Share2, ThumbsUp, CornerDownRight, BadgeCheck, EyeOff, Download, Upload, Link2, Copy, Pencil, BellOff, Ban, Lock, Pin } from 'lucide-react';
import {
  useListRecords,
  useCreateRecord,
  useUpdateRecord,
  useGetWorkspace,
  usePerformAction,
  getListRecordsQueryKey,
  getGetWorkspaceQueryKey,
  type ContentRecord,
} from '@workspace/api-client-react';
import { mfaState, useAct, useMe, errMsg, pending, ago, interacted, here, hasRole, str, downloadFile, useRestricted, copyText, errStatus, revealDestination } from '@/lib/fs';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { Skeleton, ErrorState, Notice } from '@/components/shell';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { eventSchedule } from '@/lib/tz';

export function useWorkspace(enabled: boolean) {
  return useGetWorkspace({ query: { enabled, queryKey: getGetWorkspaceQueryKey() } });
}

export function Toggle({ id, action, label, onLabel, icon: Icon, kind }: { id: string; action: string; label: string; onLabel: string; icon: typeof Bookmark; kind?: string }) {
  const { data: me } = useMe();
  const { data: ws } = useWorkspace(!!me?.authenticated);
  const { run, pending: busy } = useAct();
  const { toast } = useToast();
  const on = interacted(ws, id, action);
  const { restricted } = useRestricted();
  if (restricted) return <button className="btn btn-outline btn-sm" disabled title="Unavailable while your account is restricted"><Icon size={14} />{label}</button>;
  if (!me?.authenticated) {
    return <Link href={`/account/login?returnTo=${encodeURIComponent(here())}`} className="btn btn-outline btn-sm"><Icon size={14} />{label}</Link>;
  }
  return (
    <button className={`btn btn-outline btn-sm ${on ? 'btn-on' : ''}`} aria-pressed={on} disabled={busy} data-testid={`button-${action}-${id}`}
      onClick={async () => {
        try { const r = await run(action, id, { enabled: !on }, kind); toast({ title: r.message || (on ? 'Removed' : 'Done') }); }
        catch (e) { toast({ title: 'Could not update', description: errMsg(e), variant: 'destructive' }); }
      }}>
      <Icon size={14} className={on ? 'fill-current' : ''} />{on ? onLabel : label}
    </button>
  );
}

export function ReportDialog({ targetId, open, onOpenChange }: { targetId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateRecord();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { if (open) { setReason(''); setErr(''); setDone(''); } }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">Report to moderators</DialogTitle>
          <DialogDescription>Moderators review every report against the community guidelines. The author is not told who reported.</DialogDescription>
        </DialogHeader>
        {done ? <Notice tone="ok">{done}</Notice> : (
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            if (reason.trim().length < 5) { setErr('Tell moderators briefly what is wrong (at least 5 characters).'); return; }
            try {
              await create.mutateAsync({ kind: 'report', data: { title: 'Report', body: reason, status: 'open', data: { targetId, reason } } });
              setDone('Report received. Moderators will review it.');
            } catch (x) { setErr(errMsg(x)); }
          }}>
            <div className="field">
              <label className="label" htmlFor="report-reason">What is the problem?</label>
              <textarea id="report-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'report-err' : undefined} data-testid="input-report-reason" />
              {err && <p id="report-err" className="err" role="alert">{err}</p>}
            </div>
            <button className="btn btn-ink w-full" disabled={create.isPending} data-testid="button-submit-report">{create.isPending ? 'Sending...' : 'Send report'}</button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function shareUrl() { return window.location.origin + window.location.pathname; }
export function shareCaption(r: ContentRecord): string {
  const ex = str(r.data, 'excerpt') || r.body.replace(/[#>*_-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 180);
  const when = r.kind === 'event' && str(r.data, 'startsAt') ? ` (${eventSchedule(r.data).label})` : '';
  return `${r.title}${when}${ex ? ` - ${ex}${ex.length >= 180 ? '...' : ''}` : ''}`;
}

/** Author-only edit of own topic/comment; sends version so the server can reject stale saves. */
export function OwnEdit({ record, onDone, withTitle }: { record: ContentRecord; onDone: () => void; withTitle?: boolean }) {
  const upd = useUpdateRecord();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [title, setTitle] = useState(record.title);
  const [body, setBody] = useState(record.body);
  const [err, setErr] = useState('');
  const [conflict, setConflict] = useState(false);
  return (
    <form className="space-y-2 mt-2" onSubmit={async (e) => {
      e.preventDefault(); setErr(''); setConflict(false);
      if (!body.trim()) { setErr('Text cannot be empty.'); return; }
      try {
        await upd.mutateAsync({ kind: record.kind, id: record.id, data: { title: withTitle ? title.trim() : record.title, body: body.trim(), status: record.status, category: record.category, parent: record.parent, version: record.version, data: record.data } });
        await qc.invalidateQueries({ queryKey: ['/api/records'] });
        qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).includes(record.id) });
        toast({ title: 'Edit saved' }); onDone();
      } catch (x) { if (errStatus(x) === 409) setConflict(true); setErr(errMsg(x)); }
    }}>
      {withTitle && <><label className="label" htmlFor={`et-${record.id}`}>Title</label><input id={`et-${record.id}`} className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></>}
      <label className="sr-only" htmlFor={`eb-${record.id}`}>Edit text</label>
      <textarea id={`eb-${record.id}`} className="input" aria-invalid={!!err} aria-describedby={err ? `eb-${record.id}-e` : undefined} value={body} onChange={(e) => setBody(e.target.value)} data-testid={`input-edit-${record.id}`} />
      {conflict ? <Notice tone="bad">This was changed elsewhere since you opened it. Copy your text, reload the page, and apply it again.</Notice> : err && <p id={`eb-${record.id}-e`} className="err" role="alert">{err}</p>}
      <div className="flex gap-2"><button className="btn btn-ink btn-sm" disabled={upd.isPending} data-testid={`button-save-edit-${record.id}`}>{upd.isPending ? 'Saving...' : 'Save edit'}</button><button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

/** Mute (thread) or block (author) with confirmation and an Undo toast. */
export function SafetyToggle({ type, id, label, onLabel, body, kind }: { type: 'mute' | 'block'; id: string; label: string; onLabel: string; body: string; kind?: string }) {
  const { data: me } = useMe();
  const { data: ws } = useWorkspace(!!me?.authenticated);
  const { run, pending: busy } = useAct();
  const { toast } = useToast();
  const [ask, setAsk] = useState(false);
  const on = interacted(ws, id, type);
  if (!me?.authenticated || id === me.id) return null;
  const Icon = type === 'mute' ? BellOff : Ban;
  const set = async (enabled: boolean, undo = true) => {
    const r = await run(type, id, { enabled }, kind);
    if (!r.ok) throw new Error(r.message);
    toast({ title: r.message || (enabled ? onLabel : 'Undone'), action: undo ? <ToastAction altText="Undo" onClick={() => { set(!enabled, false).catch((e) => toast({ title: 'Undo failed', description: errMsg(e), variant: 'destructive' })); }}>Undo</ToastAction> : undefined });
  };
  return (
    <>
      <button className={`btn btn-ghost btn-sm ${on ? 'text-primary' : ''}`} aria-pressed={on} disabled={busy} data-testid={`button-${type}-${id}`}
        onClick={() => on ? set(false).catch((e) => toast({ title: 'Failed', description: errMsg(e), variant: 'destructive' })) : setAsk(true)}><Icon size={13} />{on ? onLabel : label}</button>
      <ConfirmDialog open={ask} onOpenChange={setAsk} title={label} body={body} confirmLabel={label} onConfirm={() => set(true)} />
    </>
  );
}

export function RecordActions({ record }: { record: ContentRecord }) {
  const [rep, setRep] = useState(false);
  const { data: me } = useMe();
  const { toast } = useToast();
  return (
    <div className="flex flex-wrap gap-2">
      <Toggle id={record.id} action="bookmark" label="Save" onLabel="Saved" icon={Bookmark} kind={record.kind} />
      <Toggle id={record.id} action="follow" label="Follow" onLabel="Following" icon={Bell} kind={record.kind} />
      {typeof navigator !== 'undefined' && !!navigator.share && <button className="btn btn-outline btn-sm" data-testid="button-share" onClick={async () => {
        try { await navigator.share({ title: record.title, text: shareCaption(record), url: shareUrl() }); } catch { /* cancelled */ }
      }}><Share2 size={14} />Share</button>}
      <button className="btn btn-outline btn-sm" data-testid="button-copy-link" onClick={async () => { toast({ title: (await copyText(shareUrl())) ? 'Link copied' : 'Copy failed. Select the address bar instead.' }); }}><Link2 size={14} />Copy link</button>
      <button className="btn btn-outline btn-sm" data-testid="button-copy-caption" onClick={async () => { toast({ title: (await copyText(`${shareCaption(record)}\n\n${shareUrl()}`)) ? 'Caption copied' : 'Copy failed' }); }}><Copy size={14} />Copy caption</button>
      <button className="btn btn-outline btn-sm" data-testid="button-share-graphic" onClick={async () => {
        try { await downloadFile(`/api/share/${record.id}.svg`, `share-${record.id}.svg`); }
        catch (e) { toast({ title: 'Share graphic unavailable', description: errMsg(e), variant: 'destructive' }); }
      }}><Download size={14} />Share graphic</button>
      {me?.authenticated && <button className="btn btn-ghost btn-sm" onClick={() => setRep(true)} data-testid="button-report"><Flag size={14} />Report</button>}
      <ReportDialog targetId={record.id} open={rep} onOpenChange={setRep} />
      <DiscussionModeration record={record} />
    </div>
  );
}

function DiscussionModeration({ record }: { record: ContentRecord }) {
  const { data: me } = useMe();
  const { run } = useAct();
  const qc = useQueryClient();
  const { toast } = useToast();
  const curLocked = record.status === 'locked' || record.data?.locked === true;
  const curPinned = record.data?.pinned === true;
  const [open, setOpen] = useState(false);
  const [locked, setLocked] = useState(curLocked);
  const [pinned, setPinned] = useState(curPinned);
  useEffect(() => { if (open) { setLocked(curLocked); setPinned(curPinned); } }, [open, curLocked, curPinned]);
  const roles = (me as { roles?: string[] } | undefined)?.roles;
  if (!me?.authenticated || !hasRole(roles, 'moderator')) return null;
  if (!['article', 'topic'].includes(record.kind) || !['published', 'locked'].includes(String(record.status))) return null;
  const verified = mfaState(me).verified;
  return (
    <>
      <button className="btn btn-ghost btn-sm" disabled={!verified} title={verified ? undefined : 'Verify two-factor for this session first'} onClick={() => setOpen(true)} data-testid="button-moderate-discussion">
        {curLocked ? <Lock size={14} /> : <Pin size={14} />}Discussion{curLocked ? ' locked' : ''}{curPinned ? ' · pinned' : ''}
      </button>
      <ReasonDialog open={open} onOpenChange={setOpen} danger={false} title="Moderate this discussion" confirmLabel="Save discussion settings"
        context={<p>Changes only the conversation thread. {record.kind === 'article' ? 'The article stays published as it is.' : ''}</p>}
        extra={<fieldset className="space-y-2 text-sm"><legend className="label">Thread settings</legend>
          <label className="flex gap-2 items-center"><input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} data-testid="checkbox-discussion-locked" />Locked: no new replies</label>
          <label className="flex gap-2 items-center"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} data-testid="checkbox-discussion-pinned" />Pinned to the top of community lists</label>
        </fieldset>}
        onSubmit={async (reason) => {
          if (locked === curLocked && pinned === curPinned) throw new Error('Nothing changed. Toggle lock or pin first.');
          const r = await run('moderate-discussion', record.id, { locked, pinned, reason });
          if (!r.ok) throw new Error(r.message || 'The discussion could not be updated.');
          qc.invalidateQueries();
          toast({ title: r.message || 'Discussion updated' });
        }} />
    </>
  );
}

/* ---------------- Discussion ---------------- */
function Composer({ rootId, replyTo, onDone, autoFocus }: { rootId: string; replyTo?: string; onDone?: () => void; autoFocus?: boolean }) {
  const key = replyTo ? `${rootId}:${replyTo}` : rootId;
  const [text, setText] = useState(() => pending.get(key));
  const [err, setErr] = useState('');
  const create = useCreateRecord();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { toast } = useToast();
  const update = (v: string) => { setText(v); pending.set(key, v); };
  const { restricted } = useRestricted();
  if (restricted) return <Notice tone="warn">Posting is unavailable while your account is restricted. See <Link href="/account#notices" className="underline">your notices</Link> to appeal.</Notice>;

  if (!me?.authenticated) {
    return (
      <div className="panel p-5 space-y-3">
        <label className="label" htmlFor={`c-${key}`}>Your contribution</label>
        <textarea id={`c-${key}`} className="input" value={text} onChange={(e) => update(e.target.value)} placeholder="Draft your reply. It will be kept while you sign in." data-testid="input-comment-guest" />
        <div className="flex flex-wrap gap-2 items-center">
          <Link href={`/account/register?returnTo=${encodeURIComponent(here().split('#')[0] + '#discussion')}`} className="btn btn-ink" data-testid="link-register-to-comment">Create account to post</Link>
          <Link href={`/account/login?returnTo=${encodeURIComponent(here().split('#')[0] + '#discussion')}`} className="btn btn-outline">Sign in</Link>
          {text && <span className="hint">Draft kept on this device.</span>}
        </div>
      </div>
    );
  }
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (!text.trim()) { setErr('Write something before posting.'); return; }
      setErr('');
      try {
        await create.mutateAsync({ kind: 'comment', data: { title: '', body: text.trim(), status: 'published', parent: rootId, data: replyTo ? { replyTo } : {} } });
        pending.set(key, '');
        setText('');
        await qc.invalidateQueries({ queryKey: getListRecordsQueryKey({ kind: 'comment', parent: rootId }) });
        toast({ title: 'Posted' });
        onDone?.();
      } catch (x) { setErr(errMsg(x)); }
    }}>
      <label className="sr-only" htmlFor={`c-${key}`}>{replyTo ? 'Reply' : 'Add to the discussion'}</label>
      <textarea id={`c-${key}`} autoFocus={autoFocus} className="input" value={text} onChange={(e) => update(e.target.value)} placeholder={replyTo ? 'Reply with care...' : 'Add evidence, a question, or a counterpoint...'} aria-invalid={!!err} data-testid="input-comment" />
      {err && <p className="err" role="alert">{err}</p>}
      <div className="flex gap-2 items-center">
        <button className="btn btn-ink" disabled={create.isPending} data-testid="button-post-comment">{create.isPending ? 'Posting...' : replyTo ? 'Post reply' : 'Post'}</button>
        {onDone && <button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button>}
        <span className="hint ml-auto">Posting as {me.name}{me.emailVerified === false ? ' (email unverified)' : ''}</span>
      </div>
    </form>
  );
}

function Comment({ c, replies, rootId, rootKind, depth }: { c: ContentRecord; replies: ContentRecord[]; rootId: string; rootKind: string; depth: number }) {
  const [replying, setReplying] = useState(false);
  const [rep, setRep] = useState(false);
  const [hide, setHide] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showBlocked, setShowBlocked] = useState(false);
  const { data: me } = useMe();
  const { data: ws } = useWorkspace(!!me?.authenticated);
  const { run, pending: busy } = useAct();
  const { toast } = useToast();
  const { restricted } = useRestricted();
  const accepted = !!c.data?.acceptedSource;
  const helpful = interacted(ws, c.id, 'helpful');
  const mine = !!me?.id && me.id === c.authorId;
  const blocked = !!c.authorId && interacted(ws, c.authorId, 'block');
  const act = async (a: string, v?: Record<string, unknown>) => {
    try { const r = await run(a, c.id, v, 'comment'); toast({ title: r.message || 'Updated' }); }
    catch (e) { toast({ title: 'Action failed', description: errMsg(e), variant: 'destructive' }); }
  };
  return (
    <li className={`${depth ? 'pl-5 md:pl-8 border-l-2 border-accent/40' : ''}`} id={`c-${c.id}`}>
      <article className="py-5" data-testid={`comment-${c.id}`}>
        <header className="flex flex-wrap items-center gap-2 mb-2">
          <span className="grid place-items-center h-7 w-7 rounded-full bg-secondary text-xs font-semibold">{c.authorName.slice(0, 1).toUpperCase()}</span>
          {c.authorId ? <Link href={`/people/${c.authorId}`} className="font-medium text-sm hover:text-primary">{c.authorName}</Link> : <span className="font-medium text-sm">{c.authorName}</span>}
          <time className="meta" dateTime={c.createdAt}>{ago(c.createdAt)}</time>
          {accepted && <span className="chip chip-accent"><BadgeCheck size={11} />Accepted source</span>}
          {c.status !== 'published' && <span className="chip chip-warn">{c.status}</span>}
          {c.demonstration && <span className="chip">Demo</span>}
        </header>
        {blocked && !showBlocked ? <p className="hint">Comment from a member you blocked. <button className="underline" onClick={() => setShowBlocked(true)}>Show anyway</button></p> :
          editing ? <OwnEdit record={c} onDone={() => setEditing(false)} /> : <div className="font-serif text-[1.08rem] leading-relaxed whitespace-pre-wrap">{c.body}</div>}
        <div className="flex flex-wrap gap-1 mt-2 -ml-2">
          {me?.authenticated && !restricted && !mine && <button className={`btn btn-ghost btn-sm ${helpful ? 'text-primary font-semibold' : ''}`} aria-pressed={helpful} disabled={busy} onClick={() => act('helpful', { enabled: !helpful })} data-testid={`button-helpful-${c.id}`}><ThumbsUp size={13} className={helpful ? 'fill-current' : ''} />{helpful ? 'Marked helpful' : 'Helpful'}{c.reactions ? ` · ${c.reactions}` : ''}</button>}
          {mine && !restricted && !editing && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)} data-testid={`button-edit-${c.id}`}><Pencil size={13} />Edit</button>}
          {!mine && c.authorId && <SafetyToggle type="block" id={c.authorId} label={`Block ${c.authorName}`} onLabel="Blocked" body={`You will no longer see ${c.authorName}'s comments expanded, and they cannot reply to you. You can undo this from your account.`} kind="person" />}
          {depth === 0 && <button className="btn btn-ghost btn-sm" onClick={() => setReplying(!replying)} aria-expanded={replying} data-testid={`button-reply-${c.id}`}><CornerDownRight size={13} />Reply</button>}
          {me?.authenticated && <button className="btn btn-ghost btn-sm" onClick={() => setRep(true)}><Flag size={13} />Report</button>}
          {rootKind === 'article' && hasRole(me?.roles, 'editor') && !accepted && <button className="btn btn-ghost btn-sm" onClick={() => act('accept-source')}><BadgeCheck size={13} />Accept source</button>}
          {hasRole(me?.roles, 'moderator') && <button className="btn btn-ghost btn-sm" onClick={() => act('recognize-helpful')} data-testid={`button-recognize-${c.id}`}><BadgeCheck size={13} />Recognize helpful</button>}
          {hasRole(me?.roles, 'moderator') && <button className="btn btn-ghost btn-sm text-destructive" onClick={() => setHide(true)}><EyeOff size={13} />Hide</button>}
        </div>
        {replying && <div className="mt-3"><Composer rootId={rootId} replyTo={c.id} autoFocus onDone={() => setReplying(false)} /></div>}
      </article>
      {replies.length > 0 && <ul>{replies.map((r) => <Comment key={r.id} c={r} replies={[]} rootId={rootId} rootKind={rootKind} depth={1} />)}</ul>}
      <ReportDialog targetId={c.id} open={rep} onOpenChange={setRep} />
      <ReasonDialog open={hide} onOpenChange={setHide} title="Hide this comment" confirmLabel="Hide comment" context={<p className="font-serif whitespace-pre-wrap line-clamp-6">{c.body}</p>}
        onSubmit={async (reason) => { const r = await run('moderate', c.id, { status: 'hidden', reason, pinned: false }, 'comment'); if (!r.ok) throw new Error(r.message); toast({ title: r.message || 'Hidden' }); }} />
    </li>
  );
}

export function Discussion({ root }: { root: ContentRecord }) {
  const [page, setPage] = useState(1);
  const params = { kind: 'comment', parent: root.id, ...(page > 1 ? { page } : {}) };
  const q = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), refetchInterval: 20_000 } });
  const scrolled = useRef(false);
  useEffect(() => {
    const h = window.location.hash;
    if (!scrolled.current && q.data && (h === '#discussion' || h.startsWith('#c-'))) {
      scrolled.current = true;
      const el = document.getElementById(h.slice(1)) ?? document.getElementById('discussion');
      if (el) revealDestination(el);
      if (h.startsWith('#c-')) el?.classList.add('bg-accent/10');
    }
  }, [q.data]);
  const tree = useMemo(() => {
    const items = q.data?.items ?? [];
    const top = items.filter((c) => !str(c.data, 'replyTo'));
    const by: Record<string, ContentRecord[]> = {};
    items.forEach((c) => { const r = str(c.data, 'replyTo'); if (r) (by[r] ||= []).push(c); });
    const topIds = new Set(top.map((t) => t.id));
    const orphans = items.filter((c) => { const r = str(c.data, 'replyTo'); return r && !topIds.has(r); });
    return { top: [...top, ...orphans], by };
  }, [q.data]);
  const locked = root.status === 'locked' || !!root.data?.locked;
  return (
    <section id="discussion" aria-labelledby="disc-h" className="scroll-mt-24">
      <div className="flex flex-wrap gap-3 items-baseline justify-between rule pt-4 mb-6">
        <h2 id="disc-h" tabIndex={-1} className="font-display text-3xl">Discussion</h2>
        <span className="flex gap-2 items-center"><SafetyToggle type="mute" id={root.id} label="Mute thread" onLabel="Muted" body="You will stop getting notifications for new replies here. You can undo this any time from your account." kind={root.kind} /><span className="meta" data-testid="text-comment-count">{q.data ? `${q.data.total} ${q.data.total === 1 ? 'response' : 'responses'}` : ''}</span></span>
      </div>
      {locked ? <Notice tone="warn">This discussion is locked by moderators. Existing responses remain visible.</Notice> : <Composer rootId={root.id} />}
      <div className="mt-6">
        {q.isLoading ? <Skeleton lines={3} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> :
          tree.top.length === 0 ? <p className="font-serif italic text-muted-foreground py-6">No responses yet. Lead with a source or a sharp question.</p> : (
            <ul className="divide-y divide-border">
              {tree.top.map((c) => <Comment key={c.id} c={c} replies={tree.by[c.id] ?? []} rootId={root.id} rootKind={root.kind} depth={0} />)}
            </ul>
          )}
        {q.data && q.data.pages > 1 && (
          <div className="flex gap-2 justify-center mt-6">
            <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Earlier</button>
            <span className="meta self-center">{page} / {q.data.pages}</span>
            <button className="btn btn-outline btn-sm" disabled={page >= q.data.pages} onClick={() => setPage(page + 1)}>More</button>
          </div>
        )}
      </div>
    </section>
  );
}

/* ---------------- Ads ---------------- */
export function AdSlot({ placement, topic }: { placement: string; topic?: string }) {
  const q = useListRecords({ kind: 'ad' }, { query: { queryKey: getListRecordsQueryKey({ kind: 'ad' }), staleTime: 120_000 } });
  const act = usePerformAction();
  const seen = useRef(false);
  const ad = useMemo(() => {
    const items = (q.data?.items ?? []).filter((a) => (!str(a.data, 'placement') || str(a.data, 'placement') === placement)&&(!Array.isArray(a.data.topics)||!a.data.topics.length||!!topic&&(a.data.topics as string[]).includes(topic)));
    const topical = topic ? items.find((a) => Array.isArray(a.data?.topics) && (a.data.topics as string[]).includes(topic)) : undefined;
    return topical ?? items[0];
  }, [q.data, placement, topic]);
  const mref = useRef(act.mutateAsync);
  mref.current = act.mutateAsync;
  useEffect(() => {
    if (ad && !seen.current) { seen.current = true; mref.current({ data: { action: 'ad-impression', id: ad.id } }).catch(() => undefined); }
  }, [ad]);
  if (!ad) return null;
  const img = str(ad.data, 'image');
  return (
    <aside aria-label="Advertisement" className="panel p-4 bg-muted/40">
      <p className="meta uppercase tracking-widest mb-2">Advertisement</p>
      <a href={str(ad.data,'url')} target="_blank" rel="sponsored noopener noreferrer" className="block text-left w-full group" data-testid={`button-ad-${ad.id}`} onClick={() => {
        // Measurement must not block navigation or depend on popup permission.
        mref.current({ data: { action: 'ad-click', id: ad.id } }).catch(()=>undefined);
      }}>
        {img && <img src={img} alt={str(ad.data, 'imageAlt')} className="w-full rounded mb-3 aspect-[16/9] object-cover" />}
        <p className="font-display text-lg group-hover:text-primary">{ad.title}</p>
        {ad.body && <p className="text-sm text-muted-foreground mt-1">{ad.body}</p>}
      </a>
    </aside>
  );
}

/* ---------------- Upload ---------------- */
export function ImageField({ label, value, alt, onChange, onAlt, id }: { label: string; value: string; alt?: string; onChange: (url: string) => void; onAlt?: (a: string) => void; id: string }) {
  const act = usePerformAction();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function upload(f: File) {
    setErr('');
    if (!f.type.startsWith('image/')) { setErr('Choose an image file.'); return; }
    if (f.size > 8 * 1024 * 1024) { setErr('Images must be under 8 MB.'); return; }
    setBusy(true);
    try {
      const r = await act.mutateAsync({ data: { action: 'upload-url', value: { name: f.name, size: f.size, contentType: f.type, alt: alt ?? '' } } });
      const uploadURL = str(r.data, 'uploadURL');
      const objectPath = str(r.data, 'objectPath');
      if (!r.ok || !uploadURL) throw new Error(r.message || 'File storage is not configured on this installation.');
      const put = await fetch(uploadURL, { method: 'PUT', body: f, headers: { 'Content-Type': f.type } });
      if (!put.ok) throw new Error(`Upload failed (${put.status}).`);
      const c = await act.mutateAsync({ data: { action: 'confirm-upload', value: { objectPath, alt: alt ?? '' } } });
      if (!c.url) throw new Error(c.message || 'Upload could not be confirmed.');
      onChange(c.url);
    } catch (e) { setErr(errMsg(e)); }
    finally { setBusy(false); }
  }
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <div className="flex gap-3 items-start">
        {value ? <img src={value} alt={alt || ''} className="h-20 w-28 object-cover rounded border" /> : <div className="h-20 w-28 rounded border border-dashed grid place-items-center hint">None</div>}
        <div className="flex-1 space-y-2">
          <input className="input" id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Image URL or upload" aria-invalid={!!err} aria-describedby={err ? `${id}-e` : undefined} data-testid={`input-${id}`} />
          <label className="btn btn-outline btn-sm cursor-pointer">
            <Upload size={14} />{busy ? 'Uploading...' : 'Upload file'}
            <input type="file" accept="image/*" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} />
          </label>
        </div>
      </div>
      {onAlt && (
        <>
          <label className="label mt-1" htmlFor={`${id}-alt`}>Alt text</label>
          <input className="input" id={`${id}-alt`} value={alt ?? ''} onChange={(e) => onAlt(e.target.value)} placeholder="Describe the image for screen readers" />
        </>
      )}
      {err && <p id={`${id}-e`} className="err" role="alert">{err}</p>}
    </div>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, body, confirmLabel, onConfirm, typed }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; body: string; confirmLabel: string; onConfirm: () => Promise<void>; typed?: string }) {
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setVal(''); setErr(''); } }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        {typed && (
          <div className="field">
            <label className="label" htmlFor="confirm-typed">Type {typed} to confirm</label>
            <input id="confirm-typed" className="input" value={val} onChange={(e) => setVal(e.target.value)} data-testid="input-confirm" />
          </div>
        )}
        {err && <p className="err" role="alert">{err}</p>}
        <div className="flex gap-2 justify-end">
          <button className="btn btn-ghost" onClick={() => onOpenChange(false)}>Cancel</button>
          <button className="btn btn-danger" disabled={busy || (!!typed && val !== typed)} data-testid="button-confirm"
            onClick={async () => { setBusy(true); setErr(''); try { await onConfirm(); onOpenChange(false); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); } }}>
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Every moderation decision requires a human-written reason that is persisted with the action. */
export function ReasonDialog({ open, onOpenChange, title, confirmLabel, context, onSubmit, danger = true, extra }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; confirmLabel: string; context?: React.ReactNode; onSubmit: (reason: string) => Promise<void>; danger?: boolean; extra?: React.ReactNode }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setReason(''); setErr(''); } }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">{title}</DialogTitle>
          <DialogDescription>Your reason is stored with the decision and shown to the affected member and any appeal reviewer.</DialogDescription>
        </DialogHeader>
        {context && <div className="panel p-3 bg-muted/40 text-sm max-h-60 overflow-auto">{context}</div>}
        {extra}
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          if (reason.trim().length < 5) { setErr('Write a specific reason (at least 5 characters).'); return; }
          setBusy(true); setErr('');
          try { await onSubmit(reason.trim()); onOpenChange(false); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
        }}>
          <div className="field">
            <label className="label" htmlFor="mod-reason">Reason</label>
            <textarea id="mod-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!err} aria-describedby={err ? 'mod-reason-e' : undefined} data-testid="input-mod-reason" />
            {err && <p id="mod-reason-e" className="err" role="alert">{err}</p>}
          </div>
          <div className="flex gap-2 justify-end">
            <button type="button" className="btn btn-ghost" onClick={() => onOpenChange(false)}>Cancel</button>
            <button className={`btn ${danger ? 'btn-danger' : 'btn-ink'}`} disabled={busy} data-testid="button-mod-submit">{busy ? 'Saving...' : confirmLabel}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
