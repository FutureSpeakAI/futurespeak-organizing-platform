import { useState } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowRight, ExternalLink, MessageSquare, CircleDot, CheckCircle2, Flag } from 'lucide-react';
import {
  useGetIssueHub,
  getGetIssueHubQueryKey,
  useGetRecord,
  getGetRecordQueryKey,
  useListRecords,
  getListRecordsQueryKey,
  type ContentRecord,
  type ListRecordsParams,
} from '@workspace/api-client-react';
import { Page, PageHead, Skeleton, ErrorState, Empty, Pager, Body, Notice } from '@/components/shell';
import { Discussion, RecordActions, ReportDialog } from '@/components/parts';
import { str, arr, fmtDate, ago, errStatus, recordHref, useModules, useMe } from '@/lib/fs';
import { eventSchedule } from '@/lib/tz';

const KIND_LABEL: Record<string, string> = { article: 'Story', topic: 'Discussion', initiative: 'Initiative', event: 'Event', task: 'Task', issue: 'Issue' };

function hostOf(u: string) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } }

function IssueStatus({ s }: { s: string }) {
  const v = (s || 'open').toLowerCase();
  const tone = /resolv|closed|outcome|done/.test(v) ? 'chip-accent' : /stall|block|paused/.test(v) ? 'chip-warn' : '';
  return <span className={`chip ${tone}`} data-testid="status-issue">{v.replace(/[_-]/g, ' ')}</span>;
}

/** Back-link from any article/topic/initiative/event/task to its issue hub. Renders nothing without data.issueId. */
export function RelatedIssue({ record, className = '' }: { record: Pick<ContentRecord, 'data'>; className?: string }) {
  const id = str(record.data, 'issueId');
  const mods = useModules();
  const q = useGetRecord('issue', id, { query: { queryKey: getGetRecordQueryKey('issue', id), enabled: !!id && mods.issues, retry: false, staleTime: 60_000 } });
  if (!id || !mods.issues) return null;
  if(q.isLoading)return <div className={`issue-tab min-h-[136px] sm:min-h-[96px] ${className}`} aria-busy="true" role="status"><span className="kicker">Related issue</span><span className="skel h-6 w-2/3" aria-hidden="true"/><span className="sr-only">Loading related issue</span></div>;
  if(!q.data)return q.error&&errStatus(q.error)!==404?<div className={`issue-tab min-h-[136px] sm:min-h-[96px] ${className}`}><span>Related issue could not load.</span><button className="underline" onClick={()=>q.refetch()}>Retry</button></div>:null;
  const i = q.data;
  return (
    <Link href={`/issues/${i.id}`} className={`issue-tab min-h-[136px] sm:min-h-[96px] group ${className}`} data-testid={`link-related-issue-${i.id}`}>
      <span className="kicker shrink-0">Part of an issue</span>
      <span className="font-display text-lg leading-snug min-w-0 line-clamp-2 link-u" title={i.title}>{i.title}</span>
      <span className="ml-auto flex gap-2 items-center shrink-0"><IssueStatus s={i.status === 'published' ? str(i.data, 'status') : i.status} /><ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" /></span>
    </Link>
  );
}

export function IssuesList() {
  const [page, setPage] = useState(1);
  const params: ListRecordsParams = { kind: 'issue', page };
  const q = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), refetchInterval: 60_000 } });
  const mods = useModules();
  const items = q.data?.items ?? [];
  if (!mods.issues) return <Page narrow><Empty title="Issues are not enabled here" body="This installation has switched off issue tracking."><Link href="/news" className="btn btn-outline">Read the news</Link></Empty></Page>;
  return (
    <Page>
      <PageHead kicker="Follow through" title="Issues" lede="One page per local question: what is known, what is still open, where it is being argued, and what has actually changed." />
      {q.isLoading ? <Skeleton lines={6} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} title="Issues could not load" /> : items.length === 0 ? (
        <Empty title="No issues tracked yet" body="Editors open an issue when a story needs follow-through: sources, open questions and documented outcomes." />
      ) : (
        <ol className="issue-list">
          {items.map((i, n) => {
            const open = arr(i.data, 'openQuestions');
            return (
              <li key={i.id} className="rise" style={{ animationDelay: `${n * 40}ms` }}>
                <Link href={`/issues/${i.id}`} className="group grid sm:grid-cols-[3.5rem_1fr_auto] gap-x-5 gap-y-2 py-6 items-baseline" data-testid={`card-issue-${i.id}`}>
                  <span className="font-display text-3xl text-primary/60 hidden sm:block">{String(n + 1 + (page - 1) * 20).padStart(2, '0')}</span>
                  <span className="min-w-0">
                    <span className="flex flex-wrap gap-2 items-center mb-1.5"><IssueStatus s={str(i.data, 'status') || i.status} />{i.category && <span className="kicker">{i.category}</span>}{i.demonstration && <span className="chip">Demonstration</span>}</span>
                    <span className="block font-display text-2xl md:text-3xl font-semibold leading-tight link-u">{i.title}</span>
                    {str(i.data, 'excerpt') && <span className="block font-serif text-lg text-muted-foreground mt-2 line-clamp-2">{str(i.data, 'excerpt')}</span>}
                  </span>
                  <span className="meta sm:text-right whitespace-nowrap">{open.length > 0 && <>{open.length} open {open.length === 1 ? 'question' : 'questions'}<br /></>}updated {ago(i.updatedAt)}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {q.data && <Pager page={page} pages={q.data.pages} onPage={setPage} />}
    </Page>
  );
}

function RelatedRow({ r }: { r: ContentRecord }) {
  const when = r.kind === 'event' && str(r.data, 'startsAt') ? eventSchedule(r.data).label : fmtDate(r.createdAt);
  return (
    <li>
      <Link href={recordHref(r)} className="group grid grid-cols-[6.5rem_1fr] gap-4 py-4 items-baseline" data-testid={`link-issue-related-${r.id}`}>
        <span className="kicker">{KIND_LABEL[r.kind] ?? r.kind}</span>
        <span className="min-w-0"><span className="font-display text-lg leading-snug link-u">{r.title}</span><span className="block meta mt-1">{when}{r.demonstration ? ' · demonstration' : ''}{r.status === 'cancelled' ? ' · cancelled' : ''}</span></span>
      </Link>
    </li>
  );
}

function Update({ u }: { u: ContentRecord }) {
  const { data: me } = useMe();
  const [rep, setRep] = useState(false);
  const type = str(u.data, 'updateType') === 'outcome' ? 'outcome' : 'update';
  const evidence = arr(u.data, 'evidenceLinks');
  const remaining = arr(u.data, 'remainingWork');
  const ev = str(u.data, 'eventId');
  const at = str(u.data, 'occurredAt') || u.createdAt;
  return (
    <li id={`update-${u.id}`} className="timeline-item scroll-mt-24" data-testid={`update-${u.id}`}>
      <span className={`timeline-dot ${type === 'outcome' ? 'is-outcome' : ''}`} aria-hidden="true">{type === 'outcome' ? <CheckCircle2 size={14} /> : <CircleDot size={12} />}</span>
      <div className="flex flex-wrap gap-2 items-center"><span className={`chip ${type === 'outcome' ? 'chip-accent' : ''}`}>{type === 'outcome' ? 'Outcome' : 'Update'}</span><time className="meta" dateTime={at}>{fmtDate(at, 'MMMM d, yyyy')}</time>{u.demonstration && <span className="chip">Demonstration</span>}</div>
      <h3 className="font-display text-xl font-semibold mt-2 leading-snug">{u.title}</h3>
      {u.body && <div className="mt-2 font-serif text-[1.08rem] leading-relaxed whitespace-pre-wrap text-foreground/90">{u.body}</div>}
      {evidence.length > 0 ? (
        <div className="mt-3"><p className="kicker mb-1">Evidence</p><ul className="space-y-1 text-sm">{evidence.map((l) => <li key={l}><a href={l} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 inline-flex gap-1 items-center break-all">{hostOf(l)}<ExternalLink size={11} /></a></li>)}</ul></div>
      ) : type === 'outcome' ? <p className="hint mt-2">No evidence link is attached to this outcome yet.</p> : null}
      {remaining.length > 0 && <div className="mt-3"><p className="kicker mb-1">Still to do</p><ul className="list-disc pl-5 text-sm space-y-0.5">{remaining.map((w) => <li key={w}>{w}</li>)}</ul></div>}
      <div className="flex flex-wrap gap-3 items-center mt-2">
        {ev && <Link href={`/events/${ev}`} className="text-sm underline">Related event</Link>}
        {me?.authenticated && <button type="button" className="btn btn-ghost btn-sm -ml-2" onClick={() => setRep(true)} data-testid={`button-report-update-${u.id}`}><Flag size={13} />Report</button>}
      </div>
      <ReportDialog targetId={u.id} open={rep} onOpenChange={setRep} />
    </li>
  );
}

export function IssuePage() {
  const { id = '' } = useParams();
  const mods = useModules();
  const q = useGetIssueHub(id, { query: { queryKey: getGetIssueHubQueryKey(id), enabled: !!id } });
  if (!mods.issues) return <Page narrow><Empty title="Issues are not enabled here" body="This installation has switched off issue tracking."><Link href="/" className="btn btn-outline">Front page</Link></Empty></Page>;
  if (q.isLoading) return <Page narrow><div className="min-h-screen" aria-label="Loading issue" role="status"><Skeleton lines={10} /></div></Page>;
  if (q.error || !q.data) {
    if (errStatus(q.error) === 404) return <Page narrow><Empty title="Issue not found" body="It may have been unpublished or never existed."><Link href="/issues" className="btn btn-outline">All issues</Link></Empty></Page>;
    return <Page narrow><ErrorState error={q.error} onRetry={() => q.refetch()} title="This issue could not load" /></Page>;
  }
  const { issue: i, discussion, related, updates } = q.data;
  const sources = arr(i.data, 'sourceLinks');
  const questions = arr(i.data, 'openQuestions');
  const explained = str(i.data, 'explainedAt');
  const discussionId = discussion?.id || str(i.data, 'discussionId');
  const selfThread = discussionId === i.id;
  const visibleRelated = related.filter((r) => (r.kind === 'topic' ? mods.community : r.kind === 'initiative' || r.kind === 'event' || r.kind === 'task' ? mods.organizing : true));
  const sortedUpdates = [...updates].sort((a, b) => (str(b.data, 'occurredAt') || b.createdAt).localeCompare(str(a.data, 'occurredAt') || a.createdAt));
  const outcomes = sortedUpdates.filter((u) => str(u.data, 'updateType') === 'outcome').length;
  return (
    <article>
      <header className="mx-auto max-w-[1100px] px-4 md:px-8 pt-10 md:pt-16 rise">
        <div className="flex flex-wrap gap-2 items-center mb-4"><Link href="/issues" className="kicker hover:underline">Issues</Link><IssueStatus s={str(i.data, 'status') || i.status} />{i.demonstration && <span className="chip chip-warn" data-testid="chip-demonstration">Demonstration content</span>}</div>
        <h1 className="font-display text-4xl md:text-6xl leading-[1.03] font-semibold max-w-4xl" data-testid="text-issue-title">{i.title}</h1>
        {str(i.data, 'excerpt') && <p className="mt-5 font-serif text-xl md:text-2xl text-foreground/75 leading-snug max-w-3xl">{str(i.data, 'excerpt')}</p>}
        <div className="mt-6 rule pt-4 flex flex-wrap justify-between gap-4 items-center">
          <p className="meta">{explained ? `Explained ${fmtDate(explained, 'MMMM d, yyyy')}` : `Opened ${fmtDate(i.createdAt, 'MMMM d, yyyy')}`} · updated {ago(i.updatedAt)}{sortedUpdates.length > 0 && ` · ${sortedUpdates.length} ${sortedUpdates.length === 1 ? 'update' : 'updates'}, ${outcomes} documented ${outcomes === 1 ? 'outcome' : 'outcomes'}`}</p>
          <RecordActions record={i} />
        </div>
        {i.demonstration && <div className="mt-4"><Notice tone="warn">This issue is sample content that shows how an issue page works. Its events, outcomes and updates are not real.</Notice></div>}
      </header>

      <div className="mx-auto max-w-[1100px] px-4 md:px-8 mt-10 grid lg:grid-cols-[minmax(0,1fr)_320px] gap-12">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="explain-h">
            <h2 id="explain-h" className="kicker mb-4">What is going on</h2>
            <Body text={i.body} />
          </section>
          {questions.length > 0 && (
            <section aria-labelledby="oq-h" className="panel p-6">
              <h2 id="oq-h" className="font-display text-2xl mb-4">Open questions</h2>
              <ol className="space-y-3">{questions.map((qq, n) => <li key={qq} className="grid grid-cols-[2rem_1fr] gap-2 font-serif text-lg leading-snug"><span className="font-mono text-sm text-primary pt-1">Q{n + 1}</span><span>{qq}</span></li>)}</ol>
            </section>
          )}
          {sortedUpdates.length > 0 && (
            <section aria-labelledby="upd-h">
              <h2 id="upd-h" className="font-display text-3xl rule pt-4 mb-6">Updates and outcomes</h2>
              <ol className="timeline">{sortedUpdates.map((u) => <Update key={u.id} u={u} />)}</ol>
            </section>
          )}
          {selfThread ? <Discussion root={i} /> : discussion && (discussion.kind === 'article' || mods.community) && (
            <section id="issue-discussion" className="band rounded-md p-6 md:p-8" aria-labelledby="idisc-h">
              <p className="kicker mb-2">Where this is being discussed</p>
              <h2 id="idisc-h" className="font-display text-2xl md:text-3xl leading-tight">{discussion.title}</h2>
              <p className="meta mt-2">{discussion.kind === 'article' ? 'Discussion under the story' : 'Community topic'} · {discussion.replyCount ?? 0} responses</p>
              <Link href={`${discussion.kind === 'article' ? `/news/${discussion.id}` : `/community/${discussion.id}`}#discussion`} className="btn btn-primary mt-5" data-testid="link-issue-discussion"><MessageSquare size={15} />Join the discussion</Link>
              <p className="hint mt-3">There is one thread per issue so arguments and evidence stay together.</p>
            </section>
          )}
        </div>
        <aside className="space-y-8 lg:sticky lg:top-24 self-start">
          {visibleRelated.length > 0 && (
            <section aria-labelledby="rel-h">
              <h2 id="rel-h" className="kicker rule pt-3 mb-1">Connected</h2>
              <ul className="divide-y divide-border">{visibleRelated.map((r) => <RelatedRow key={r.id} r={r} />)}</ul>
            </section>
          )}
          {sources.length > 0 && (
            <section aria-labelledby="isrc-h" className="panel p-5">
              <h2 id="isrc-h" className="kicker mb-3">Sources</h2>
              <ol className="space-y-2 list-decimal pl-5 text-sm">{sources.map((s) => <li key={s}><a href={s} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 break-all inline-flex gap-1 items-center">{hostOf(s)}<ExternalLink size={11} /></a></li>)}</ol>
            </section>
          )}
          <p className="hint">Follow this issue to get updates and outcomes in your inbox.</p>
        </aside>
      </div>
    </article>
  );
}

/** Compact issue discovery strip for the front page; renders nothing if no issues exist. */
export function IssueStrip() {
  const mods = useModules();
  const params: ListRecordsParams = { kind: 'issue' };
  const q = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), enabled: mods.issues, staleTime: 60_000 } });
  const items = (q.data?.items ?? []).slice(0, 3);
  if (!mods.issues || items.length === 0) return null;
  return (
    <section className="mt-14" aria-labelledby="issues-h">
      <div className="rule pt-3 flex justify-between items-baseline mb-4">
        <h2 id="issues-h" className="kicker !text-foreground">Issues we are following</h2>
        <Link href="/issues" className="text-sm font-medium hover:text-primary inline-flex gap-1 items-center" data-testid="link-all-issues">All issues <ArrowRight size={14} /></Link>
      </div>
      <ul className="grid md:grid-cols-3 gap-px bg-border border border-border rounded-md overflow-hidden">
        {items.map((i) => (
          <li key={i.id} className="bg-card">
            <Link href={`/issues/${i.id}`} className="group block p-5 h-full" data-testid={`link-home-issue-${i.id}`}>
              <span className="flex gap-2 items-center mb-2"><IssueStatus s={str(i.data, 'status') || i.status} />{i.demonstration && <span className="chip">Demo</span>}</span>
              <span className="block font-display text-xl leading-snug font-semibold link-u">{i.title}</span>
              <span className="block meta mt-2">{arr(i.data, 'openQuestions').length} open questions · updated {ago(i.updatedAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
