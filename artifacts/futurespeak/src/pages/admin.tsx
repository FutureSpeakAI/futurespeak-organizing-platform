import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Eye, History, X, ShieldAlert } from 'lucide-react';
import {
  useListRecords,
  useCreateRecord,
  useUpdateRecord,
  useGetWorkspace,
  useGetRecord,
  getGetRecordQueryKey,
  getListRecordsQueryKey,
  getGetWorkspaceQueryKey,
  type ContentRecord,
  type FlexibleData,
} from '@workspace/api-client-react';
import { Page, Skeleton, ErrorState, Empty, Notice, Pager, Body } from '@/components/shell';
import { isValidZone, utcToZonedInput, zonedInputToUtc } from '@/lib/tz';
import { FinancePanel } from '@/components/finance';
import { NewsletterManager } from '@/components/newsletter-manager';
import { ImageField, ConfirmDialog, ReasonDialog } from '@/components/parts';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { SettingsFields, type SettingsForm } from '@/pages/account';
import { mfaState, useMe, useSite, useAct, errMsg, str, arr, fmtDate, ago, hasRole, STAFF, recordHref, downloadJson, INTEGRATION_OK, integrationLabel } from '@/lib/fs';
import { useToast } from '@/hooks/use-toast';
import { EventFollowup, OperationalHealth, ModuleSettings } from '@/components/operations';
import {SocialComposerDetails} from '@/components/social-composer';

type FieldType = 'record' | 'records' | 'text' | 'textarea' | 'list' | 'datetime' | 'number' | 'select' | 'image' | 'url';
type Field = { key: string; label: string; type: FieldType; ref?: string; options?: string[]; data?: boolean; hint?: string; alt?: string };
type KindCfg = { kind: string; label: string; statuses: string[]; fields: Field[]; parentLabel?: string };

const K: Record<string, KindCfg> = {
  issue: {kind:'issue',label:'Issues',statuses:['draft','published','unpublished'],fields:[
    {key:'explainedAt',label:'Explanation date',type:'datetime',data:true},
    {key:'status',label:'Current situation',type:'text',data:true},
    {key:'discussionId',label:'Canonical discussion (existing article or topic ID; blank means discuss here)',type:'text',data:true},
    {key:'organizers',label:'Assigned organizer member IDs',type:'list',data:true},
    {key:'sourceLinks',label:'Sources (one URL per line)',type:'list',data:true},
    {key:'openQuestions',label:'Open questions',type:'list',data:true},
  ]},
  'issue-update': {kind:'issue-update',label:'Issue updates and outcomes',statuses:['draft','published','unpublished'],fields:[
    {key:'issueId',label:'Issue',type:'record',ref:'issue',data:true},
    {key:'updateType',label:'Update type',type:'select',options:['update','outcome'],data:true},
    {key:'occurredAt',label:'When this happened',type:'datetime',data:true},
    {key:'eventId',label:'Related event',type:'record',ref:'event',data:true},
    {key:'evidenceLinks',label:'Supporting evidence URLs',type:'list',data:true},
    {key:'sourceRecordIds',label:'Supporting published records',type:'records',ref:'article',data:true},
    {key:'remainingWork',label:'Remaining work (one item per line)',type:'list',data:true},
  ]},
  article: { kind: 'article', label: 'Stories', statuses: ['draft', 'submitted', 'review', 'scheduled', 'published', 'unpublished'], fields: [
    { key: 'excerpt', label: 'Standfirst / excerpt', type: 'textarea', data: true },
    { key: 'byline', label: 'Byline', type: 'text', data: true },
    { key: 'contentType', label: 'Content type', type: 'select', options: ['editorial', 'opinion', 'member','announcement','sponsored'], data: true },
    { key: 'image', label: 'Lead image', type: 'image', data: true, alt: 'imageAlt' },
    { key: 'tags', label: 'Tags', type: 'list', data: true, hint: 'Comma separated' },
    { key: 'sourceLinks', label: 'Source links', type: 'list', data: true, hint: 'One URL per line' },
    { key: 'scheduledAt', label: 'Scheduled for', type: 'datetime', data: true },
    { key: 'correction', label: 'Correction notice', type: 'textarea', data: true },
  ] },
  topic: { kind: 'topic', label: 'Topics', statuses: ['published', 'hidden', 'locked'], fields: [] },
  comment: { kind: 'comment', label: 'Comments', statuses: ['published', 'hidden'], fields: [] },
  report: { kind: 'report', label: 'Reports', statuses: ['open', 'resolved', 'dismissed'], fields: [{ key: 'targetId', label: 'Target record ID', type: 'text', data: true }, { key: 'reason', label: 'Reason', type: 'textarea', data: true }] },
  appeal: { kind: 'appeal', label: 'Appeals', statuses: ['open', 'upheld', 'restored'], fields: [{ key: 'reason', label: 'Reason', type: 'textarea', data: true }], parentLabel: 'Appealed target' },
  'achievement-rule': { kind: 'achievement-rule', label: 'Recognition rules', statuses: ['enabled', 'disabled'], fields: [{ key: 'event', label: 'Trigger', type: 'select', options: ['onboarding', 'helpful-answer', 'accepted-source', 'volunteer-confirmed'], data: true }] },
  initiative: { kind: 'initiative', label: 'Initiatives', statuses: ['draft', 'published', 'cancelled'], fields: [
    { key: 'objective', label: 'Objective', type: 'textarea', data: true },
    { key: 'status', label: 'Campaign stage', type: 'text', data: true, hint: 'e.g. Gathering signatures' },
    { key: 'organizers', label: 'Organizers', type: 'list', data: true },
    { key: 'resources', label: 'Resources', type: 'list', data: true, hint: 'One per line' },
    { key: 'relatedArticles', label: 'Related stories', type: 'records', ref: 'article', data: true },
  ] },
  event: { kind: 'event', label: 'Events', statuses: ['draft', 'published', 'cancelled'], fields: [
    { key: 'timezone', label: 'Timezone', type: 'text', data: true, hint: 'IANA name, e.g. America/New_York. Start and end below are entered in this zone. Changing it later keeps the same moment, so the times shown shift.' },
    { key: 'startsAt', label: 'Starts', type: 'datetime', data: true },
    { key: 'endsAt', label: 'Ends', type: 'datetime', data: true },
    { key: 'venue', label: 'Venue', type: 'text', data: true },
    { key: 'venueVisibility', label: 'Location visibility', type: 'select', options: ['public', 'participants'], data: true },
    { key: 'onlineUrl', label: 'Online link', type: 'url', data: true },
    { key: 'accessibility', label: 'Accessibility', type: 'textarea', data: true },
    { key: 'capacity', label: 'Capacity', type: 'number', data: true },
    { key: 'initiativeId', label: 'Initiative', type: 'record', ref: 'initiative', data: true },
    { key: 'organizers', label: 'Organizers', type: 'list', data: true },
  ] },
  task: { kind: 'task', label: 'Tasks', statuses: ['draft', 'published', 'cancelled'], fields: [
    { key: 'initiativeId', label: 'Initiative', type: 'record', ref: 'initiative', data: true },
    { key: 'eventId', label: 'Event (assignees come from its consented RSVPs)', type: 'record', ref: 'event', data: true },
    { key: 'organizers', label: 'Organizers', type: 'list', data: true },
    { key: 'dueAt', label: 'Due', type: 'datetime', data: true },
  ] },
  ad: { kind: 'ad', label: 'Ads', statuses: ['draft', 'pending', 'approved', 'paused', 'expired', 'removed', 'rejected'], fields: [
    { key: 'image', label: 'Creative', type: 'image', data: true, alt: 'imageAlt' },
    { key: 'url', label: 'Destination URL', type: 'url', data: true },
    { key: 'placement', label: 'Placement', type: 'select', options: ['home', 'article', 'community', 'events'], data: true },
    { key: 'topics', label: 'Topics', type: 'list', data: true },
    { key: 'startsAt', label: 'Runs from', type: 'datetime', data: true },
    { key: 'endsAt', label: 'Runs until', type: 'datetime', data: true },
  ] },
  social: { kind: 'social', label: 'Social posts', statuses: ['draft', 'needs_review', 'approved', 'queued', 'publishing', 'published', 'failed', 'needs_setup', 'authorization_required', 'cancelled'], fields: [
    { key: 'platform', label: 'Platform', type: 'select', options: ['Bluesky', 'Mastodon', 'Facebook', 'Instagram', 'LinkedIn', 'X'], data: true },
    { key: 'recordId', label: 'Promotes story', type: 'record', ref: 'article', data: true },
    { key: 'caption', label: 'Caption', type: 'textarea', data: true },
    { key: 'image', label: 'Image', type: 'image', data: true, alt: 'imageAlt' },
    { key: 'scheduleAt', label: 'Schedule at', type: 'datetime', data: true },
  ] },
  inquiry: { kind: 'inquiry', label: 'Sponsor inquiries', statuses: ['open', 'closed'], fields: [] },
};
for(const kind of ['article','topic','initiative','event','task'])K[kind].fields.push({key:'issueId',label:'Related issue (optional)',type:'record',ref:'issue',data:true});

const AREAS: { slug: string; label: string; roles: string[]; kinds: string[]; blurb: string }[] = [
  {slug:'issues',label:'Issues & outcomes',roles:['editor','organizer'],kinds:['issue','issue-update'],blurb:'Connect dated reporting, one discussion, opportunities, evidence and remaining work.'},
  { slug: 'publishing', label: 'Publishing', roles: ['editor'], kinds: ['article'], blurb: 'Draft, review, schedule and correct stories.' },
  { slug: 'community', label: 'Community', roles: ['moderator'], kinds: ['report', 'appeal', 'topic', 'comment', 'achievement-rule'], blurb: 'Reports first. Then threads, appeals and recognition rules.' },
  { slug: 'organizing', label: 'Organizing', roles: ['organizer'], kinds: ['initiative', 'event', 'task'], blurb: 'Initiatives, events, rosters and task confirmation.' },
  { slug: 'people', label: 'People', roles: ['moderator'], kinds: [], blurb: 'Member restrictions, recognition and (owner only) roles.' },
  { slug: 'money', label: 'Money', roles: [], kinds: ['inquiry'], blurb: 'Payment configuration and sponsor inquiries.' },
  { slug: 'advertising', label: 'Advertising', roles: [], kinds: ['ad'], blurb: 'Review every placement before it runs.' },
  { slug: 'social', label: 'Social', roles: ['editor'], kinds: ['social'], blurb: 'Social posts and newsletter issues. Each is marked sent only when the platform or mail server confirms it.' },
  { slug: 'system', label: 'Audit & jobs', roles: [], kinds: [], blurb: 'Who changed what, and background job health.' },
  { slug: 'settings', label: 'Settings', roles: ['__owner'], kinds: [], blurb: 'Brand, integrations and demonstration content.' },
];
function canArea(roles: string[] | undefined, a: (typeof AREAS)[number]) {
  if (a.roles.includes('__owner')) return !!roles?.includes('owner');
  return hasRole(roles, ...a.roles);
}

function MfaGate() {
  const { data: me } = useMe();
  const m = mfaState(me);
  if (m.verified) return null;
  return <div className="mb-6"><Notice tone="warn"><div className="flex flex-wrap gap-2 items-center"><ShieldAlert size={16} /><strong>Two-factor required.</strong> {m.enrolled ? 'This session has not been verified with a code. Privileged changes are blocked until you verify.' : 'Privileged changes are blocked until you enroll.'} <Link href="/account/security" className="underline font-medium">{m.enrolled ? 'Verify this session' : 'Set up two-factor'}</Link></div></Notice></div>;
}

export function Admin() {
  const params = useParams();
  const area = params.area ?? '';
  const { data: me, isLoading } = useMe();
  const {data:site}=useSite();
  const [loc, nav] = useLocation();
  useEffect(() => { if (me && !me.authenticated) nav(`/account/login?returnTo=${encodeURIComponent(loc)}`, { replace: true }); }, [me, nav, loc]);
  if (isLoading || !me) return <Page><Skeleton /></Page>;
  if (!me.authenticated) return null;
  const staff = me.roles.some((r) => STAFF.includes(r));
  if (!staff) return <Page narrow><Empty title="Staff only" body="Your account does not have a role that can open the desk. If you think it should, ask an administrator." /></Page>;
  const areaModules:Record<string,string>={issues:'issues',community:'community',organizing:'organizing',money:'support',advertising:'advertising',social:'distribution'};
  const activeArea=(a:(typeof AREAS)[number])=>site?.modules?.[areaModules[a.slug]]!==false;
  const allowed = AREAS.filter((a) => canArea(me.roles, a)&&activeArea(a));
  const cur = AREAS.find((a) => a.slug === area);
  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-8 grid lg:grid-cols-[220px_minmax(0,1fr)] gap-8">
      <aside className="min-w-0">
        <p className="kicker mb-3">The desk</p>
        <nav aria-label="Admin areas" className="flex flex-wrap lg:flex-col lg:flex-nowrap gap-1 pb-2 max-w-full w-full">
          <Link href="/admin" className={`px-3 py-2 rounded-md text-sm whitespace-nowrap ${!area ? 'bg-ink text-paper' : 'hover:bg-muted'}`}>Overview</Link>
          {AREAS.map((a) => canArea(me.roles, a)&&activeArea(a) ? (
            <Link key={a.slug} href={`/admin/${a.slug}`} aria-current={area === a.slug ? 'page' : undefined} className={`px-3 py-2 rounded-md text-sm whitespace-nowrap ${area === a.slug ? 'bg-ink text-paper' : 'hover:bg-muted'}`} data-testid={`link-admin-${a.slug}`}>{a.label}</Link>
          ) : null)}
        </nav>
        <p className="meta mt-6 hidden lg:block">Roles: {me.roles.join(', ')}</p>
      </aside>
      <section className="min-w-0">
        <MfaGate />
        {!area ? <Overview areas={allowed} /> : !cur ? <Empty title="Unknown area" /> : !canArea(me.roles, cur) ? <Empty title="Not available to your role" body="The server enforces the same rule." /> : !activeArea(cur)?<Empty title="This module is switched off" body="Its records are retained. An owner can enable it again in Settings."/>:(
          <>
            <header className="mb-6"><h1 className="font-display text-4xl font-semibold">{cur.label}</h1><p className="text-muted-foreground mt-1">{cur.blurb}</p></header>
            {cur.slug === 'people' ? <People /> : cur.slug === 'settings' ? <><ModuleSettings/><Settings /></> : cur.slug === 'money' ? <Money /> : cur.slug === 'social' ? <div className="space-y-10"><AreaQueues kinds={cur.kinds} /><NewsletterManager /></div> : cur.slug === 'system' ? <div className="space-y-8"><OperationalHealth/><ActionRows action="audit" field="events" title="Audit log" /><ActionRows action="jobs" field="jobs" title="Background jobs" rowActions={(row, reload) => <JobActions row={row} reload={reload} />} /></div> : cur.slug === 'advertising' ? <div className="space-y-8"><ActionRows action="ad-metrics" field="metrics" title="Ad performance" /><AreaQueues kinds={cur.kinds} /></div> : <AreaQueues kinds={cur.kinds} />}
          </>
        )}
      </section>
    </div>
  );
}

function QueueCount({ kind, label, filter }: { kind: string; label: string; filter: (r: ContentRecord) => boolean }) {
  const statuses:Record<string,string>={article:"submitted,review",report:"open",appeal:"open",task:"published",ad:"pending",social:"failed,needs_setup,needs_review"};
  const p = { kind, view: 'admin',status:statuses[kind] };
  const q = useListRecords(p, { query: { queryKey: getListRecordsQueryKey(p), refetchInterval: 30_000 } });
  const n = q.data?.total;
  const area=({article:'publishing',report:'community',appeal:'community',task:'organizing',ad:'advertising',social:'social'} as Record<string,string>)[kind];
  const destination=`/admin/${area}?kind=${kind}&status=${encodeURIComponent(statuses[kind]||'')}`;
  return (
    <section className="panel p-4 min-w-0">
      <Link href={destination} className="font-semibold underline">{label}</Link>
      <p className="font-display text-3xl mt-1">{q.isLoading ? <span className="skel inline-block h-7 w-10" /> : q.error ? '-' : n}</p>
      {q.error?<p role="alert" className="text-sm">Queue unavailable. <button className="underline" onClick={()=>q.refetch()}>Retry</button></p>:<ul className="mt-3 text-sm space-y-2">{q.data?.items.slice(0,3).map(r=><li key={r.id} className="break-words"><Link className="underline" href={`${destination}&item=${r.id}`}>{r.title||r.body.slice(0,70)}</Link><span className="meta block">{r.status} · {ago(r.updatedAt)}</span></li>)}</ul>}
    </section>
  );
}
function Overview({ areas }: { areas: typeof AREAS }) {
  const {data:me}=useMe();
  const has = (s: string) => areas.some((a) => a.slug === s);
  return (
    <>
      <h1 className="font-display text-4xl font-semibold mb-6">Work waiting</h1>
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-10">
        {has('publishing') && <QueueCount kind="article" label="Stories awaiting review" filter={(r) => ['submitted', 'review'].includes(r.status)} />}
        {has('community') && <QueueCount kind="report" label="Open reports" filter={(r) => r.status === 'open'} />}
        {has('community') && <QueueCount kind="appeal" label="Open appeals" filter={(r) => r.status === 'open'} />}
        {has('organizing') && <QueueCount kind="task" label="Published tasks" filter={(r) => r.status === 'published'} />}
        {has('advertising') && <QueueCount kind="ad" label="Ads pending review" filter={(r) => r.status === 'pending'} />}
        {has('social')&&me?.roles.some(r=>['owner','administrator'].includes(r)) && <QueueCount kind="social" label="Social failures / setup" filter={(r) => ['failed', 'needs_setup', 'authorization_required', 'needs_review'].includes(r.status)} />}
      </div>
      <div className="grid md:grid-cols-2 gap-3">
        {areas.map((a) => <Link key={a.slug} href={`/admin/${a.slug}`} className="panel p-5 hover:border-primary transition-colors"><p className="font-display text-xl">{a.label}</p><p className="text-sm text-muted-foreground">{a.blurb}</p></Link>)}
      </div>
    </>
  );
}

function AreaQueues({ kinds: all }: { kinds: string[] }) {
  const { data: me } = useMe();
  const manager = !!me?.roles.some((r) => r === 'owner' || r === 'administrator');
  const kinds = useMemo(() => all.filter((x) => !['achievement-rule','social'].includes(x) || manager), [all, manager]);
  const [k, setK] = useState(()=>{const selected=new URLSearchParams(window.location.search).get('kind')||'';return kinds.includes(selected)?selected:kinds[0];});
  useEffect(() => {if(!kinds.includes(k))setK(kinds[0]);}, [kinds,k]);
  if(!kinds.length)return null;
  const selected=kinds.includes(k)?k:kinds[0];
  return (
    <>
      {kinds.length > 1 && (
        <div role="group" aria-label="Queues" className="flex gap-1 border-b border-border mb-6 overflow-x-auto max-w-full">
          {kinds.map((x) => <button key={x} aria-pressed={k === x} onClick={() => setK(x)} className={`px-4 py-2 text-sm -mb-px border-b-2 whitespace-nowrap ${k === x ? 'border-primary text-primary font-semibold' : 'border-transparent text-muted-foreground'}`}>{K[x].label}</button>)}
        </div>
      )}
      <Queue key={selected} cfg={K[selected]} />
    </>
  );
}

function statusChip(s: string) {
  const bad = ['rejected', 'failed', 'hidden', 'cancelled', 'banned', 'disabled'];
  const warn = ['submitted', 'review', 'pending', 'needs_setup', 'authorization_required', 'reviewing', 'scheduled', 'draft'];
  return `chip ${bad.includes(s) ? 'chip-bad' : warn.includes(s) ? 'chip-warn' : 'chip-accent'}`;
}

function Queue({ cfg }: { cfg: KindCfg }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState(()=>{const s=new URLSearchParams(window.location.search).get('status')||'';return s.split(',').every(x=>cfg.statuses.includes(x))?s:'';});
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<ContentRecord | 'new' | null>(null);
  const opened=useRef(false);const savedScroll=useRef(0);const selectedRow=useRef('');
  const params = { kind: cfg.kind, view: 'admin', page,...(status?{status}:{}), ...(term ? { q: term } : {}) };
  const list = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), refetchInterval: 20_000 } });
  const items = (list.data?.items ?? []).filter((r) => !status || status.split(',').includes(r.status));
  const openEditor=(r:ContentRecord|'new')=>{savedScroll.current=window.scrollY;selectedRow.current=r==='new'?'':r.id;setEdit(r);};
  const closeEditor=()=>{setEdit(null);requestAnimationFrame(()=>{window.scrollTo(0,savedScroll.current);if(selectedRow.current)document.querySelector<HTMLButtonElement>(`[data-testid="row-admin-${selectedRow.current}"] button`)?.focus({preventScroll:true});});};
  useEffect(()=>{const id=new URLSearchParams(window.location.search).get('item');if(!opened.current&&id&&list.data){opened.current=true;const row=list.data.items.find(r=>r.id===id);if(row)openEditor(row);}},[list.data]);
  const creatable = !['comment', 'report', 'appeal', 'inquiry'].includes(cfg.kind);
  const immutable = ['report', 'appeal'].includes(cfg.kind);
  if (edit && immutable && edit !== 'new') return (
    <div className="rise">
      <button className="btn btn-ghost btn-sm mb-4" onClick={closeEditor}><X size={14} />Close</button>
      <div className="panel p-5 space-y-4"><h2 className="font-display text-2xl">{cfg.kind === 'report' ? 'Report' : 'Appeal'} <span className={statusChip(edit.status)}>{edit.status}</span></h2><ModContext r={edit} /><RowActions r={edit} cfg={cfg} onEdit={() => undefined} /></div>
    </div>
  );
  if (edit) return <Editor cfg={cfg} record={edit === 'new' ? null : edit} onClose={() => {closeEditor();list.refetch();}} />;
  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-4 items-end">
        <form className="flex gap-2 flex-1 min-w-[220px]" onSubmit={(e) => { e.preventDefault(); setTerm(q); setPage(1); }}>
          <label className="sr-only" htmlFor="aq">Search {cfg.label}</label>
          <input id="aq" type="search" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${cfg.label.toLowerCase()}`} data-testid="input-admin-search" />
          <button className="btn btn-outline" aria-label="Search"><Search size={15} /></button>
        </form>
        <label className="sr-only" htmlFor="as">Status</label>
        <select id="as" className="input !w-auto" value={status} onChange={(e) => setStatus(e.target.value)} data-testid="select-admin-status">
          <option value="">All statuses</option>
          {status.includes(',')&&<option value={status}>Needs attention ({status.replaceAll(',',', ')})</option>}
          {cfg.statuses.map((s) => <option key={s} value={s}>{s === 'authorization_required' ? 'authorization required (reconnect)' : s.replace(/_/g, ' ')}</option>)}
        </select>
        {creatable && <button className="btn btn-ink" onClick={() => openEditor('new')} data-testid={`button-new-${cfg.kind}`}><Plus size={15} />New</button>}
      </div>
      {list.isLoading ? <Skeleton lines={6} /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : items.length === 0 ? <Empty title={`No ${cfg.label.toLowerCase()}`} body={status || term ? 'Nothing matches these filters.' : 'The queue is clear.'} /> : (
        <div className="panel overflow-x-auto relative">
          <table className="w-full text-sm">
            <thead><tr className="text-left border-b border-border"><th className="p-3 font-medium">Title</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium hidden md:table-cell">Author</th><th className="p-3 font-medium hidden md:table-cell">Updated</th><th className="p-3"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40" data-testid={`row-admin-${r.id}`}>
                  <td className="p-3 max-w-[380px]"><button className="text-left font-medium hover:text-primary" onClick={() => setEdit(r)}>{r.title || r.body.slice(0, 80) || '(untitled)'}</button>{r.demonstration && <span className="chip ml-2">demo</span>}{(r.kind === 'report' || r.kind === 'appeal') && <details className="mt-1"><summary className="text-xs cursor-pointer text-primary">Context and decision</summary><div className="panel p-3 mt-2 bg-muted/30"><ModContext r={r} /></div></details>}<span className="block meta">{r.category || ''} v{r.version}{r.kind === 'social' && str(r.data, 'platform') ? ` · ${str(r.data, 'platform')}` : ''}{r.kind === 'social' && str(r.data, 'providerId') ? ` · provider ID ${str(r.data, 'providerId')}` : ''}</span></td>
                  <td className="p-3"><span className={statusChip(r.status)}>{r.status}</span></td>
                  <td className="p-3 hidden md:table-cell">{r.authorName}</td>
                  <td className="p-3 hidden md:table-cell meta">{ago(r.updatedAt)}</td>
                  <td className="p-3 text-right"><RowActions r={r} cfg={cfg} onEdit={() => openEditor(r)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pager page={page} pages={list.data.pages} onPage={setPage} />}
    </div>
  );
}

const SOCIAL_FROZEN = ['queued', 'publishing', 'needs_review', 'published'];
const isFrozen = (r: { kind: string; status: string } | null | undefined) => !!r && r.kind === 'social' && SOCIAL_FROZEN.includes(r.status);

function RowActions({ r, cfg, onEdit }: { r: ContentRecord; cfg: KindCfg; onEdit: () => void }) {
  const { data: me } = useMe();
  const { run, pending } = useAct();
  const update = useUpdateRecord();
  const qc = useQueryClient();
  const { toast } = useToast();
  const locked = !mfaState(me).verified;
  const go = async (a: string, v?: FlexibleData, id = r.id) => {
    try { const res = await run(a, id, v, r.kind); toast({ title: res.ok ? res.message || 'Done' : 'Not completed', description: res.ok ? undefined : res.message, variant: res.ok ? undefined : 'destructive' }); }
    catch (e) { toast({ title: 'Action failed', description: errMsg(e), variant: 'destructive' }); }
  };
  const setStatus = async (s: string) => {
    try { await update.mutateAsync({ kind: r.kind, id: r.id, data: { title: r.title, body: r.body, status: s, category: r.category, parent: r.parent, version: r.version, data: r.data } }); qc.invalidateQueries({ queryKey: ['/api/records'] }); toast({ title: `Marked ${s}` }); }
    catch (e) { toast({ title: 'Update failed', description: errMsg(e), variant: 'destructive' }); }
  };
  const [mod, setMod] = useState<{ title: string; label: string; id: string; value: FlexibleData; kind: string } | null>(null);
  const ask = (title: string, label: string, value: FlexibleData, id = r.id, kind = r.kind) => setMod({ title, label, id, value, kind });
  const b = (label: string, fn: () => void, tid: string) => <button key={tid} className="btn btn-ghost btn-sm" disabled={locked || pending || update.isPending} onClick={fn} data-testid={`button-${tid}-${r.id}`}>{label}</button>;
  const btns: ReactNode[] = [];
  if (['topic', 'comment'].includes(cfg.kind)) {
    btns.push(r.status === 'hidden' ? b('Restore', () => ask('Restore to public view', 'Restore', { status: 'published', pinned: !!r.data?.pinned }), 'restore') : b('Hide', () => ask('Hide from public view', 'Hide', { status: 'hidden', pinned: false }), 'hide'));
    if (cfg.kind === 'topic') { btns.push(b(r.status === 'locked' ? 'Unlock' : 'Lock', () => ask(r.status === 'locked' ? 'Unlock discussion' : 'Lock discussion', r.status === 'locked' ? 'Unlock' : 'Lock', { status: r.status === 'locked' ? 'published' : 'locked', pinned: !!r.data?.pinned }), 'lock')); btns.push(b(r.data?.pinned ? 'Unpin' : 'Pin', () => ask(r.data?.pinned ? 'Unpin topic' : 'Pin topic', r.data?.pinned ? 'Unpin' : 'Pin', { status: r.status, pinned: !r.data?.pinned }), 'pin')); }
  }
  if (cfg.kind === 'report' && r.status === 'open') {
    const tid = str(r.data, 'targetId');
    if (tid) btns.push(b('Hide target', () => ask('Hide the reported content', 'Hide content', { status: 'hidden', pinned: false }, tid, ''), 'hide-target'));
    btns.push(b('Resolve', () => ask('Resolve report (action taken)', 'Resolve', { status: 'resolved' }), 'resolve'));
    btns.push(b('Dismiss', () => ask('Dismiss report (no violation)', 'Dismiss', { status: 'dismissed' }), 'dismiss'));
  }
  if (cfg.kind === 'appeal' && r.status === 'open') {
    btns.push(b('Uphold', () => ask('Uphold original decision', 'Uphold', { status: 'upheld' }), 'uphold'));
    btns.push(b('Restore', () => ask('Grant appeal and restore', 'Restore', { status: 'restored' }), 'restore-appeal'));
  }
  if (cfg.kind === 'ad' && r.status === 'pending') { btns.push(b('Approve', () => setStatus('approved'), 'approve')); btns.push(b('Reject', () => setStatus('rejected'), 'reject')); }
  if (cfg.kind === 'social') { if (r.status === 'draft') btns.push(b('Approve', () => setStatus('approved'), 'approve')); if (r.status === 'approved') btns.push(b('Queue', () => go('queue-social'), 'queue')); if (['failed', 'needs_setup', 'authorization_required'].includes(r.status)) btns.push(b('Retry', () => go('retry-social'), 'retry')); if (r.status === 'needs_setup') btns.push(<Link key="setup" href="/admin/settings" className="btn btn-ghost btn-sm">Configure in Settings</Link>); if (r.status === 'authorization_required') btns.push(<Link key="reauth" href="/admin/settings" className="btn btn-ghost btn-sm">Reconnect in Settings</Link>); if (r.status === 'needs_review') btns.push(<span key="nr" className="hint self-center">Outcome unknown. Resolve under Audit &amp; jobs.</span>); }
  if (cfg.kind === 'task') btns.push(b('Confirm volunteer', async () => {
    try {
      const ro = await run('roster', r.id, undefined, 'task');
      const ps = (Array.isArray(ro.data?.participants) ? ro.data!.participants : []) as FlexibleData[];
      const sub = ps.filter((p) => p.status === 'submitted');
      if (sub.length === 1) await go('confirm-task', { userId: sub[0].userId });
      else toast({ title: sub.length ? `${sub.length} volunteers submitted` : 'No submitted work yet', description: sub.length ? 'Open the task and use its roster to choose who to confirm.' : 'Volunteers must mark the task done first.' });
    } catch (e) { toast({ title: 'Roster unavailable', description: errMsg(e), variant: 'destructive' }); }
  }, 'confirm'));
  if (cfg.kind === 'inquiry' && r.status !== 'closed') btns.push(b('Close', () => setStatus('closed'), 'close'));
  if (cfg.kind === 'comment' && r.parent) btns.push(<Link key="view" href={`/community/${r.parent}`} className="btn btn-ghost btn-sm">Thread</Link>);
  const href = recordHref(r);
  return (
    <div className="flex justify-end flex-wrap gap-1">
      {btns}
      {href !== '#' && <Link href={href} className="btn btn-ghost btn-sm" aria-label="View public page"><Eye size={14} /></Link>}
      {!['comment', 'inquiry', 'report', 'appeal', 'person'].includes(cfg.kind) && <button className="btn btn-outline btn-sm" onClick={onEdit}>{isFrozen(r) ? 'View' : 'Open'}</button>}
      <ReasonDialog open={!!mod} onOpenChange={(o) => { if (!o) setMod(null); }} title={mod?.title ?? ''} confirmLabel={mod?.label ?? 'Save'} danger={mod?.value.status === 'hidden' || mod?.value.status === 'locked'}
        context={<ModContext r={r} />}
        onSubmit={async (reason) => { if (!mod) return; const res = await run('moderate', mod.id, { ...mod.value, reason }, mod.kind || undefined); if (!res.ok) throw new Error(res.message); toast({ title: res.message || 'Decision recorded' }); qc.invalidateQueries({ queryKey: ['/api/records'] }); }} />
    </div>
  );
}

function TargetPreview({ id }: { id: string }) {
  const opts = (k: string) => ({ query: { queryKey: getGetRecordQueryKey(k, id), enabled: !!id && id !== 'account', retry: false } });
  const c = useGetRecord('comment', id, opts('comment'));
  const t = useGetRecord('topic', id, opts('topic'));
  const a = useGetRecord('article', id, opts('article'));
  if (!id) return <p className="hint">No target recorded.</p>;
  if (id === 'account') return <p>Target: the member's account restriction.</p>;
  const rec = c.data ?? t.data ?? a.data;
  if (!rec) return c.isLoading || t.isLoading || a.isLoading ? <div className="skel h-10" /> : <p className="hint">Target {id} is not publicly readable (it may already be hidden). Open it from the Community queues.</p>;
  return (
    <div>
      <p className="meta">{rec.kind} by {rec.authorName} · status {rec.status} · {ago(rec.createdAt)}</p>
      {rec.title && <p className="font-display text-lg">{rec.title}</p>}
      <p className="font-serif whitespace-pre-wrap line-clamp-6">{rec.body}</p>
      {recordHref(rec) !== '#' ? <Link href={recordHref(rec)} className="text-xs underline">Open in context</Link> : rec.parent ? <Link href={`/community/${rec.parent}`} className="text-xs underline">Open thread</Link> : null}
    </div>
  );
}
function ModContext({ r }: { r: ContentRecord }) {
  const decision = String(r.data?.decisionReason ?? r.data?.moderationReason ?? '');
  if (r.kind === 'report' || r.kind === 'appeal') {
    return (
      <div className="space-y-2">
        <p><span className="kicker mr-2">{r.kind === 'report' ? 'Reporter says' : 'Member says'}</span>{r.body || str(r.data, 'reason')}</p>
        <p className="meta">Filed by {r.authorName} · {ago(r.createdAt)} · status {r.status}</p>
        {decision && <p><span className="kicker mr-2">Decision</span>{decision}</p>}
        <div className="rule-thin pt-2"><TargetPreview id={r.kind === 'report' ? str(r.data, 'targetId') : r.parent ?? ''} /></div>
      </div>
    );
  }
  return <div><p className="font-display">{r.title}</p><p className="font-serif whitespace-pre-wrap line-clamp-6">{r.body}</p>{decision && <p className="mt-2"><span className="kicker mr-2">Last decision</span>{decision}</p>}</div>;
}


function Editor({ cfg, record, onClose }: { cfg: KindCfg; record: ContentRecord | null; onClose: () => void }) {
  const { data: site } = useSite();
  const { data: me } = useMe();
  const create = useCreateRecord();
  const update = useUpdateRecord();
  const qc = useQueryClient();
  const { run } = useAct();
  const { toast } = useToast();
  const [cur, setCur] = useState<ContentRecord | null>(record);
  const [f, setF] = useState(() => ({ title: record?.title ?? '', body: record?.body ?? '', status: cfg.kind === 'social' ? (record && (isFrozen(record) || record.status === 'approved') ? record.status : 'draft') : record?.status ?? cfg.statuses[0], category: record?.category ?? '', parent: record?.parent ?? '' }));
  const [d, setD] = useState<FlexibleData>(() => ({ ...(record?.data ?? {}) }));
  const [err, setErr] = useState('');
  const [conflict, setConflict] = useState(false);
  const [preview, setPreview] = useState(false);
  const [revs, setRevs] = useState<FlexibleData[] | null>(null);
  const [roster, setRoster] = useState<FlexibleData[] | null>(null);
  const [cands, setCands] = useState<FlexibleData[]>([]);
  const [assignee, setAssignee] = useState('');
  const locked = !mfaState(me).verified;

  async function save() {
    setErr(''); setConflict(false);
    const badDate = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-zoned]')).find((i) => !i.checkValidity());
    if (badDate) { badDate.reportValidity(); badDate.focus(); setErr(badDate.validationMessage || 'Fix the highlighted date and time before saving.'); return; }
    if (!['social', 'achievement-rule'].includes(cfg.kind) && f.title.trim().length < 3) { setErr('Title is required.'); return; }
    const payload = { title: f.title, body: f.body, status: f.status, category: f.category || undefined, parent: f.parent || undefined, data: d, ...(cur ? { version: cur.version } : {}) };
    try {
      const saved = cur ? await update.mutateAsync({ kind: cfg.kind, id: cur.id, data: payload }) : await create.mutateAsync({ kind: cfg.kind, data: payload });
      setCur(saved);
      qc.invalidateQueries({ queryKey: ['/api/records'] });
      toast({ title: `Saved (version ${saved.version})` });
    } catch (e) {
      if ((e as { status?: number }).status === 409) setConflict(true);
      setErr(errMsg(e));
    }
  }
  const setData = (k: string, v: unknown) => setD((x) => ({ ...x, [k]: v,...(cfg.kind==='social'&&k==='platform'?{accountRef:undefined,destinationVersion:undefined}:{}) }));
  const busy = create.isPending || update.isPending;

  return (
    <div className="rise">
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} />Back to queue</button>
        <span className="meta">{cur ? `Editing ${cfg.kind} · v${cur.version} · ${cur.id}` : `New ${cfg.kind}`}</span>
        <div className="ml-auto flex gap-2">
          {cfg.kind === 'article' && <button className="btn btn-outline btn-sm" onClick={() => setPreview(!preview)} aria-pressed={preview}><Eye size={14} />{preview ? 'Edit' : 'Preview'}</button>}
          {cur && cfg.kind === 'article' && <button className="btn btn-outline btn-sm" onClick={async () => { try { const r = await run('revisions', cur.id, undefined, 'article'); setRevs(Array.isArray(r.data?.revisions) ? (r.data!.revisions as FlexibleData[]) : []); } catch (e) { toast({ title: 'Revisions unavailable', description: errMsg(e), variant: 'destructive' }); } }}><History size={14} />Revisions</button>}
          {cur && (cfg.kind === 'event' || cfg.kind === 'task') && <button className="btn btn-outline btn-sm" onClick={async () => { try { const r = await run('roster', cur.id, undefined, cfg.kind); setRoster(Array.isArray(r.data?.participants) ? (r.data!.participants as FlexibleData[]) : []); setCands(Array.isArray(r.data?.candidates) ? (r.data!.candidates as FlexibleData[]) : []); } catch (e) { toast({ title: 'Roster unavailable', description: errMsg(e), variant: 'destructive' }); } }}>Private roster</button>}
        </div>
      </div>
      {isFrozen(cur) && <div className="mb-4"><Notice tone="warn">This social post is {cur!.status.replace(/_/g, ' ')} and is read-only. The approved version is what gets published, so edits are refused here.{cur!.status === 'needs_review' ? <> The outcome is unknown: resolve it under <Link href="/admin/system" className="underline">Audit &amp; jobs</Link>.</> : ''}</Notice></div>}
      {conflict && <div className="mb-4"><Notice tone="bad">Someone else saved a newer version. Reload to see their changes before saving again. <button className="underline" onClick={onClose}>Return to queue</button></Notice></div>}
      {preview ? (
        <article className="panel p-6 md:p-10">
          <p className="kicker">{f.category || 'Preview'}</p>
          <h1 className="font-display text-4xl md:text-5xl font-semibold mt-2">{f.title || 'Untitled'}</h1>
          {str(d, 'excerpt') && <p className="font-serif text-xl text-muted-foreground mt-3">{str(d, 'excerpt')}</p>}
          {str(d, 'image') && <img src={str(d, 'image')} alt={str(d, 'imageAlt')} className="w-full mt-6 rounded-sm" />}
          <div className="max-w-[680px] mt-8"><Body text={cfg.kind==='social'?(str(d,'caption')||'(empty caption)'):(f.body || '(empty)')} dropcap /></div>
          {cfg.kind==='social'&&<p className="hint mt-5">Preview for {str(d,'platform')||'an unselected platform'}. This preview is not publication. Credentials, permissions and actual provider acceptance are required.</p>}
        </article>
      ) : (
        <fieldset disabled={isFrozen(cur)} className="grid xl:grid-cols-[1fr_340px] gap-8 min-w-0 border-0 p-0 m-0">
          <div className="space-y-5">
            <div className="field"><label className="label" htmlFor="e-title">{cfg.kind === 'social' ? 'Internal label' : 'Title'}</label><input id="e-title" className="input !text-xl font-display" maxLength={240} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="input-editor-title" /></div>
            <div className="field"><label className="label" htmlFor="e-body">Body</label><textarea id="e-body" className="input font-serif !text-lg min-h-[22rem]" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} data-testid="input-editor-body" /><p className="hint">Blank line between paragraphs. ## for subheads, &gt; for quotes, - for lists.</p></div>
            {cfg.fields.filter((x) => x.type === 'textarea' || x.type === 'list').map((x) => <FieldInput key={x.key} f={x} d={d} set={setData} />)}
            {cfg.kind==='social'&&<SocialComposerDetails data={d} onChange={next=>setD(next)}/>}
          </div>
          <div className="space-y-5">
            <div className="field"><label className="label" htmlFor="e-status">Status</label><select id="e-status" className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} data-testid="select-editor-status">{(cfg.kind === 'social' ? (isFrozen(cur) ? [cur!.status] : ['draft', 'approved']) : cfg.statuses).map((s) => <option key={s}>{s}</option>)}</select></div>
            {['article', 'topic', 'initiative', 'event'].includes(cfg.kind) && <div className="field"><label className="label" htmlFor="e-cat">Category</label><select id="e-cat" className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">None</option>{(site?.categories ?? []).map((c) => <option key={c}>{c}</option>)}</select></div>}
            {cfg.parentLabel && <div className="field"><label className="label" htmlFor="e-parent">{cfg.parentLabel}</label><input id="e-parent" className="input font-mono" value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })} /></div>}
            {cfg.fields.filter((x) => x.type !== 'textarea' && x.type !== 'list').map((x) => <FieldInput key={x.key} f={x} d={d} set={setData} />)}
            {err && !conflict && <Notice tone="bad">{err}</Notice>}
            <button className="btn btn-ink w-full h-11" disabled={busy || locked || isFrozen(cur)} onClick={save} data-testid="button-editor-save">{busy ? 'Saving...' : cur ? 'Save changes' : 'Create'}</button>
            {locked && <p className="hint">Enable two-factor to save privileged changes.</p>}
            {cur && <p className="meta">Created {fmtDate(cur.createdAt, 'MMM d yyyy, h:mm a')} by {cur.authorName}</p>}
            {cur?.kind==='event'&&<EventFollowup record={cur}/>}
          </div>
        </fieldset>
      )}
      {revs && (
        <section className="mt-8 panel p-5">
          <div className="flex justify-between mb-3"><h2 className="font-display text-2xl">Revision history</h2><button className="btn btn-ghost btn-sm" onClick={() => setRevs(null)}>Close</button></div>
          {revs.length === 0 ? <p className="hint">No earlier revisions.</p> : <ul className="divide-y divide-border">{revs.map((rv, i) => (
            <li key={String(rv.id ?? i)} className="py-3 flex justify-between gap-3 items-center">
              <div><p className="font-medium">{String(rv.title ?? 'Revision')}</p><p className="meta">v{String(rv.version ?? '?')} · {fmtDate(String(rv.createdAt ?? ''), 'MMM d, h:mm a')} {rv.authorName ? `· ${String(rv.authorName)}` : ''}</p></div>
              <button className="btn btn-outline btn-sm" disabled={locked} onClick={async () => { try { const r = await run('restore-revision', cur!.id, { revisionId: rv.id, version: cur!.version }, 'article'); toast({ title: r.message }); onClose(); } catch (e) { toast({ title: 'Restore failed', description: errMsg(e), variant: 'destructive' }); } }}>Restore</button>
            </li>
          ))}</ul>}
        </section>
      )}
      {roster && cur && (
        <section className="mt-8 panel p-5">
          <div className="flex justify-between mb-3"><h2 className="font-display text-2xl">{cfg.kind === 'task' ? 'Volunteers' : 'Roster'} <span className="meta">(private)</span></h2><div className="flex gap-2"><button className="btn btn-ghost btn-sm" onClick={() => downloadJson(roster, `roster-${cur.id}.json`)}>Download</button><button className="btn btn-ghost btn-sm" onClick={() => setRoster(null)}>Close</button></div></div>
          {cfg.kind === 'task' && (
            <div className="panel p-3 mb-4 bg-muted/30">
              <p className="label mb-2">Assign a volunteer</p>
              {!str(d, 'eventId') ? <p className="hint">Link this task to an event first. Assignees must have a consented RSVP to that event.</p> : cands.length === 0 ? <p className="hint">No eligible people: nobody with a consented, active RSVP to the linked event is free to assign.</p> : (
                <div className="flex gap-2"><label className="sr-only" htmlFor="as-u">Volunteer</label>
                  <select id="as-u" className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)}><option value="">Choose a person...</option>{cands.map((c) => <option key={String(c.userId)} value={String(c.userId)}>{String(c.name ?? c.userId)}</option>)}</select>
                  <button className="btn btn-ink" disabled={!assignee || locked} onClick={async () => { try { const r = await run('assign-task', cur.id, { userId: assignee }, 'task'); toast({ title: r.ok ? r.message || 'Assigned. They must accept.' : 'Not assigned', description: r.ok ? undefined : r.message, variant: r.ok ? undefined : 'destructive' }); if (r.ok) { setAssignee(''); const ro = await run('roster', cur.id, undefined, 'task'); setRoster(Array.isArray(ro.data?.participants) ? (ro.data!.participants as FlexibleData[]) : []); setCands(Array.isArray(ro.data?.candidates) ? (ro.data!.candidates as FlexibleData[]) : []); } } catch (e) { toast({ title: 'Assignment failed', description: errMsg(e), variant: 'destructive' }); } }} data-testid="button-assign-task">Assign</button>
                </div>
              )}
              <p className="hint mt-2">Assigned volunteers see the task as "assigned" and must accept before it counts as claimed.</p>
            </div>
          )}
          {roster.length === 0 ? <p className="hint">{cfg.kind === 'task' ? 'No volunteers yet.' : 'No one has RSVPed.'}</p> : <ul className="divide-y divide-border">{roster.map((p, i) => (
            <li key={String(p.userId ?? i)} className="py-2 flex justify-between items-center gap-3">
              <div><p>{String(p.name ?? p.userId)}</p><p className="meta">{String(p.email ?? '')} · {String(p.status ?? '')}{p.consent === false ? ' · no contact consent' : ''}{p.attendance !== undefined && p.attendance !== null ? ` · attendance ${String(p.attendance)}` : ''}</p></div>
              {cfg.kind === 'task' ? (
                <button className="btn btn-ink btn-sm" disabled={locked || p.status !== 'submitted'} onClick={async () => { try { const r = await run('confirm-task', cur.id, { userId: p.userId }, 'task'); toast({ title: r.message }); } catch (e) { toast({ title: 'Failed', description: errMsg(e), variant: 'destructive' }); } }}>Confirm</button>
              ) : <div className="flex gap-1">
                <button className="btn btn-ghost btn-sm" disabled={locked} onClick={async () => { try { const r = await run('attendance', cur.id, { userId: p.userId, confirmed: true }, 'event'); toast({ title: r.message }); } catch (e) { toast({ title: 'Failed', description: errMsg(e), variant: 'destructive' }); } }}>Attended</button>
                <button className="btn btn-ghost btn-sm" disabled={locked} onClick={async () => { try { const r = await run('attendance', cur.id, { userId: p.userId, confirmed: false }, 'event'); toast({ title: r.message }); } catch (e) { toast({ title: 'Failed', description: errMsg(e), variant: 'destructive' }); } }}>No-show</button>
              </div>}
            </li>
          ))}</ul>}
        </section>
      )}
    </div>
  );
}

function RecordPicker({ f, d, set }: { f: Field; d: FlexibleData; set: (k: string, v: unknown) => void }) {
  const params = { kind: f.ref!, view: 'admin' };
  const q = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), staleTime: 60_000 } });
  const id = `fd-${f.key}`;
  const items = q.data?.items ?? [];
  if (f.type === 'records') {
    const sel = arr(d, f.key);
    return (
      <fieldset className="field"><legend className="label">{f.label}</legend>
        {q.isLoading ? <div className="skel h-9" /> : <div className="panel p-2 max-h-44 overflow-auto space-y-1">{items.length === 0 ? <p className="hint">None available.</p> : items.map((r) => <label key={r.id} className="flex gap-2 text-sm items-start"><input type="checkbox" className="mt-1" checked={sel.includes(r.id)} onChange={(e) => set(f.key, e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))} /><span>{r.title || r.id}<span className="meta ml-1">{r.status}</span></span></label>)}</div>}
      </fieldset>
    );
  }
  const v = str(d, f.key);
  return (
    <div className="field"><label className="label" htmlFor={id}>{f.label}</label>
      <select id={id} className="input" value={v} onChange={(e) => set(f.key, e.target.value)} disabled={q.isLoading}>
        <option value="">None</option>
        {v && !items.some((r) => r.id === v) && <option value={v}>(current: {v})</option>}
        {items.map((r) => <option key={r.id} value={r.id}>{r.title || r.id} ({r.status})</option>)}
      </select>
      {f.key === 'recordId' && v && <SocialPreview id={v} caption={str(d, 'caption')} />}
    </div>
  );
}
function SocialPreview({ id, caption }: { id: string; caption: string }) {
  const q = useGetRecord('article', id, { query: { queryKey: getGetRecordQueryKey('article', id), retry: false } });
  if (!q.data) return null;
  const a = q.data;
  return (
    <div className="panel mt-2 overflow-hidden text-sm" aria-label="Post preview">
      {str(a.data, 'image') && <img src={str(a.data, 'image')} alt="" className="w-full aspect-[1.91/1] object-cover" />}
      <div className="p-3"><p className="whitespace-pre-wrap">{caption || '(no caption yet)'}</p><p className="font-display mt-2">{a.title}</p><p className="meta">{window.location.host}/news/{a.id}</p></div>
    </div>
  );
}

function ZonedDateTime({ id, iso, zone, onChange }: { id: string; iso: string; zone: string; onChange: (v: string) => void }) {
  const shown = utcToZonedInput(iso, zone);
  const [text, setText] = useState(shown);
  const [err, setErr] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.setCustomValidity(err); }, [err]);
  const lastIso = useRef(iso); const lastZone = useRef(zone);
  useEffect(() => { if (iso !== lastIso.current || zone !== lastZone.current) { lastIso.current = iso; lastZone.current = zone; if (iso) { setText(utcToZonedInput(iso, zone)); setErr(''); } } }, [iso, zone]);
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;
  // An invalid entry is re-checked when the zone is corrected; a now-valid entry is applied.
  useEffect(() => { if (!err || !text) return; const r = zonedInputToUtc(text, zone); if (r.ok) { setErr(''); lastIso.current = r.iso; onChangeRef.current(r.iso); } }, [zone]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <input ref={inputRef} data-zoned="1" id={id} type="datetime-local" className="input" value={text} aria-invalid={!!err} aria-describedby={`${id}-tz`} onChange={(e) => {
        const v = e.target.value; setText(v);
        if (!v) { setErr(''); lastIso.current = ''; onChange(''); return; }
        const r = zonedInputToUtc(v, zone);
        if (r.ok) { setErr(''); lastIso.current = r.iso; onChange(r.iso); }
        else setErr(r.reason === 'nonexistent' ? `That time does not exist in ${zone} (clocks skip it). Choose another time.` : r.reason === 'zone' ? `"${zone}" is not a valid timezone.` : 'Enter a complete date and time, or clear the field.');
      }} />
      <p id={`${id}-tz`} className={err ? 'err' : 'hint'} role={err ? 'alert' : undefined}>{err || `Time in ${zone}`}</p>
    </>
  );
}

function FieldInput({ f, d, set }: { f: Field; d: FlexibleData; set: (k: string, v: unknown) => void }) {
  const id = `fd-${f.key}`;
  const { data: siteTz } = useSite();
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ownZone = str(d, 'timezone');
  const zone = isValidZone(ownZone) ? ownZone : siteTz?.timezone && isValidZone(siteTz.timezone) ? siteTz.timezone : browserZone;
  if (f.type === 'record' || f.type === 'records') return <RecordPicker f={f} d={d} set={set} />;
  if (f.type === 'image') return <ImageField id={id} label={f.label} value={str(d, f.key)} alt={f.alt ? str(d, f.alt) : undefined} onChange={(v) => set(f.key, v)} onAlt={f.alt ? (v) => set(f.alt!, v) : undefined} />;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{f.label}</label>
      {f.type === 'textarea' ? <textarea id={id} className="input" value={str(d, f.key)} onChange={(e) => set(f.key, e.target.value)} /> :
        f.type === 'list' ? <textarea id={id} className="input !min-h-[4.5rem]" value={arr(d, f.key).join('\n')} onChange={(e) => set(f.key, e.target.value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))} /> :
        f.type === 'select' ? <select id={id} className="input" value={str(d, f.key)} onChange={(e) => set(f.key, e.target.value)}><option value="">Choose...</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</select> :
        f.type === 'datetime' ? <ZonedDateTime id={id} iso={str(d, f.key)} zone={zone} onChange={(v) => set(f.key, v)} /> :
        f.type === 'number' ? <input id={id} type="number" min={0} className="input" value={str(d, f.key)} onChange={(e) => set(f.key, e.target.value === '' ? undefined : Number(e.target.value))} /> :
        <input id={id} type={f.type === 'url' ? 'url' : 'text'} className="input" value={str(d, f.key)} onChange={(e) => set(f.key, e.target.value)} />}
      {f.hint && <p className="hint">{f.hint}</p>}
    </div>
  );
}

/* ----------------------- People ----------------------- */
function People() {
  const { data: me } = useMe();
  const { run, pending } = useAct();
  const locked = !mfaState(me).verified;
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const params = { kind: 'person', view: 'admin', page, ...(term ? { q: term } : {}) };
  const list = useListRecords(params, { query: { queryKey: getListRecordsQueryKey(params), refetchInterval: 30_000 } });
  const [sel, setSel] = useState<ContentRecord | null>(null);
  const [role, setRole] = useState('member');
  const [rs, setRs] = useState({ status: 'timeout', until: '', reason: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [revoke, setRevoke] = useState('');
  const [offer, setOffer] = useState(false);
  const isOwner = !!me?.roles.includes('owner');
  const roles = ['member', 'organizer', 'moderator', 'editor', 'administrator'];
  const selRoles = sel ? arr(sel.data, 'roles') : [];
  const protectedSel = !!sel && (sel.id === me?.id || selRoles.includes('owner'));
  const achievements = (sel && Array.isArray(sel.data?.achievements) ? sel.data.achievements : []) as FlexibleData[];
  const uid = sel?.id ?? '';
  const doAct = async (a: string, v: FlexibleData) => { setMsg(null); try { const r = await run(a, uid, v); setMsg({ ok: r.ok, text: r.message }); } catch (e) { setMsg({ ok: false, text: errMsg(e) }); } };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_380px] gap-8">
      <div className="min-w-0">
        <form className="flex gap-2 mb-4 min-w-0" onSubmit={(e) => { e.preventDefault(); setTerm(q); setPage(1); }}>
          <label className="sr-only" htmlFor="pq">Search people</label>
          <input id="pq" type="search" className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" data-testid="input-people-search" />
          <button className="btn btn-outline" aria-label="Search"><Search size={15} /></button>
        </form>
        {list.isLoading ? <Skeleton lines={6} /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.items.length ? <Empty title="No members found" /> : (
          <div className="panel overflow-x-auto relative">
            <table className="w-full text-sm">
              <thead><tr className="text-left border-b border-border"><th className="p-3 font-medium">Name</th><th className="p-3 font-medium">Roles</th><th className="p-3 font-medium">Status</th><th className="p-3 font-medium hidden md:table-cell">Email status</th><th className="p-3 font-medium hidden md:table-cell">Joined</th></tr></thead>
              <tbody>{list.data.items.map((p) => (
                <tr key={p.id} className={`border-b border-border last:border-0 cursor-pointer hover:bg-muted/40 ${sel?.id === p.id ? 'bg-primary/5' : ''}`} onClick={() => { setSel(p); setMsg(null); setRole(arr(p.data, 'roles')[0] ?? 'member'); }} data-testid={`row-person-${p.id}`}>
                  <td className="p-3 max-w-[220px] break-words"><button className="font-medium text-left hover:text-primary break-words" onClick={() => setSel(p)}>{p.title || '(no name)'}</button><span className="block meta truncate max-w-[200px]">{p.id}</span></td>
                  <td className="p-3">{(arr(p.data, 'roles').length ? arr(p.data, 'roles') : ['member']).join(', ')}</td>
                  <td className="p-3"><span className={statusChip(p.status === 'active' ? 'published' : p.status)}>{p.status}</span></td>
                  <td className="p-3 hidden md:table-cell">{p.data?.emailVerified ? 'verified' : 'unverified'}</td>
                  <td className="p-3 hidden md:table-cell meta">{fmtDate(p.createdAt)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {list.data && <Pager page={page} pages={list.data.pages} onPage={setPage} />}
      </div>
      <aside className="space-y-5 self-start min-w-0">
        {!sel ? <div className="panel p-5"><p className="hint">Select a member to {isOwner ? 'change their role, ' : ''}restrict their account or review recognition.</p></div> : (
          <>
            <div className="panel p-5"><p className="kicker">Selected</p><p className="font-display text-2xl break-words">{sel.title}</p><Link href={`/people/${sel.id}`} className="text-sm underline">Public profile</Link></div>
            {isOwner && <section className="panel p-5 space-y-3">
              <h2 className="font-display text-xl">Role</h2>
              <div className="flex gap-2 min-w-0"><label className="sr-only" htmlFor="u-role">Role</label><select id="u-role" className="input" value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r}>{r}</option>)}</select><button className="btn btn-ink" disabled={pending || locked} onClick={() => doAct('role', { role })} data-testid="button-set-role">Apply</button></div>
              <p className="hint">Owner role cannot be granted here.</p>
            </section>}
            {isOwner && sel.id !== me?.id && <section className="panel p-5 space-y-2">
              <h2 className="font-display text-xl">Transfer ownership</h2>
              <p className="hint">Sends an offer that expires in 24 hours. The member must have two-factor enrolled and must accept after verifying it. You become an administrator when they accept.</p>
              <button className="btn btn-outline btn-sm" disabled={pending || locked} onClick={() => setOffer(true)} data-testid="button-offer-ownership">Offer ownership</button>
            </section>}
            {protectedSel ? <div className="panel p-5"><p className="hint">{sel.id === me?.id ? 'You cannot restrict your own account.' : 'The owner account cannot be restricted.'}</p></div> : <section className="panel p-5 space-y-3">
              <h2 className="font-display text-xl">Restriction</h2>
              <div className="field"><label className="label" htmlFor="r-s">Status</label><select id="r-s" className="input" value={rs.status} onChange={(e) => setRs({ ...rs, status: e.target.value })}><option value="active">active (lift)</option><option value="timeout">timeout</option><option value="banned">banned</option></select></div>
              {rs.status === 'timeout' && <div className="field"><label className="label" htmlFor="r-u">Until</label><input id="r-u" type="datetime-local" className="input" value={rs.until} onChange={(e) => setRs({ ...rs, until: e.target.value })} /></div>}
              <div className="field"><label className="label" htmlFor="r-r">Reason (shown to the member)</label><textarea id="r-r" className="input !min-h-[4rem]" value={rs.reason} onChange={(e) => setRs({ ...rs, reason: e.target.value })} /></div>
              <button className={`btn ${rs.status === 'banned' ? 'btn-danger' : 'btn-ink'}`} disabled={pending || locked || (rs.status !== 'active' && rs.reason.length < 3)} onClick={() => rs.status === 'banned' ? setConfirm(true) : doAct('restrict', { status: rs.status, until: rs.until ? new Date(rs.until).toISOString() : undefined, reason: rs.reason })}>Apply restriction</button>
              {rs.status === 'timeout' && !rs.until && <p className="hint">Set an end time for a timeout.</p>}
            </section>}
            {sel.data?.achievements !== undefined && <section className="panel p-5 space-y-2">
              <h2 className="font-display text-xl">Recognition</h2>
              {achievements.length === 0 ? <p className="hint">No recognition earned.</p> : <ul className="divide-y divide-border">{achievements.map((a, i) => (
                <li key={String(a.id ?? i)} className="py-2 flex justify-between gap-2 items-center text-sm"><span className={a.revoked ? 'line-through opacity-60' : ''}>{String(a.name ?? a.event ?? 'Achievement')}<span className="block meta">{String(a.evidence ?? '')} {fmtDate(String(a.createdAt ?? ''))}</span></span>
                  {!a.revoked && a.id ? <button className="btn btn-outline btn-sm" disabled={pending || locked} onClick={() => setRevoke(String(a.id))}>Revoke</button> : a.revoked ? <span className="chip">revoked</span> : null}</li>
              ))}</ul>}
            </section>}
          </>
        )}
        {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
        <ReasonDialog open={!!revoke} onOpenChange={(o) => { if (!o) setRevoke(''); }} title="Revoke recognition" confirmLabel="Revoke"
          onSubmit={async (reason) => { const r = await run('revoke-achievement', revoke, { reason }); if (!r.ok) throw new Error(r.message); setMsg({ ok: true, text: r.message || 'Revoked' }); list.refetch(); setSel(null); }} />
        <ConfirmDialog open={offer} onOpenChange={setOffer} title={`Offer ownership to ${sel?.title ?? 'this member'}?`} body="They get 24 hours to accept. Until then nothing changes. Check Account > overview to cancel a sent offer." typed="TRANSFER OWNERSHIP" confirmLabel="Send offer"
          onConfirm={async () => { const r = await run('offer-ownership', uid, { confirmation: 'TRANSFER OWNERSHIP' }); if (!r.ok) throw new Error(r.message || 'The offer was not created. The member may not have two-factor enrolled.'); setMsg({ ok: true, text: r.message || 'Offer sent. It expires in 24 hours.' }); }} />
        <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Ban this member?" body="They will be unable to post. This is logged." confirmLabel="Ban member"
          onConfirm={async () => { const r = await run('restrict', uid, { status: 'banned', reason: rs.reason }); if (!r.ok) throw new Error(r.message); setMsg({ ok: true, text: r.message }); }} />
      </aside>
    </div>
  );
}

function fmtCell(k: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '-';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return /amount|cents/i.test(k) ? `$${(v / 100).toFixed(2)}` : v.toLocaleString();
  if (typeof v === 'string') { if (/At$|date|time/i.test(k) && !isNaN(Date.parse(v))) return fmtDate(v, 'MMM d yyyy, h:mm a'); return v; }
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  return Object.entries(v as Record<string, unknown>).map(([a, b]) => `${a}: ${typeof b === 'object' ? JSON.stringify(b) : String(b)}`).join(' · ');
}
function ActionRows({ action, field, title, rowActions }: { action: string; field: string; title: string; rowActions?: (row: FlexibleData, reload: () => void) => ReactNode }) {
  const { run, pending } = useAct();
  const [rows, setRows] = useState<FlexibleData[] | null>(null);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('');
  const load = async () => { setErr(''); try { const r = await run(action); const v = r.data?.[field]; if (!r.ok) setErr(r.message); setRows(Array.isArray(v) ? (v as FlexibleData[]) : v && typeof v === 'object' ? Object.entries(v as Record<string, unknown>).map(([k, x]) => (x && typeof x === 'object' ? { id: k, ...(x as FlexibleData) } : { name: k, value: x })) : []); } catch (e) { setErr(errMsg(e)); } };
  const runRef = useRef(load); runRef.current = load;
  useEffect(() => { runRef.current(); }, [action]);
  const cols = useMemo(() => { const set: string[] = []; (rows ?? []).forEach((r) => Object.keys(r).forEach((k) => { if (!set.includes(k)) set.push(k); })); return set.slice(0, 7); }, [rows]);
  const shown = (rows ?? []).filter((r) => !filter || JSON.stringify(r).toLowerCase().includes(filter.toLowerCase()));
  return (
    <section>
      <div className="flex flex-wrap gap-2 items-center mb-3">
        <h2 className="font-display text-2xl mr-auto">{title}</h2>
        <label className="sr-only" htmlFor={`f-${action}`}>Filter {title}</label>
        <input id={`f-${action}`} type="search" className="input !w-56 !min-h-9" placeholder="Filter rows" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="btn btn-outline btn-sm" disabled={pending} onClick={load} data-testid={`button-refresh-${action}`}>Refresh</button>
      </div>
      {err ? <ErrorState error={new Error(err)} onRetry={load} /> : rows === null ? <Skeleton lines={3} /> : shown.length === 0 ? <p className="hint panel p-4">{rows.length ? 'No rows match the filter.' : 'Nothing recorded yet.'}</p> : (
        <div className="panel overflow-x-auto relative">
          <table className="w-full text-sm">
            <thead><tr className="text-left border-b border-border">{cols.map((c) => <th key={c} className="p-3 font-medium capitalize whitespace-nowrap">{c.replace(/([A-Z])/g, ' $1')}</th>)}{rowActions && <th className="p-3"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{shown.slice(0, 200).map((r, i) => <tr key={String(r.id ?? i)} className="border-b border-border last:border-0 align-top">{cols.map((c) => <td key={c} className={`p-3 ${c === 'status' ? '' : 'max-w-[280px] break-words'}`}>{c === 'status' ? <span className={statusChip(String(r[c]))}>{String(r[c] ?? '-')}</span> : fmtCell(c, r[c])}</td>)}{rowActions && <td className="p-3 text-right whitespace-nowrap">{rowActions(r, load)}</td>}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ----------------------- Money ----------------------- */
function IntegrationList({ list }: { list: { name: string; status: string; detail: string }[] }) {
  if (!list.length) return <p className="hint">No integrations reported by the server.</p>;
  return <ul className="divide-y divide-border">{list.map((i) => <li key={i.name} className="py-3 flex flex-wrap justify-between gap-3 min-w-0"><div className="min-w-0"><p className="font-medium capitalize">{i.name}</p><p className="hint">{i.detail}</p></div><span className={`chip ${INTEGRATION_OK.includes(i.status.toLowerCase()) ? 'chip-accent' : i.status === 'configured_unverified' ? 'chip-warn' : 'chip-bad'}`}>{integrationLabel(i.status)}</span></li>)}</ul>;
}
function Money() {
  const { data: site } = useSite();
  const pay = (site?.integrations ?? []).filter((i) => /pay|stripe|billing|money/i.test(i.name));
  return (
    <div className="space-y-8 min-w-0">
      <section className="panel p-5 min-w-0"><h2 className="font-display text-xl mb-2">Payment processing</h2><IntegrationList list={pay} /><p className="hint mt-3">Checkout only returns a link when a processor is configured server-side. Ledger rows come from this server; reconciliation queries the processor directly. No revenue totals are computed here.</p></section>
      <FinancePanel />
      <AreaQueues kinds={['inquiry']} />
    </div>
  );
}

/* ----------------------- Settings ----------------------- */
function Settings() {
  const { data: site } = useSite();
  const { data: me } = useMe();
  const ws = useGetWorkspace({ query: { queryKey: getGetWorkspaceQueryKey() } });
  const { run, pending } = useAct();
  const qc = useQueryClient();
  const locked = !mfaState(me).verified;
  const [f, setF] = useState<SettingsForm | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    if (site && !f) setF({ name: site.name, tagline: site.tagline, timezone: site.timezone, canonicalUrl: site.canonicalUrl ?? '', contactEmail: (site as { contactEmail?: string | null }).contactEmail ?? '', policyText: (site as { policyText?: string | null }).policyText ?? '', supportPayee: (site as { supportPayee?: string | null }).supportPayee ?? '', supportWording: (site as { supportWording?: string | null }).supportWording ?? '', primary: site.primary ?? '', accent: site.accent ?? '', logo: site.logo ?? '' });
  }, [site, f]);
  if (!f) return <Skeleton />;
  return (
    <div className="grid xl:grid-cols-[1fr_360px] gap-8">
      <form className="space-y-5" onSubmit={async (e) => { e.preventDefault(); try { const r = await run('settings', undefined, f); setMsg({ ok: r.ok, text: r.message }); qc.invalidateQueries(); } catch (x) { setMsg({ ok: false, text: errMsg(x) }); } }}>
        {locked && <Notice tone="warn">Settings are read-only until you <Link href="/account/security" className="underline">enroll in two-factor</Link>.</Notice>}
        <SettingsFields f={f} setF={(x) => setF({ ...f, ...x })} disabled={locked} />
        {msg && <Notice tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Notice>}
        <button className="btn btn-ink" disabled={pending || locked} data-testid="button-save-settings">{pending ? 'Saving...' : 'Save settings'}</button>
      </form>
      <aside className="space-y-6">
        <section className="panel p-5"><h2 className="font-display text-xl mb-2">Integrations</h2>{ws.isLoading ? <Skeleton lines={2} /> : <IntegrationList list={ws.data?.integrations?.length ? ws.data.integrations : site?.integrations ?? []} />}</section>
        <section className="panel p-5 border-destructive/40"><h2 className="font-display text-xl mb-2">Demonstration content</h2><p className="text-sm text-muted-foreground mb-3">Removes unused demonstration samples only. If members have replied, RSVPed, claimed tasks or otherwise engaged with demo records, or real records depend on them, bulk removal is refused so that data is kept. Edit or archive those records individually.</p><button className="btn btn-danger btn-sm" disabled={locked} onClick={() => setDemo(true)}>Remove demo content</button></section>
        <ConfirmDialog open={demo} onOpenChange={setDemo} title="Remove all demonstration content?" body="This permanently deletes unused demo samples. The server refuses if any member activity or real records depend on them, and the reason will be shown here." confirmLabel="Remove" typed="REMOVE DEMO"
          onConfirm={async () => { const r = await run('remove-demo', undefined, { confirmation: 'REMOVE DEMO' }); if (!r.ok) throw new Error(r.message); setMsg({ ok: true, text: r.message }); }} />
      </aside>
    </div>
  );
}

function JobActions({ row, reload }: { row: FlexibleData; reload: () => void }) {
  const { data: me } = useMe();
  const { run, pending } = useAct();
  const { toast } = useToast();
  const [review, setReview] = useState(false);
  const [retry, setRetry] = useState(false);
  const [finalize,setFinalize]=useState(false);
  const [checked, setChecked] = useState(false);
  const [err, setErr] = useState('');
  const id = String(row.id ?? '');
  const status = String(row.status ?? '');
  const locked = !mfaState(me).verified;
  const jobType = String(row.type ?? '');
  const isSocialJob = jobType === 'social';
  const genericRetryable = ['mail', 'media-delete', 'newsletter-dispatch','notification-digest'].includes(jobType);
  const providerConfirmed=!!row.provider_id;
  if (!id) return null;
  const decide = async (decision: 'retry' | 'cancel') => {
    setErr('');
    try { const r = await run('review-job', id, { decision, confirmedNotPublished: true }); if (!r.ok) throw new Error(r.message); toast({ title: r.message || 'Job updated' }); setReview(false); reload(); }
    catch (e) { setErr(errMsg(e)); }
  };
  return (
    <>
      {status==='needs_review'&&providerConfirmed&&<button className="btn btn-outline btn-sm" disabled={locked||pending} onClick={()=>setFinalize(true)} data-testid={`button-finalize-job-${id}`}>Finalize confirmed result</button>}
      {status === 'needs_review'&&!providerConfirmed && <button className="btn btn-outline btn-sm" disabled={locked} onClick={() => { setChecked(false); setErr(''); setReview(true); }} data-testid={`button-review-job-${id}`}>Review</button>}
      {isSocialJob && status === 'failed' && <Link href="/admin/social" className="btn btn-ghost btn-sm">Retry in Social</Link>}
      {genericRetryable && (status === 'failed' || (status === 'authorization_required' && jobType === 'mail')) && <button className="btn btn-outline btn-sm" disabled={locked} onClick={() => setRetry(true)} data-testid={`button-retry-job-${id}`}>Retry</button>}
      {status === 'authorization_required' && isSocialJob && <Link href="/admin/social" className="btn btn-ghost btn-sm">Reconnect, then retry in Social</Link>}
      <Dialog open={review} onOpenChange={setReview}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl">Outcome unknown</DialogTitle>
            <DialogDescription>This job stopped without a confirmed result. Retrying could publish or send it twice. Check the destination (platform account, mail log) before deciding.</DialogDescription>
          </DialogHeader>
          <dl className="panel p-3 text-sm grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {Object.entries(row).slice(0, 8).flatMap(([k, v]) => [<dt key={k + 'k'} className="meta capitalize">{k}</dt>, <dd key={k + 'v'} className="break-words">{fmtCell(k, v)}</dd>])}
          </dl>
          <label className="flex gap-2 items-start text-sm"><input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} data-testid="checkbox-confirm-not-published" />I checked the destination and confirm this was NOT published or sent.</label>
          {err && <p className="err" role="alert">{err}</p>}
          <div className="flex gap-2 justify-end">
            <button className="btn btn-ghost" onClick={() => setReview(false)}>Close</button>
            <button className="btn btn-outline" disabled={!checked || pending} onClick={() => decide('cancel')} data-testid="button-job-cancel">Cancel job</button>
            <button className="btn btn-ink" disabled={!checked || pending} onClick={() => decide('retry')} data-testid="button-job-retry">Retry job</button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={finalize} onOpenChange={setFinalize} title="Finalize stored provider result?" body="A positive provider identifier was already recorded. This only repairs local status and audit history; it will not send or publish again." confirmLabel="Finalize locally" onConfirm={async()=>{const r=await run('reconcile-job',id);if(!r.ok)throw new Error(r.message);toast({title:r.message});reload();}}/>
      <ConfirmDialog open={retry} onOpenChange={setRetry} title="Retry this failed job?" body={`The job failed${row.error ? `: ${String(row.error)}` : ''}. It will be attempted again.`} confirmLabel="Retry"
        onConfirm={async () => { const r = await run('retry-job', id); if (!r.ok) throw new Error(r.message); toast({ title: r.message || 'Retry queued' }); reload(); }} />
    </>
  );
}
