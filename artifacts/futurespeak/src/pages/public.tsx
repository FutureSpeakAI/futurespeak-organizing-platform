import { useState, useEffect, type FormEvent , useMemo } from 'react';
import { Link, useLocation, useParams, useSearch } from 'wouter';
import { eventSchedule } from '@/lib/tz';
import { Receipt, money } from '@/components/finance';
import { ArrowRight, CalendarDays, MapPin, Globe, Accessibility, Users, MessageSquare, Search as SearchIcon, ExternalLink, Download, Check } from 'lucide-react';
import {
  useListRecords,
  useGetRecord,
  useCreateRecord,
  getListRecordsQueryKey,
  getGetRecordQueryKey,
  type ContentRecord,
  type ListRecordsParams,
} from '@workspace/api-client-react';
import { Page, PageHead, Skeleton, ErrorState, Empty, Notice, Pager, SignInPrompt, Body } from '@/components/shell';
import { Discussion, RecordActions, AdSlot, OwnEdit } from '@/components/parts';
import { useWorkspace } from '@/components/parts';
import { RelatedIssue, IssueStrip } from '@/components/issues';
import { useModules, contentType, useRestricted, useAct, useMe, useSite, errMsg, errStatus, str, arr, num, fmtDate, ago, readMins, recordHref, interacted, qp, downloadFile, FALLBACK_NAME } from '@/lib/fs';
import { useToast } from '@/hooks/use-toast';

function useList(params: ListRecordsParams, poll?: number) {
  return useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), refetchInterval: poll } });
}
function useRec(kind: string, id: string) {
  return useGetRecord(kind, id, { query: { queryKey: getGetRecordQueryKey(kind, id), enabled: !!id } });
}

function NotFoundRecord({ what }: { what: string }) {
  return <Page narrow><Empty title={`${what} not found`} body="It may have been unpublished, moved, or never existed."><Link href="/" className="btn btn-outline">Back to the front page</Link></Empty></Page>;
}
function RecordError({ error, what, retry }: { error: unknown; what: string; retry: () => void }) {
  if (errStatus(error) === 404) return <NotFoundRecord what={what} />;
  return <Page narrow><ErrorState error={error} onRetry={retry} /></Page>;
}

function ModuleOff({ title }: { title: string }) {
  return <Page narrow><Empty title={title} body="This installation has switched this section off. Anything you already signed up for is still listed in your account."><div className="flex flex-wrap gap-2 justify-center"><Link href="/" className="btn btn-outline">Front page</Link><Link href="/account" className="btn btn-ghost">Your account</Link></div></Empty></Page>;
}

/* ------------------------------- HOME ------------------------------- */
function StoryMeta({ a }: { a: ContentRecord }) {
  return (
    <p className="meta flex flex-wrap gap-x-3 gap-y-1">
      <span>{str(a.data, 'byline') || a.authorName}</span>
      <span>{fmtDate(a.createdAt)}</span>
      <span>{readMins(a.body)} min read</span>
      {!!a.replyCount && <span>{a.replyCount} responses</span>}
    </p>
  );
}
function ContentType({ a }: { a: ContentRecord }) {
  const t = contentType(a.data);
  return <span className={`chip ${t.tone}`} data-testid={`chip-type-${a.id}`}>{t.label}</span>;
}

export function Home() {
  const { data: site } = useSite();
  const mods = useModules();
  const arts = useList({ kind: 'article' }, 60_000);
  const topics = useListRecords({ kind: 'topic', view: 'active' }, { query: { queryKey: getListRecordsQueryKey({ kind: 'topic', view: 'active' }), refetchInterval: 30_000, enabled: mods.community } });
  const events = useList({ kind: 'event' });
  const inits = useList({ kind: 'initiative' });
  const items = arts.data?.items ?? [];
  const lead = items[0];
  const second = items.slice(1, 3);
  const rest = items.slice(3, 9);
  const upcoming = (events.data?.items ?? []).filter((e) => e.status !== 'cancelled' && new Date(str(e.data, 'startsAt')) >= new Date(Date.now() - 864e5)).slice(0, 3);

  return (
    <>
      <section className="border-b border-border">
        <div className="mx-auto max-w-[1320px] px-4 md:px-8 pt-8 pb-4 flex flex-wrap items-end justify-between gap-3">
          <p className="font-display italic text-xl md:text-2xl text-muted-foreground max-w-xl">{site?.tagline || 'Read closely. Argue in good faith. Show up.'}</p>
          <p className="meta">{fmtDate(new Date().toISOString(), 'EEEE, MMMM d, yyyy')}</p>
        </div>
      </section>
      <Page className="!pt-8">
        {!lead && <h1 className="sr-only">{site?.name || FALLBACK_NAME} front page</h1>}
        {arts.isLoading ? <div className="grid md:grid-cols-[2fr_1fr] gap-10"><div className="skel aspect-[16/9]" /><Skeleton lines={6} /></div> :
          arts.error ? <ErrorState error={arts.error} onRetry={() => arts.refetch()} title="The front page could not load" /> :
          !lead ? (
            <Empty title="Nothing published yet" body={`${site?.name || FALLBACK_NAME} has no published stories. Editors can draft the first one from the desk.`}>
              <Link href="/community" className="btn btn-outline">Visit the community</Link>
            </Empty>
          ) : (
            <div className="grid lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)] gap-10 lg:gap-14">
              <article className="rise" data-testid={`lead-${lead.id}`}>
                <Link href={`/news/${lead.id}`} className="group block">
                  {str(lead.data, 'image') ? (
                    <img src={str(lead.data, 'image')} alt={str(lead.data, 'imageAlt')} className="w-full aspect-[16/9] object-cover rounded-sm mb-6" />
                  ) : (
                    <div className="w-full aspect-[16/7] rounded-sm mb-6 band relative overflow-hidden" aria-hidden="true">
                      <svg viewBox="0 0 400 175" className="absolute inset-0 w-full h-full" preserveAspectRatio="xMidYMid slice">
                        {Array.from({ length: 9 }).map((_, i) => <path key={i} d={`M${-20 + i * 30} 190c0-${70 + i * 8} ${50 + i * 6}-${120 + i * 5} ${130 + i * 10}-${120 + i * 5}`} stroke={i % 3 ? 'hsl(var(--primary))' : 'hsl(var(--accent))'} strokeWidth="1.4" fill="none" opacity={0.25 + i * 0.07} />)}
                      </svg>
                      <span className="absolute left-5 bottom-4 kicker">{lead.category || 'Lead story'}</span>
                    </div>
                  )}
                  <div className="flex gap-2 items-center mb-3"><span className="kicker">{lead.category || 'Lead'}</span><ContentType a={lead} /></div>
                  <h1 className="lead-head font-display font-semibold"><span className="link-u">{lead.title}</span></h1>
                  <p className="mt-4 font-serif text-xl md:text-2xl text-foreground/80 leading-snug max-w-2xl">{str(lead.data, 'excerpt') || lead.body.slice(0, 220)}</p>
                </Link>
                <div className="mt-5"><StoryMeta a={lead} /></div>
              </article>
              <div className="flex flex-col gap-8 lg:border-l lg:pl-10 border-border">
                {second.map((a, i) => (
                  <article key={a.id} className="rise" style={{ animationDelay: `${120 + i * 80}ms` }}>
                    <Link href={`/news/${a.id}`} className="group block">
                      {str(a.data, 'image') && i === 0 && <img src={str(a.data, 'image')} alt={str(a.data, 'imageAlt')} className="w-full aspect-[3/2] object-cover rounded-sm mb-4" />}
                      <p className="kicker mb-2">{a.category || 'Report'}</p>
                      <h2 className="font-display text-2xl leading-tight font-semibold"><span className="link-u">{a.title}</span></h2>
                      <p className="font-serif text-lg text-muted-foreground mt-2 line-clamp-3">{str(a.data, 'excerpt') || a.body.slice(0, 160)}</p>
                    </Link>
                    <div className="mt-3"><StoryMeta a={a} /></div>
                    {i === 0 && <div className="rule-thin mt-8" />}
                  </article>
                ))}
                <AdSlot placement="home" />
              </div>
            </div>
          )}

        <IssueStrip />
        {rest.length > 0 && (
          <section className="mt-16" aria-labelledby="more-h">
            <div className="rule pt-3 flex justify-between items-baseline mb-6">
              <h2 id="more-h" className="kicker !text-foreground">More coverage</h2>
              <Link href="/news" className="text-sm font-medium hover:text-primary inline-flex gap-1 items-center">All news <ArrowRight size={14} /></Link>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-10">
              {rest.map((a) => (
                <article key={a.id} className="py-5 border-b border-border">
                  <Link href={`/news/${a.id}`} className="group flex gap-4">
                    <div className="flex-1">
                      <p className="kicker mb-1.5">{a.category || 'News'}</p>
                      <h3 className="font-display text-xl leading-snug font-semibold"><span className="link-u">{a.title}</span></h3>
                      <p className="meta mt-2">{fmtDate(a.createdAt)} · {readMins(a.body)} min</p>
                    </div>
                    {str(a.data, 'image') && <img src={str(a.data, 'image')} alt="" className="h-20 w-20 object-cover rounded-sm" />}
                  </Link>
                </article>
              ))}
            </div>
          </section>
        )}

        {(mods.community || mods.organizing) && <section className={`mt-16 grid gap-12 ${mods.community && mods.organizing ? 'lg:grid-cols-[1.3fr_1fr]' : ''}`} aria-label="Community and organizing">
          {mods.community && <div>
            <div className="rule pt-3 flex justify-between items-baseline mb-4">
              <h2 className="kicker !text-foreground">Being argued about now</h2>
              <Link href="/community" className="text-sm font-medium hover:text-primary inline-flex gap-1 items-center">Community <ArrowRight size={14} /></Link>
            </div>
            {topics.isLoading ? <Skeleton lines={4} /> : topics.error ? <ErrorState error={topics.error} onRetry={() => topics.refetch()} /> :
              (topics.data?.items.length ?? 0) === 0 ? <p className="font-serif italic text-muted-foreground">No active discussions yet. <Link href="/community" className="underline">Start one.</Link></p> : (
                <ol className="divide-y divide-border">
                  {topics.data!.items.slice(0, 6).map((t, i) => (
                    <li key={t.id}>
                      <Link href={`/community/${t.id}`} className="group grid grid-cols-[2.5rem_1fr_auto] gap-3 py-4 items-baseline">
                        <span className="font-display text-2xl text-primary/70">{String(i + 1).padStart(2, '0')}</span>
                        <span><span className="font-display text-lg font-semibold link-u">{t.title}</span><span className="block meta mt-1">{t.category || 'General'} · {ago(t.updatedAt)}</span></span>
                        <span className="meta inline-flex gap-1 items-center"><MessageSquare size={12} />{t.replyCount ?? 0}</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
          </div>}
          {mods.organizing && <div className="band rounded-md p-6 md:p-8 self-start">
            <p className="kicker mb-2">Organize</p>
            <h2 className="font-display text-3xl mb-5">Turn reading into turnout.</h2>
            {events.isLoading ? <div className="skel h-24 opacity-30" /> : upcoming.length === 0 ? <p className="text-paper/70 font-serif">No upcoming events on the calendar.</p> : (
              <ul className="space-y-4">
                {upcoming.map((e) => (
                  <li key={e.id}>
                    <Link href={`/events/${e.id}`} className="group flex gap-4">
                      <span className="shrink-0 w-14 text-center border border-paper/25 rounded py-1.5">
                        <span className="block meta !text-accent">{eventSchedule(e.data).month}</span>
                        <span className="block font-display text-2xl">{eventSchedule(e.data).day}</span>
                      </span>
                      <span><span className="font-display text-lg link-u">{e.title}</span><span className="block meta mt-1">{eventSchedule(e.data).label}</span><span className="block meta mt-1">{str(e.data, 'venue') || (str(e.data, 'onlineUrl') ? 'Online' : '')}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-6 pt-5 border-t border-paper/15">
              <p className="meta mb-2">Active initiatives</p>
              {(inits.data?.items ?? []).slice(0, 3).map((i) => <Link key={i.id} href={`/initiatives/${i.id}`} className="block py-1.5 hover:text-accent">{i.title}</Link>)}
              {inits.data && inits.data.items.length === 0 && <p className="text-paper/60 text-sm">None published yet.</p>}
              <Link href="/events" className="btn btn-primary btn-sm mt-4">Full calendar</Link>
            </div>
          </div>}
        </section>}
        {mods.distribution && <Newsletter />}
      </Page>
    </>
  );
}

function Newsletter() {
  const { run, pending } = useAct();
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <section id="newsletter" className="mt-20 rule pt-10 grid md:grid-cols-2 gap-8 items-end scroll-mt-24" aria-labelledby="nl-h">
      <div>
        <p className="kicker mb-2">The briefing</p>
        <h2 id="nl-h" className="font-display text-3xl md:text-4xl">The week's reporting, the arguments worth having, and where to show up.</h2>
      </div>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (!/^\S+@\S+\.\S+$/.test(email)) { setMsg({ ok: false, text: 'Enter a valid email address.' }); return; }
        try { const r = await run('newsletter', undefined, { email, optIn: true }); setMsg({ ok: r.ok, text: r.message }); if (r.ok) setEmail(''); }
        catch (x) { setMsg({ ok: false, text: errMsg(x) }); }
      }}>
        <label htmlFor="nl-email" className="label">Email address</label>
        <div className="flex gap-2">
          <input id="nl-email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.org" data-testid="input-newsletter" />
          <button className="btn btn-ink" disabled={pending} data-testid="button-newsletter">{pending ? 'Sending...' : 'Subscribe'}</button>
        </div>
        <p className="hint">You opt in explicitly. Every message includes a one-click unsubscribe.</p>
        {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
      </form>
    </section>
  );
}

/* ------------------------------- NEWS ------------------------------- */
export function NewsList() {
  const [page, setPage] = useState(1);
  const [cat, setCat] = useState('');
  const { data: site } = useSite();
  const params: ListRecordsParams = { kind: 'article', page, ...(cat ? { category: cat } : {}) };
  const q = useList(params, 60_000);
  const items = (q.data?.items ?? []).filter((a) => !cat || a.category === cat);
  return (
    <Page>
      <PageHead kicker="Read" title="News & analysis" lede="Reported work, signed opinion, and member essays, labelled clearly so you always know which is which." />
      {site?.categories?.length ? (
        <div className="flex flex-wrap gap-2 mb-8" role="group" aria-label="Filter by category">
          <button className={`btn btn-sm ${!cat ? 'btn-ink' : 'btn-outline'}`} onClick={() => { setCat(''); setPage(1); }}>All</button>
          {site.categories.map((c) => <button key={c} className={`btn btn-sm ${cat === c ? 'btn-ink' : 'btn-outline'}`} aria-pressed={cat === c} onClick={() => { setCat(c); setPage(1); }}>{c}</button>)}
        </div>
      ) : null}
      {q.isLoading ? <Skeleton lines={8} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : items.length === 0 ? <Empty title="No stories here yet" body={cat ? `Nothing published in ${cat}.` : 'Published stories will appear here.'} /> : (
        <div className="grid lg:grid-cols-[1fr_300px] gap-12">
          <div className="divide-y divide-border">
            {items.map((a, i) => (
              <article key={a.id} className={`py-7 rise ${i === 0 ? 'pt-0' : ''}`} style={{ animationDelay: `${i * 40}ms` }} data-testid={`card-article-${a.id}`}>
                <Link href={`/news/${a.id}`} className="group grid md:grid-cols-[1fr_220px] gap-6">
                  <div>
                    <div className="flex gap-2 items-center mb-2"><span className="kicker">{a.category || 'News'}</span><ContentType a={a} />{a.demonstration && <span className="chip">Demo</span>}</div>
                    <h2 className={`font-display font-semibold leading-tight ${i === 0 ? 'text-3xl md:text-4xl' : 'text-2xl'}`}><span className="link-u">{a.title}</span></h2>
                    <p className="font-serif text-lg text-muted-foreground mt-2 line-clamp-3">{str(a.data, 'excerpt') || a.body.slice(0, 200)}</p>
                    <div className="mt-3"><StoryMeta a={a} /></div>
                  </div>
                  {str(a.data, 'image') && <img src={str(a.data, 'image')} alt={str(a.data, 'imageAlt')} className="w-full aspect-[4/3] object-cover rounded-sm order-first md:order-none" />}
                </Link>
              </article>
            ))}
          </div>
          <aside className="space-y-6"><AdSlot placement="sidebar" topic={cat} /></aside>
        </div>
      )}
      {q.data && <Pager page={page} pages={q.data.pages} onPage={setPage} />}
    </Page>
  );
}

export function Article() {
  const { id = '' } = useParams();
  const q = useRec('article', id);
  if (q.isLoading) return <Page narrow><div className="min-h-screen" aria-label="Loading story" role="status"><Skeleton lines={12} /></div></Page>;
  if (q.error || !q.data) return <RecordError error={q.error} what="Story" retry={() => q.refetch()} />;
  const a = q.data;
  const tags = arr(a.data, 'tags');
  const sources = arr(a.data, 'sourceLinks');
  const correction = str(a.data, 'correction');
  return (
    <article>
      <header className="mx-auto max-w-[900px] px-4 md:px-8 pt-12 md:pt-16 rise">
        <div className="flex flex-wrap gap-2 items-center mb-5"><Link href="/news" className="kicker hover:underline">{a.category || 'News'}</Link><ContentType a={a} />{a.demonstration && <span className="chip">Demonstration content</span>}</div>
        <h1 className="font-display text-4xl md:text-6xl leading-[1.03] font-semibold" data-testid="text-article-title">{a.title}</h1>
        {str(a.data, 'excerpt') && <p className="mt-5 font-serif text-xl md:text-2xl text-foreground/75 leading-snug">{str(a.data, 'excerpt')}</p>}
        <div className="mt-6 rule pt-4 flex flex-wrap justify-between gap-4 items-center">
          <div>
            <p className="font-medium font-serif text-lg">By {a.authorId ? <Link href={`/people/${a.authorId}`} className="hover:text-primary">{str(a.data, 'byline') || a.authorName}</Link> : str(a.data, 'byline') || a.authorName}</p>
            <p className="meta mt-1"><time dateTime={a.createdAt}>Published {fmtDate(a.createdAt, 'MMMM d, yyyy')}</time>{a.updatedAt !== a.createdAt && ` · Updated ${fmtDate(a.updatedAt, 'MMM d')}`} · {readMins(a.body)} min read</p>
          </div>
          <RecordActions record={a} />
        </div>
        <RelatedIssue record={a} className="mt-5" />
      </header>
      {str(a.data, 'image') && (
        <figure className="mx-auto max-w-[1100px] px-4 md:px-8 mt-8">
          <img src={str(a.data, 'image')} alt={str(a.data, 'imageAlt')} width={1100} height={619} className="w-full aspect-video max-h-[620px] object-contain bg-muted/30 rounded-sm" />
          {str(a.data, 'imageAlt') && <figcaption className="meta mt-2">{str(a.data, 'imageAlt')}</figcaption>}
        </figure>
      )}
      <div className="mx-auto max-w-[680px] px-4 md:px-0 mt-10">
        {correction && <div className="mb-8"><Notice tone="warn"><strong>Correction:</strong> {correction}</Notice></div>}
        <Body text={a.body} dropcap />
        {sources.length > 0 && (
          <section className="mt-10 panel p-5" aria-labelledby="src-h">
            <h2 id="src-h" className="kicker mb-3">Sources</h2>
            <ol className="space-y-2 list-decimal pl-5 text-sm">
              {sources.map((s) => <li key={s}><a href={s} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 break-all inline-flex gap-1 items-center">{s}<ExternalLink size={11} /></a></li>)}
            </ol>
          </section>
        )}
        {tags.length > 0 && <div className="mt-6 flex flex-wrap gap-2">{tags.map((t) => <Link key={t} href={`/search?q=${encodeURIComponent(t)}`} className="chip hover:border-primary">#{t}</Link>)}</div>}
        <div className="my-10"><AdSlot placement="article" topic={a.category} /></div>
        <Discussion root={a} />
      </div>
    </article>
  );
}

/* ------------------------------- COMMUNITY ------------------------------- */
const VIEWS = [['latest', 'Latest'], ['unanswered', 'Unanswered'], ['active', 'Active'], ['categories', 'Categories']] as const;

export function CommunityList() {
  const mods = useModules();
  if (!mods.community) return <ModuleOff title="The community is not open here" />;
  return <CommunityListInner />;
}
function CommunityListInner() {
  const [view, setView] = useState<string>('latest');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [cat, setCat] = useState('');
  const { data: me } = useMe();
  const { restricted } = useRestricted();
  const { data: site } = useSite();
  const params: ListRecordsParams = { kind: 'topic', view: view === 'categories' ? 'latest' : view, page,...(cat?{category:cat}:{}) };
  const q = useList(params, 20_000);
  const items = (q.data?.items ?? []).filter((t) => !cat || t.category === cat);
  return (
    <Page>
      <PageHead kicker="Discuss" title="Community" lede="Questions, evidence, disagreement. Moderated for good faith, not for agreement.">
        {me?.authenticated && !restricted && <button className="btn btn-ink" onClick={() => setCreating(!creating)} aria-expanded={creating} data-testid="button-new-topic">{creating ? 'Close' : 'Start a topic'}</button>}
      </PageHead>
      {creating && <NewTopic onDone={() => setCreating(false)} />}
      {!me?.authenticated && <div className="mb-8"><SignInPrompt text="Members can start topics and reply." /></div>}
      <p id="topic-filters-help" className="sr-only">Discussion filters are buttons. Use Tab to move and Enter or Space to choose.</p>
      <div role="group" aria-label="Discussion filters" aria-describedby="topic-filters-help" className="flex gap-1 border-b border-border mb-6 overflow-x-auto">
        {VIEWS.map(([v, l]) => (
          <button key={v} aria-pressed={view === v} onClick={() => { setView(v); setPage(1); setCat(''); }} data-testid={`tab-${v}`}
            className={`px-4 py-2.5 text-sm -mb-px border-b-2 transition-colors ${view === v ? 'border-primary text-primary font-semibold' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{l}</button>
        ))}
      </div>
      {view === 'categories' && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
          {(site?.categories ?? []).map((c) => (
            <button key={c} onClick={() => setCat(cat === c ? '' : c)} aria-pressed={cat === c} className={`panel p-4 text-left hover:border-primary transition-colors ${cat === c ? 'border-primary bg-primary/5' : ''}`}>
              <span className="font-display text-xl">{c}</span>
            </button>
          ))}
          {!site?.categories?.length && <p className="hint">No categories configured.</p>}
        </div>
      )}
      {q.isLoading ? <Skeleton lines={8} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : items.length === 0 ? (
        <Empty title={view === 'unanswered' ? 'Every question has a reply' : 'No topics yet'} body={view === 'unanswered' ? 'Nothing is waiting for an answer right now.' : 'Be the first to open a discussion.'} />
      ) : (
        <ul className="divide-y divide-border panel">
          {items.map((t) => (
            <li key={t.id}>
              <Link href={`${recordHref(t)}#discussion`} className="grid grid-cols-[1fr_auto] gap-4 p-4 md:p-5 hover:bg-muted/50 transition-colors group" data-testid={`row-topic-${t.id}`}>
                <div>
                  <div className="flex flex-wrap gap-2 items-center mb-1">
                    {t.kind === 'article' ? <span className="chip chip-accent">Editorial story</span> : <span className="chip">Member topic</span>}
                    {!!t.data?.pinned && <span className="chip chip-accent">Pinned</span>}
                    {t.status === 'locked' && <span className="chip chip-warn">Locked</span>}
                    <span className="kicker">{t.category || 'General'}</span>
                  </div>
                  <h2 className="font-display text-xl font-semibold group-hover:text-primary">{t.title}</h2>
                  <p className="meta mt-1">{t.authorName} · {ago(t.createdAt)}</p>
                </div>
                <div className="text-right">
                  <span className="font-display text-2xl block">{t.replyCount ?? 0}</span>
                  <span className="meta">replies</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {q.data && <Pager page={page} pages={q.data.pages} onPage={setPage} />}
    </Page>
  );
}

function NewTopic({ onDone }: { onDone: () => void }) {
  const { data: site } = useSite();
  const create = useCreateRecord();
  const [, nav] = useLocation();
  const [f, setF] = useState({ title: '', body: '', category: site?.categories?.[0] ?? '', website: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  async function submit(e: FormEvent) {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.title.trim().length < 8) er.title = 'Give the topic a specific title (8+ characters).';
    if (f.body.trim().length < 20) er.body = 'Add some context (20+ characters).';
    setErrs(er);
    if (Object.keys(er).length) return;
    try {
      const r = await create.mutateAsync({ kind: 'topic', data: { title: f.title.trim(), body: f.body.trim(), category: f.category || undefined, status: 'published', data: {}, website: f.website } });
      onDone();
      nav(`/community/${r.id}`);
    } catch (x) { setErrs({ form: errMsg(x) }); }
  }
  return (
    <form onSubmit={submit} className="panel p-5 md:p-7 mb-10 space-y-4 rise" aria-label="New topic">
      <h2 className="font-display text-2xl">Open a discussion</h2>
      <div className="field">
        <label className="label" htmlFor="t-title">Title</label>
        <input id="t-title" className="input" maxLength={240} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-invalid={!!errs.title} aria-describedby={errs.title ? 't-title-e' : undefined} data-testid="input-topic-title" />
        {errs.title && <p id="t-title-e" className="err" role="alert">{errs.title}</p>}
      </div>
      <div className="field">
        <label className="label" htmlFor="t-cat">Category</label>
        <select id="t-cat" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} data-testid="select-topic-category">
          <option value="">General</option>
          {(site?.categories ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="field">
        <label className="label" htmlFor="t-body">Context</label>
        <textarea id="t-body" className="input min-h-[10rem]" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} aria-invalid={!!errs.body} aria-describedby={errs.body ? 't-body-e' : undefined} data-testid="input-topic-body" />
        {errs.body && <p id="t-body-e" className="err" role="alert">{errs.body}</p>}
        <p className="hint">Link sources. Separate fact from opinion. Read the <Link href="/guidelines" className="underline">guidelines</Link>.</p>
      </div>
      <input type="text" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} />
      {errs.form && <Notice tone="bad">{errs.form}</Notice>}
      <div className="flex gap-2"><button className="btn btn-ink" disabled={create.isPending} data-testid="button-create-topic">{create.isPending ? 'Publishing...' : 'Publish topic'}</button><button type="button" className="btn btn-ghost" onClick={onDone}>Cancel</button></div>
    </form>
  );
}

export function Topic() {
  const { id = '' } = useParams();
  const q = useRec('topic', id);
  const notTopic = !!q.error && errStatus(q.error) === 404;
  const art = useGetRecord('article', id, { query: { queryKey: getGetRecordQueryKey('article', id), enabled: notTopic, retry: false } });
  const { data: me } = useMe();
  const { restricted } = useRestricted();
  const [editing, setEditing] = useState(false);
  if (q.isLoading || (notTopic && art.isLoading)) return <Page narrow><Skeleton lines={8} /></Page>;
  if (notTopic && art.data) {
    const a = art.data;
    return (
      <Page narrow>
        <span className="chip chip-accent">Editorial story</span>
        <h1 className="font-display text-4xl md:text-5xl font-semibold mt-3 leading-tight">{a.title}</h1>
        <p className="meta mt-3">Discussion of a published story · <Link href={`/news/${a.id}`} className="underline">Read the story</Link></p>
        <div className="mt-10"><Discussion root={a} /></div>
      </Page>
    );
  }
  if (q.error || !q.data) return <RecordError error={q.error} what="Topic" retry={() => q.refetch()} />;
  const t = q.data;
  const mine = !!me?.id && me.id === t.authorId;
  return (
    <Page narrow>
      <div className="flex gap-2 items-center"><span className="chip">Member topic</span><Link href="/community" className="meta hover:text-primary">Community / {t.category || 'General'}</Link></div>
      {editing ? <div className="mt-4 panel p-5"><OwnEdit record={t} withTitle onDone={() => setEditing(false)} /></div> : <>
        <h1 className="font-display text-4xl md:text-5xl font-semibold mt-3 leading-tight" data-testid="text-topic-title">{t.title}</h1>
        <p className="meta mt-3">Started by {t.authorId ? <Link href={`/people/${t.authorId}`} className="hover:text-primary">{t.authorName}</Link> : t.authorName} · {ago(t.createdAt)}{t.version > 1 && ' · edited'}{t.demonstration && ' · demonstration content'}</p>
        <div className="mt-6 panel p-6"><Body text={t.body} /></div>
      </>}
      <RelatedIssue record={t} className="mt-6" />
      <div className="mt-4 mb-12 flex flex-wrap gap-2 items-center"><RecordActions record={t} />{mine && !restricted && !editing && t.status !== 'locked' && <button className="btn btn-outline btn-sm" onClick={() => setEditing(true)} data-testid="button-edit-topic">Edit topic</button>}</div>
      <Discussion root={t} />
    </Page>
  );
}

/* ------------------------------- INITIATIVES ------------------------------- */
export function Initiatives() {
  const mods = useModules();
  if (!mods.organizing) return <ModuleOff title="Organizing is not enabled here" />;
  return <InitiativesInner />;
}
function InitiativesInner() {
  const [page, setPage] = useState(1);
  const q = useList({ kind: 'initiative', page }, 60_000);
  return (
    <Page>
      <PageHead kicker="Organize" title="Initiatives" lede="Sustained local efforts with a stated objective, named organizers, and concrete tasks anyone can pick up." />
      {q.isLoading ? <Skeleton lines={6} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.items.length ? <Empty title="No initiatives yet" body="Organizers publish initiatives here when there is a clear objective and work to share." /> : (
        <div className="grid md:grid-cols-2 gap-6">
          {q.data.items.map((i, n) => (
            <Link key={i.id} href={`/initiatives/${i.id}`} className={`panel p-6 group hover:border-primary transition-colors ${n === 0 ? 'md:col-span-2 md:p-10 band border-0' : ''}`} data-testid={`card-initiative-${i.id}`}>
              <p className="kicker mb-3">{str(i.data, 'status') || i.category || 'Initiative'}</p>
              <h2 className={`font-display font-semibold leading-tight ${n === 0 ? 'text-4xl md:text-5xl' : 'text-2xl'}`}><span className="link-u">{i.title}</span></h2>
              {str(i.data, 'objective') && <p className={`font-serif text-lg mt-3 ${n === 0 ? 'text-paper/80 max-w-2xl' : 'text-muted-foreground'}`}>{str(i.data, 'objective')}</p>}
              <p className="meta mt-4">{arr(i.data, 'organizers').length ? `Organized by ${arr(i.data, 'organizers').join(', ')}` : `Started ${fmtDate(i.createdAt)}`}</p>
            </Link>
          ))}
        </div>
      )}
      {q.data && <Pager page={page} pages={q.data.pages} onPage={setPage} />}
    </Page>
  );
}

function TaskRow({ t }: { t: ContentRecord }) {
  const { data: me } = useMe();
  const { run, pending } = useAct();
  const { toast } = useToast();
  const [consent, setConsent] = useState(false);
  const { data: ws } = useWorkspace(!!me?.authenticated);
  const mine = ws?.commitments?.find((c) => c.recordId === t.id && c.kind === 'task' && !['cancelled', 'released', 'declined'].includes(String(c.status)));
  const claimedByMe = !!mine;
  const myStatus = String(mine?.status ?? '');
  const { restricted } = useRestricted();
  const go = async (a: string, v?: Record<string, unknown>) => {
    try { const r = await run(a, t.id, v, 'task'); toast({ title: r.message }); } catch (e) { toast({ title: 'Could not update task', description: errMsg(e), variant: 'destructive' }); }
  };
  return (
    <li className="py-4 grid md:grid-cols-[1fr_auto] gap-3" data-testid={`row-task-${t.id}`}>
      <div>
        <div className="flex gap-2 items-center">{mine ? <span className="chip chip-accent">You: {myStatus}</span> : <span className={`chip ${t.status === 'published' ? 'chip-accent' : 'chip-bad'}`}>{t.status === 'published' ? 'open for volunteers' : t.status}</span>}{str(t.data, 'dueAt') && <span className="meta">Due {fmtDate(str(t.data, 'dueAt'))}</span>}</div>
        <p className="font-display text-lg mt-1">{t.title}</p>
        {t.body && <p className="text-sm text-muted-foreground">{t.body}</p>}
      </div>
      <div className="flex flex-col gap-2 md:items-end">
        {!me?.authenticated ? <Link href={`/account/login?returnTo=${encodeURIComponent(window.location.pathname)}`} className="btn btn-outline btn-sm">Sign in to help</Link> :
          myStatus === 'assigned' ? (
            <>
              <p className="text-xs max-w-[260px]">An organizer assigned this to you. Organizers always see your display name on tasks you take.</p>
              <label className="flex gap-2 items-start text-xs max-w-[260px]"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Also allow organizers to email me about this task (optional).</label>
              <div className="flex gap-2"><button className="btn btn-ink btn-sm" disabled={pending || restricted} onClick={() => go('claim-task', { consent })} data-testid={`button-accept-${t.id}`}>Accept</button><button className="btn btn-outline btn-sm" disabled={pending} onClick={() => go('release-task')} data-testid={`button-decline-${t.id}`}>Decline</button></div>
            </>
          ) :
          claimedByMe ? (myStatus === 'confirmed' ? <span className="chip chip-accent">Confirmed</span> : (
            <div className="flex gap-2 items-center flex-wrap md:justify-end">
              {myStatus === 'submitted' ? <span className="chip chip-warn">Awaiting confirmation</span> : <button className="btn btn-ink btn-sm" disabled={pending || restricted} onClick={() => go('complete-task')} data-testid={`button-complete-${t.id}`}><Check size={14} />Mark done</button>}
              <button className="btn btn-ghost btn-sm" disabled={pending} onClick={() => go('release-task')} data-testid={`button-release-${t.id}`}>Release</button>
            </div>
          )) :
          t.status === 'published' && !restricted ? (
            <>
              <p className="text-xs max-w-[260px]">Organizers always see your display name on tasks you claim.</p>
              <label className="flex gap-2 items-start text-xs max-w-[260px]"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />Also allow organizers to email me about this task (optional).</label>
              <button className="btn btn-ink btn-sm" disabled={pending} onClick={() => go('claim-task', { consent })} data-testid={`button-claim-${t.id}`}>Claim task</button>
            </>
          ) : null}
      </div>
    </li>
  );
}

export function Initiative() {
  const { id = '' } = useParams();
  const q = useRec('initiative', id);
  const tasks = useList({ kind: 'task' }, 30_000);
  const events = useList({ kind: 'event' });
  if (q.isLoading) return <Page className="min-h-[85vh]"><Skeleton lines={8} /></Page>;
  if (q.error || !q.data) return <RecordError error={q.error} what="Initiative" retry={() => q.refetch()} />;
  const i = q.data;
  const related = (events.data?.items ?? []).filter((e) => str(e.data, 'initiativeId') === id);
  const taskItems = (tasks.data?.items ?? []).filter((t) => str(t.data, 'initiativeId') === id);
  return (
    <>
      <header className="band">
        <div className="mx-auto max-w-[1100px] px-4 md:px-8 py-14 md:py-20 rise">
          <Link href="/initiatives" className="kicker">Initiative</Link>
          <h1 className="font-display text-4xl md:text-6xl font-semibold mt-3 leading-[1.03]">{i.title}</h1>
          {str(i.data, 'objective') && <p className="mt-5 font-serif text-xl md:text-2xl text-paper/80 max-w-3xl"><span className="kicker mr-2">Objective</span>{str(i.data, 'objective')}</p>}
          <p className="meta mt-6">{arr(i.data, 'organizers').length ? `Organizers: ${arr(i.data, 'organizers').join(', ')}` : ''}</p>
        </div>
      </header>
      <Page className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-12 [&>*]:min-w-0">
        <div>
          <Body text={i.body} />
          <div className="my-6"><RecordActions record={i} /></div>
          <RelatedIssue record={i} className="mb-6" />
          <section className="mt-10" aria-labelledby="tasks-h">
            <h2 id="tasks-h" className="font-display text-3xl rule pt-4 mb-2">Open work</h2>
            {tasks.isLoading ? <Skeleton /> : tasks.error ? <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} /> : taskItems.length === 0 ? <p className="font-serif italic text-muted-foreground py-4">No tasks posted yet.</p> : <ul className="divide-y divide-border">{taskItems.map((t) => <TaskRow key={t.id} t={t} />)}</ul>}
          </section>
        </div>
        <aside className="space-y-8">
          <div>
            <h2 className="kicker mb-3">Upcoming events</h2>
            {related.length ? related.map((e) => <Link key={e.id} href={`/events/${e.id}`} className="block py-2 border-b border-border hover:text-primary"><span className="font-display">{e.title}</span><span className="block meta">{eventSchedule(e.data).label}</span></Link>) : <p className="hint">None scheduled.</p>}
          </div>
          {arr(i.data, 'resources').length > 0 && <div><h2 className="kicker mb-3">Resources</h2><ul className="space-y-2 text-sm">{arr(i.data, 'resources').map((r) => <li key={r}>{/^https?:/.test(r) ? <a href={r} target="_blank" rel="noopener noreferrer" className="underline break-all">{r}</a> : r}</li>)}</ul></div>}
          {arr(i.data, 'relatedArticles').length > 0 && <div><h2 className="kicker mb-3">Background reading</h2>{arr(i.data, 'relatedArticles').map((a) => <Link key={a} href={`/news/${a}`} className="block text-sm underline py-1">Read story</Link>)}</div>}
        </aside>
      </Page>
    </>
  );
}

/* ------------------------------- EVENTS ------------------------------- */
export function Events() {
  const mods = useModules();
  if (!mods.organizing) return <ModuleOff title="Organizing is not enabled here" />;
  return <EventsInner />;
}
function EventsInner() {
  const [page, setPage] = useState(1);
  const [past, setPast] = useState(false);
  const q = useList({ kind: 'event', page }, 60_000);
  const now = Date.now();
  const items = (q.data?.items ?? []).filter((e) => { const t = new Date(str(e.data, 'startsAt')).getTime(); return past ? t < now : !(t < now - 864e5); })
    .sort((a, b) => (new Date(str(a.data, 'startsAt')).getTime() - new Date(str(b.data, 'startsAt')).getTime()) * (past ? -1 : 1));
  return (
    <Page>
      <PageHead kicker="Organize" title="Events" lede="Meetings, trainings, hearings, canvasses. Accessibility details listed on every event.">
        <div className="flex gap-1" role="group" aria-label="Time">
          <button className={`btn btn-sm ${!past ? 'btn-ink' : 'btn-outline'}`} aria-pressed={!past} onClick={() => setPast(false)}>Upcoming</button>
          <button className={`btn btn-sm ${past ? 'btn-ink' : 'btn-outline'}`} aria-pressed={past} onClick={() => setPast(true)}>Past</button>
        </div>
      </PageHead>
      {q.isLoading ? <Skeleton lines={6} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : items.length === 0 ? <Empty title={past ? 'No past events' : 'Nothing on the calendar'} body="Check back, or follow an initiative to hear when something is scheduled." /> : (
        <ul className="divide-y divide-border">
          {items.map((e) => (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="grid grid-cols-[4.5rem_1fr] md:grid-cols-[6rem_1fr_auto] gap-4 md:gap-8 py-6 group items-start" data-testid={`row-event-${e.id}`}>
                <div className="text-center border-2 border-foreground rounded-sm py-2">
                  <span className="block kicker">{eventSchedule(e.data).month}</span>
                  <span className="block font-display text-3xl md:text-4xl leading-none mt-1">{eventSchedule(e.data).day}</span>
                  <span className="block meta mt-1">{eventSchedule(e.data).weekday}</span>
                </div>
                <div>
                  {e.status === 'cancelled' && <span className="chip chip-bad mb-2">Cancelled</span>}
                  <h2 className={`font-display text-2xl font-semibold ${e.status === 'cancelled' ? 'line-through opacity-60' : ''}`}><span className="link-u">{e.title}</span></h2>
                  <p className="meta mt-2 flex flex-wrap gap-x-4 gap-y-1">
                    <span>{eventSchedule(e.data).label}</span>
                    {str(e.data, 'venue') && <span>{str(e.data, 'venue')}</span>}
                    {str(e.data, 'onlineUrl') && <span>Online</span>}
                  </p>
                </div>
                <div className="hidden md:block text-right meta">{num(e.data, 'going') !== undefined && `${num(e.data, 'going')} going`}</div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {q.data && <Pager page={page} pages={q.data.pages} onPage={setPage} />}
    </Page>
  );
}

export function EventPage() {
  const { id = '' } = useParams();
  const q = useRec('event', id);
  const { data: me } = useMe();
  const { data: ws } = useWorkspace(!!me?.authenticated);
  const { run, pending } = useAct();
  const { toast } = useToast();
  const [consent, setConsent] = useState(false);
  const { restricted } = useRestricted();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (q.isLoading) return <Page className="min-h-[85vh]"><Skeleton lines={8} /></Page>;
  if (q.error || !q.data) return <RecordError error={q.error} what="Event" retry={() => q.refetch()} />;
  const e = q.data;
  const d = e.data;
  const going = num(d, 'going');
  const wait = num(d, 'waitlisted');
  const cap = num(d, 'capacity');
  const myRsvp = ws?.commitments?.find((c) => c.recordId === id && c.kind !== 'task' && !['cancelled', 'released'].includes(String(c.status)));
  const eventCancelledForMe = myRsvp?.status === 'event_cancelled';
  const rsvpStatus = String(myRsvp?.status ?? (interacted(ws, id, 'rsvp') ? 'going' : ''));
  const rsvped = !!rsvpStatus;
  const cancelled = e.status === 'cancelled';
  const isPast = new Date(str(d, 'startsAt')).getTime() <= Date.now();
  const act = async (a: string, v?: Record<string, unknown>) => {
    try { const r = await run(a, id, v, 'event'); setMsg({ ok: r.ok, text: r.message + (a === 'rsvp' && r.data?.startsAt ? ` ${eventSchedule(r.data).label}` : '') }); q.refetch(); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); }
  };
  return (
    <Page className="min-h-[85vh]">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-12 [&>*]:min-w-0">
        <div className="rise">
          <Link href="/events" className="kicker">Event</Link>
          {cancelled && <div className="mt-3"><Notice tone="bad">This event has been cancelled.</Notice></div>}
          <h1 className="font-display text-4xl md:text-6xl font-semibold mt-3 leading-[1.03]" data-testid="text-event-title">{e.title}</h1>
          <dl className="mt-8 grid sm:grid-cols-2 gap-6 rule pt-6">
            <div><dt className="kicker flex gap-2 items-center"><CalendarDays className="text-primary shrink-0" size={16} aria-hidden="true" />When</dt><dd className="mt-1 pl-6" data-testid="text-event-schedule">{eventSchedule(d).label}</dd></div>
            {!!d.locationRestricted && !str(d, 'venue') && <div><dt className="kicker flex gap-2 items-center"><MapPin className="text-primary shrink-0" size={16} aria-hidden="true" />Where</dt><dd className="mt-1 pl-6">Venue shared privately with confirmed attendees{rsvped && rsvpStatus !== 'going' && rsvpStatus !== 'confirmed' ? '. It will appear here once your RSVP is confirmed.' : '.'}</dd></div>}
            {str(d, 'venue') && <div><dt className="kicker flex gap-2 items-center"><MapPin className="text-primary shrink-0" size={16} aria-hidden="true" />Where</dt><dd className="mt-1 pl-6">{str(d, 'venue')}</dd></div>}
            {str(d, 'onlineUrl') && <div><dt className="kicker flex gap-2 items-center"><Globe className="text-primary shrink-0" size={16} aria-hidden="true" />Online</dt><dd className="mt-1 pl-6">{rsvped ? <a className="underline break-all" href={str(d, 'onlineUrl')} target="_blank" rel="noopener noreferrer">{str(d, 'onlineUrl')}</a> : 'Link shared with attendees'}</dd></div>}
            {str(d, 'accessibility') && <div><dt className="kicker flex gap-2 items-center"><Accessibility className="text-primary shrink-0" size={16} aria-hidden="true" />Access</dt><dd className="mt-1 pl-6">{str(d, 'accessibility')}</dd></div>}
          </dl>
          <div className="mt-10"><Body text={e.body} /></div>
          <div className="mt-6"><RecordActions record={e} /></div>
          <RelatedIssue record={e} className="mt-6" />
        </div>
        <aside className="lg:sticky lg:top-24 self-start panel p-6 space-y-5">
          <p className="text-sm" data-testid="text-rsvp-schedule">{eventSchedule(d).label}</p>
          <div className="flex gap-6">
            {going !== undefined && <div><span className="font-display text-4xl block" data-testid="text-going">{going}</span><span className="meta">going{cap ? ` of ${cap}` : ''}</span></div>}
            {!!wait && <div><span className="font-display text-4xl block">{wait}</span><span className="meta">waitlisted</span></div>}
            {going === undefined && <p className="meta flex gap-2 items-center"><Users size={14} />Attendance not published</p>}
          </div>
          {cap && going !== undefined && <div className="h-1.5 bg-muted rounded-full overflow-hidden"><div className="h-full bg-accent origin-left" style={{ transform: `scaleX(${Math.min(1, going / cap)})` }} /></div>}
          {restricted ? <Notice tone="warn">RSVPs are unavailable while your account is restricted.</Notice> : cancelled || isPast ? <p className="hint">{cancelled ? `RSVPs are closed.${eventCancelledForMe ? ' Your RSVP was cancelled with the event.' : ''}` : 'RSVPs closed when the event started.'}{rsvped && ` Your status: ${rsvpStatus}.`}</p> : !me?.authenticated ? <SignInPrompt text="Sign in to RSVP." /> : rsvped ? (
            <div className="space-y-3">
              {rsvpStatus === 'waitlisted' ? <Notice tone="warn">You're on the waitlist. You'll move up if a place opens.</Notice> : <Notice tone="ok">You're going{rsvpStatus && rsvpStatus !== 'going' && rsvpStatus !== 'confirmed' ? ` (${rsvpStatus})` : ''}.</Notice>}
              <button className="btn btn-outline w-full" disabled={pending} onClick={() => act('cancel-rsvp')} data-testid="button-cancel-rsvp">{rsvpStatus === 'waitlisted' ? 'Leave waitlist' : 'Cancel RSVP'}</button>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="flex gap-2 items-start text-sm"><input type="checkbox" className="mt-1" checked={consent} onChange={(x) => setConsent(x.target.checked)} data-testid="checkbox-rsvp-consent" />Allow organizers to contact me by email. They can see my display name for this RSVP either way.</label>
              <button className="btn btn-ink w-full" disabled={pending} onClick={() => act('rsvp', { consent })} data-testid="button-rsvp">{pending ? 'Saving...' : cap && going !== undefined && going >= cap ? 'Join waitlist' : 'RSVP'}</button>
            </div>
          )}
          {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
          <button className="btn btn-outline w-full" onClick={async () => { try { await downloadFile(`/api/events/${id}/calendar`, `event-${id}.ics`); } catch (x) { toast({ title: 'Calendar file unavailable', description: errMsg(x), variant: 'destructive' }); } }} data-testid="button-calendar"><Download size={14} />Add to calendar (.ics)</button>
          {str(d, 'initiativeId') && <Link href={`/initiatives/${str(d, 'initiativeId')}`} className="block text-sm underline">Part of an initiative</Link>}
          {arr(d, 'organizers').length > 0 && <p className="meta">Organizers: {arr(d, 'organizers').join(', ')}</p>}
        </aside>
      </div>
    </Page>
  );
}

/* ------------------------------- SEARCH ------------------------------- */
const SEARCH_KINDS_ALL = [['issue', 'Issues', 'issues'], ['article', 'Stories', ''], ['topic', 'Discussions', 'community'], ['initiative', 'Initiatives', 'organizing'], ['event', 'Events', 'organizing']] as const;
function SearchGroup({ kind, label, q }: { kind: string; label: string; q: string }) {
  const r = useList({ kind, q });
  if (r.isLoading) return <div><h2 className="kicker mb-3">{label}</h2><Skeleton lines={2} /></div>;
  if (r.error) return <ErrorState error={r.error} onRetry={() => r.refetch()} />;
  const items = r.data?.items ?? [];
  return (
    <section>
      <h2 className="kicker mb-3 flex justify-between"><span>{label}</span><span className="meta">{r.data?.total ?? 0}</span></h2>
      {items.length === 0 ? <p className="hint">No matches.</p> : <ul className="divide-y divide-border">{items.slice(0, 6).map((x) => <li key={x.id}><Link href={`${recordHref(x)}${kind === 'topic' ? '#discussion' : ''}`} className="block py-3 group"><span className="font-display text-lg link-u">{kind === 'topic' ? 'Discussion: ' : ''}{x.title}</span><span className="block meta">{kind === 'topic' ? `${x.kind === 'article' ? 'Article discussion' : 'Member discussion'} · ` : ''}{fmtDate(x.createdAt)} · {x.authorName}</span></Link></li>)}</ul>}
    </section>
  );
}
export function SearchPage() {
  const [, nav] = useLocation();
  const search = useSearch();
  const initial = qp('q') ?? '';
  const [text, setText] = useState(initial);
  const [term, setTerm] = useState(initial);
  const mods = useModules();
  useEffect(() => { const q = new URLSearchParams(search).get('q') ?? ''; setText(q); setTerm(q); }, [search]);
  return (
    <Page>
      <PageHead kicker="Search" title="Find the thread" />
      <form role="search" className="flex gap-2 max-w-2xl mb-12" onSubmit={(e) => { e.preventDefault(); setTerm(text.trim()); nav(`/search?q=${encodeURIComponent(text.trim())}`, { replace: true }); }}>
        <label htmlFor="s" className="sr-only">Search</label>
        <input id="s" type="search" autoFocus className="input !text-lg" value={text} onChange={(e) => setText(e.target.value)} placeholder="Stories, discussions, events..." data-testid="input-search" />
        <button className="btn btn-ink" data-testid="button-search"><SearchIcon size={16} />Search</button>
      </form>
      {term.length < 2 ? <p className="font-serif italic text-muted-foreground">Type at least two characters.</p> : (
        <div className="grid md:grid-cols-2 gap-10">{SEARCH_KINDS_ALL.filter(([, , m]) => !m || mods[m]).map(([k, l]) => <SearchGroup key={k + term} kind={k} label={l} q={term} />)}</div>
      )}
    </Page>
  );
}

/* ------------------------------- SUPPORT ------------------------------- */
const AMOUNTS = [800, 1500, 3500, 7500];
function MyPayments() {
  const ws = useWorkspace(true);
  const w = ws.data as unknown as { supportPayments?: Record<string, unknown>[]; supportTransactions?: Record<string, unknown>[] } | undefined;
  const list = w?.supportPayments ?? [];
  const txs = (w?.supportTransactions ?? []).slice(0, 100);
  if (ws.isLoading) return <div className="mt-5"><Skeleton lines={2} /></div>;
  if (ws.error) return <div className="mt-5"><ErrorState error={ws.error} onRetry={() => ws.refetch()} /></div>;
  const chipFor = (st: string) => `chip ${['paid', 'succeeded', 'active', 'confirmed'].includes(st) ? 'chip-accent' : ['failed', 'canceled', 'cancelled', 'refunded'].includes(st) ? 'chip-bad' : 'chip-warn'}`;
  return (
    <div className="mt-6 rule pt-4 space-y-5">
      <div>
        <h3 className="kicker mb-2">Your contributions</h3>
        {list.length === 0 ? <p className="hint">None recorded yet. Payments appear only after the processor confirms them.</p> : (
          <ul className="divide-y divide-border text-sm">{list.map((p, i) => {
            const st = String(p.subscriptionStatus ?? p.status ?? 'pending');
            return <li key={String(p.id ?? i)} className="py-2 flex flex-wrap justify-between gap-3"><span>{money(p.amount, p.currency)}{p.recurring ? ' / month' : ''} <span className="meta">{fmtDate(String(p.createdAt ?? ''))}</span></span><span className="flex gap-2 items-center"><Receipt url={p.receiptUrl} /><span className={chipFor(st)}>{['paid', 'succeeded', 'confirmed'].includes(st) ? 'confirmed by processor' : st.replace(/_/g, ' ')}</span></span></li>;
          })}</ul>
        )}
      </div>
      {txs.length > 0 && (
        <div>
          <h3 className="kicker mb-2">Recent charges</h3>
          <ul className="divide-y divide-border text-sm">{txs.map((t, i) => {
            const st = String(t.status ?? 'pending');
            const refunded = typeof t.refundedAmount === 'number' && t.refundedAmount > 0;
            return <li key={String(t.id ?? i)} className="py-2 flex flex-wrap justify-between gap-3"><span>{money(t.amount, t.currency)} <span className="meta">{fmtDate(String(t.createdAt ?? ''))}</span>{refunded && <span className="block hint">Refunded {money(t.refundedAmount, t.currency)}{t.refundStatus ? ` (${String(t.refundStatus).replace(/_/g, ' ')})` : ''}</span>}</span><span className="flex gap-2 items-center"><Receipt url={t.receiptUrl} /><span className={chipFor(st)}>{st.replace(/_/g, ' ')}</span></span></li>;
          })}</ul>
          <p className="hint mt-2">Showing recent charges only. Your full history is in the account data export.</p>
        </div>
      )}
    </div>
  );
}

export function Support() {
  const mods = useModules();
  if (!mods.support) return <ModuleOff title="Support is not offered here" />;
  return <SupportInner />;
}
function SupportInner() {
  const { data: site } = useSite();
  const { data: me } = useMe();
  const { run, pending } = useAct();
  const restoredAmount = Number(qp('amount'));
  const [amt, setAmt] = useState(Number.isInteger(restoredAmount) && restoredAmount >= 100 && restoredAmount <= 1000000 ? restoredAmount : 1500);
  const [custom, setCustom] = useState(Number.isInteger(restoredAmount) && restoredAmount >= 100 && restoredAmount <= 1000000 && !AMOUNTS.includes(restoredAmount) ? (restoredAmount / 100).toFixed(2) : '');
  const [recurring, setRecurring] = useState(qp('frequency') !== 'once');
  const [authRequired, setAuthRequired] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sp, setSp] = useState({ name: '', email: '', message: '' });
  const [spMsg, setSpMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cents = custom ? Math.round(parseFloat(custom) * 100) : amt;
  const requestId=useMemo(()=>crypto.randomUUID(),[cents,recurring]);
  const ret = qp('checkout');
  const ready = !!site?.supportAvailable;
  const continuation = `/support?amount=${cents}&frequency=${recurring ? 'monthly' : 'once'}&resume=1`;
  useEffect(() => {
    if (ret === 'returned') setMsg({ ok: true, text: 'You are back from checkout. Payment is pending verification with the processor; it is listed below only once the processor confirms it.' });
    else if (ret === 'cancelled' || ret === 'canceled' || ret === 'cancel') setMsg({ ok: false, text: 'Checkout was cancelled before completion. Any payment state is decided by the processor; check below or your processor receipt.' });
  }, [ret]);
  return (
    <Page>
      <PageHead kicker="Support" title="Help keep this community independent." lede="Support open reading, thoughtful discussion, and community organizing. Contributions are optional and do not buy influence." />
      <div className="grid lg:grid-cols-[1.2fr_1fr] gap-12">
        <section className="panel p-6 md:p-8" aria-labelledby="give-h">
          <h2 id="give-h" className="font-display text-3xl mb-3">{site?.supportWording||"Support this community"}</h2>
          <p className="text-sm mb-5">{site?.supportPayee?`Legal payee: ${site.supportPayee}`:"The legal payee has not been configured. Support payments are unavailable."} No tax-deductibility claim is made.</p>
          <div className="mb-5" data-testid="text-support-readiness"><Notice tone={ready ? 'info' : 'warn'}>{site?.supportMessage || 'Checking whether contributions are available. Checkout is not open until availability is known.'}</Notice></div>
          <div className="flex gap-1 mb-5" role="group" aria-label="Frequency">
            <button className={`btn btn-sm ${recurring ? 'btn-ink' : 'btn-outline'}`} aria-pressed={recurring} onClick={() => setRecurring(true)}>Monthly</button>
            <button className={`btn btn-sm ${!recurring ? 'btn-ink' : 'btn-outline'}`} aria-pressed={!recurring} onClick={() => setRecurring(false)}>One time</button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="Suggested amount">
            {AMOUNTS.map((a) => <button key={a} aria-pressed={!custom && amt === a} onClick={() => { setAmt(a); setCustom(''); }} className={`btn h-14 font-display text-xl ${!custom && amt === a ? 'btn-primary' : 'btn-outline'}`}>${a / 100}</button>)}
          </div>
          <div className="field mt-4"><label className="label" htmlFor="amt">Other amount (USD)</label><input id="amt" inputMode="decimal" className="input" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="e.g. 22.50" /></div>
          {ready && (!me?.authenticated || authRequired) && cents >= 100 && cents <= 1000000 ? <Link className="btn btn-ink w-full mt-6 min-h-12 text-center" data-testid="link-checkout-signin" href={`/account/login?returnTo=${encodeURIComponent(continuation)}`}>Sign in to continue with ${(cents / 100 || 0).toFixed(2)}{recurring ? ' / month' : ' one time'}</Link> : <button className="btn btn-ink w-full mt-6 min-h-12" disabled={!ready || pending || !(cents >= 100 && cents <= 1000000)} data-testid="button-checkout" onClick={async () => {
            setMsg(null);
            try { const r = await run('checkout', undefined, { amount: cents, recurring,requestId }); if (r.url) window.location.href = r.url; else setMsg({ ok: false, text: r.message || 'Payments are not configured on this installation yet.' }); }
            catch (x) { if (errStatus(x) === 401) setAuthRequired(true); setMsg({ ok: false, text: errMsg(x) }); }
          }}>{!ready ? 'Contributions are not open yet' : pending ? 'Preparing...' : `${qp('resume') === '1' ? 'Resume checkout' : 'Continue'} with $${(cents / 100 || 0).toFixed(2)}${recurring ? ' / month' : ''}`}</button>}
          {msg && <div className="mt-3"><Notice tone={msg.ok ? 'ok' : 'warn'}>{msg.text}</Notice></div>}
          <p className="hint mt-4">Payment is handled by the configured processor. We never see your card number. Contributions earn no points or badges.</p>
          {me?.authenticated && <MyPayments />}
          {me?.authenticated && <button className="btn btn-ghost btn-sm mt-3" onClick={async () => { try { const r = await run('billing-portal'); if (r.url) window.location.href = r.url; else setMsg({ ok: false, text: r.message }); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); } }}>Manage an existing contribution</button>}
        </section>
        <section aria-labelledby="sp-h">
          <h2 id="sp-h" className="font-display text-3xl mb-2">Sponsor or advertise</h2>
          <p className="font-serif text-lg text-muted-foreground mb-6">Sponsored placements are always labelled, never influence coverage, and are reviewed before running.</p>
          <form className="space-y-4" onSubmit={async (e) => {
            e.preventDefault();
            if (!sp.name || !/^\S+@\S+\.\S+$/.test(sp.email) || sp.message.length < 10) { setSpMsg({ ok: false, text: 'Name, a valid email, and a short message (10+ characters) are required.' }); return; }
            try { const r = await run('sponsor-inquiry', undefined, sp); setSpMsg({ ok: r.ok, text: r.message }); if (r.ok) setSp({ name: '', email: '', message: '' }); } catch (x) { setSpMsg({ ok: false, text: errMsg(x) }); }
          }}>
            <div className="field"><label className="label" htmlFor="sp-n">Name or organization</label><input id="sp-n" className="input" value={sp.name} onChange={(e) => setSp({ ...sp, name: e.target.value })} /></div>
            <div className="field"><label className="label" htmlFor="sp-e">Email</label><input id="sp-e" type="email" className="input" value={sp.email} onChange={(e) => setSp({ ...sp, email: e.target.value })} /></div>
            <div className="field"><label className="label" htmlFor="sp-m">What do you have in mind?</label><textarea id="sp-m" className="input" value={sp.message} onChange={(e) => setSp({ ...sp, message: e.target.value })} /></div>
            <button className="btn btn-outline" disabled={pending} data-testid="button-sponsor">Send inquiry</button>
            {spMsg && <Notice tone={spMsg.ok ? 'ok' : 'bad'}>{spMsg.text}</Notice>}
          </form>
        </section>
      </div>
    </Page>
  );
}

/* ------------------------------- STATIC ------------------------------- */
export function Guidelines() {
  const { data: site } = useSite();
  return (
    <Page narrow>
      <PageHead kicker="House rules" title="Community guidelines" />
      <Body text={`## Argue with ideas, not people\n\nDisagreement is the point. Contempt is not. Address the claim, cite what you know, and say what would change your mind.\n\n## Show your sources\n\nLink primary documents wherever possible. Editors may mark a response as an accepted source when it materially improves a story.\n\n## Label opinion\n\nReporting, opinion and member posts are labelled separately. Keep that distinction in your own writing.\n\n## Organize in the open\n\nTasks and events list named organizers. Organizers can see the display names of people who RSVP or claim tasks. Email contact is shared only if you opt in.\n\n## Moderation\n\nModerators may hide, lock, or pin content, and may restrict accounts. Every report is reviewed. If you think a decision was wrong, you may file an appeal from your account.\n\n${site?.name || FALLBACK_NAME} reserves the right to remove content that harasses, threatens, doxxes, or deliberately misleads.${(site as { policyText?: string | null } | undefined)?.policyText ? `\n\n## Additional policy\n\n${(site as { policyText?: string }).policyText}` : ''}`} />
    </Page>
  );
}
export function Privacy() {
  const { data: site } = useSite();
  return (
    <Page narrow>
      <PageHead kicker="House rules" title="Privacy" />
      <Body text={`## What we store\n\nYour account name, email, and the content you post. Optional profile fields (bio, locality, avatar) are shown publicly only when you choose.\n\n## Organizing data\n\nOrganizers can see the display names of people who RSVP to their events or claim their tasks. Your email is shared with organizers only if you tick the optional consent box. Public pages show aggregate counts only.\n\n## Your controls\n\nFrom Account > Security you can review active sessions, enable two-factor authentication, export everything we hold about you as JSON, or delete your account.\n\n## Email\n\nNewsletters are opt-in, and newsletter messages include an unsubscribe link. Delivery depends on the mail provider this installation has configured.\n\n## Self-hosted\n\n${site?.name || FALLBACK_NAME} runs on its own infrastructure. Integrations in use: ${(site?.integrations ?? []).map((i) => `${i.name} (${i.status})`).join(', ') || 'none reported'}.`} />
      {(site as { contactEmail?: string | null } | undefined)?.contactEmail && (
        <section aria-labelledby="privacy-contact-h" className="mt-10">
          <h2 id="privacy-contact-h" className="font-display text-2xl mb-2">Contact</h2>
          <p>Privacy questions: <a href={`mailto:${(site as { contactEmail?: string }).contactEmail}`} className="underline" data-testid="link-privacy-contact">{(site as { contactEmail?: string }).contactEmail}</a></p>
        </section>
      )}
    </Page>
  );
}

export function NewsletterConfirm() {
  const token = qp('token') ?? '';
  const { run, pending } = useAct();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const confirm = async () => { setMsg(null); try { const r = await run('newsletter-confirm', undefined, { token }); setMsg({ ok: r.ok, text: r.message || (r.ok ? 'Confirmed.' : 'This link could not be confirmed.') }); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); } };
  return (
    <Page narrow>
      <PageHead kicker="Email" title="Confirm newsletter signup" />
      {!token ? <Notice tone="bad">This link is missing its token. Sign up again from the <Link href="/#newsletter" className="underline">newsletter form</Link>.</Notice> : msg?.ok ? <Notice tone="ok">{msg.text}</Notice> : (
        <div className="space-y-4">
          <p className="font-serif text-xl">Nothing is subscribed until you press the button below.</p>
          {msg && <Notice tone="bad">{msg.text}</Notice>}
          <button className="btn btn-ink" disabled={pending} onClick={confirm} data-testid="button-newsletter-confirm">{pending ? 'Confirming...' : msg ? 'Try again' : 'Confirm signup'}</button>
          <p className="hint">Did not request this? Close this page and nothing will change.</p>
        </div>
      )}
    </Page>
  );
}

export function Unsubscribe() {
  const token = qp('token') ?? '';
  const { run, pending } = useAct();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Page narrow>
      <PageHead kicker="Email" title="Unsubscribe" />
      {!token ? <Notice tone="bad">This link is missing its token. Use the unsubscribe link from your email, or manage preferences from your account.</Notice> : msg ? <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice> : (
        <div className="space-y-4">
          <p className="font-serif text-xl">Stop receiving the newsletter at this address?</p>
          <button className="btn btn-ink" disabled={pending} onClick={async () => { try { const r = await run('unsubscribe', undefined, { token }); setMsg({ ok: r.ok, text: r.message }); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); } }} data-testid="button-unsubscribe">{pending ? 'Working...' : 'Unsubscribe'}</button>
        </div>
      )}
    </Page>
  );
}

export function Person() {
  const { id = '' } = useParams();
  const q = useRec('person', id);
  if (q.isLoading) return <Page narrow><Skeleton lines={5} /></Page>;
  if (q.error || !q.data) return <RecordError error={q.error} what="Profile" retry={() => q.refetch()} />;
  const p = q.data;
  const ach = Array.isArray(p.data?.achievements) ? (p.data.achievements as Record<string, unknown>[]) : [];
  const hist = Array.isArray(p.data?.history) ? (p.data.history as Record<string, unknown>[]) : [];
  return (
    <Page narrow>
      <div className="flex gap-6 items-center rise">
        {str(p.data, 'avatar') ? <img src={str(p.data, 'avatar')} alt="" className="h-24 w-24 rounded-full object-cover" /> : <span className="h-24 w-24 rounded-full bg-primary text-primary-foreground grid place-items-center font-display text-4xl">{(p.title || '?').slice(0, 1)}</span>}
        <div>
          <p className="kicker">Member</p>
          <h1 className="font-display text-4xl md:text-5xl font-semibold">{p.title || p.authorName}</h1>
          {str(p.data, 'locality') && <p className="meta mt-1">{str(p.data, 'locality')}</p>}
        </div>
      </div>
      {p.body && <div className="mt-8"><Body text={p.body} /></div>}
      {ach.length > 0 && <section className="mt-10"><h2 className="kicker mb-3">Recognition</h2><div className="flex flex-wrap gap-2">{ach.map((a, i) => <span key={i} className="chip chip-accent">{String(a.name ?? a.event ?? '')}</span>)}</div></section>}
      {hist.length > 0 && <section className="mt-10"><h2 className="kicker mb-3">Recent contributions</h2><ul className="divide-y divide-border">{hist.map((h, i) => <li key={i} className="py-3"><Link href={recordHref({ kind: String(h.kind), id: String(h.id ?? h.recordId), parent: typeof h.parent === 'string' ? h.parent : undefined })} className="hover:text-primary font-display">{String(h.title || 'Contribution')}</Link></li>)}</ul></section>}
      {!p.body && !ach.length && !hist.length && <p className="mt-8 font-serif italic text-muted-foreground">This member keeps their profile private.</p>}
    </Page>
  );
}
