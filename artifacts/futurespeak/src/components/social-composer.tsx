import { useQuery } from '@tanstack/react-query';
import { useAct, useMe, mfaState, hasRole, errMsg } from '@/lib/fs';
import { Skeleton, Notice } from '@/components/shell';

type Caps = { text?: boolean; image?: boolean; altText?: boolean; scheduling?: boolean; crops?: boolean; maxText?: number };
export type SocialDestination = { platform: string; accountRef: string; destinationVersion?:string; label: string; configured: boolean; status: string; capabilities: Caps; limitations: string[] };
export type SocialComposerData = Record<string, unknown> & { platform?: string; accountRef?: string; caption?: string; image?: string; imageAlt?: string; scheduledAt?: string };

function s(d: Record<string, unknown>, ...keys: string[]) {
  for (const k of keys) { const v = d[k]; if (typeof v === 'string' && v) return v; }
  return '';
}

/** Destination preview + explicit account selection. Never sends posts or changes settings. */
export function SocialComposerDetails({ data, onChange }: { data: SocialComposerData; onChange: (d: SocialComposerData) => void }) {
  const { data: me } = useMe();
  const { run } = useAct();
  const allowed = !!me?.authenticated && mfaState(me).verified && !!me.roles?.some(r=>['owner','administrator'].includes(r));
  const q = useQuery({
    queryKey: ['composer-destinations'],
    enabled: allowed,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const r = await run('composer-destinations');
      if (!r.ok) throw new Error(r.message || 'Destinations could not load.');
      const list = (r.data as { destinations?: unknown } | undefined)?.destinations;
      return (Array.isArray(list) ? list : []) as SocialDestination[];
    },
  });

  if (!me?.authenticated) return null;
  if (!mfaState(me).verified) return <Notice tone="warn">Verify two-factor for this session to see social destinations.</Notice>;
  if (!allowed) return null;
  if (q.isLoading) return <Skeleton lines={4} />;
  if (q.error) return <Notice tone="bad"><span role="alert">Destinations could not load: {errMsg(q.error)}</span> <button type="button" className="underline" onClick={() => q.refetch()}>Retry</button></Notice>;

  const platform = s(data, 'platform');
  const all = q.data ?? [];
  const dests = all.filter((d) => !platform || d.platform === platform);
  const dest = dests.find((d) => d.accountRef === data.accountRef) ?? null;
  const rawCaption = s(data, 'caption', 'body', 'text');
  const caption=platform==='Instagram'&&s(data,'imageAlt')?`${rawCaption}\n\nImage description: ${s(data,'imageAlt')}`:rawCaption;
  const image = s(data, 'image', 'imageUrl');
  const alt = s(data, 'imageAlt', 'alt');
  const scheduled = s(data, 'scheduledAt', 'scheduleAt');
  const max = dest?.capabilities.maxText;
  const over = !!max && caption.length > max;
  const isIg = /instagram/i.test(dest?.platform ?? platform);
  const isFb = /facebook/i.test(dest?.platform ?? platform);
  const caps = dest?.capabilities ?? {};
  const feat = (ok: boolean | undefined, name: string) => <li key={name} className="flex gap-2"><span className={`chip ${ok ? 'chip-accent' : 'chip-warn'}`}>{ok ? 'Supported' : 'Not supported'}</span><span>{name}</span></li>;

  return (
    <section className="space-y-4 min-w-0" aria-labelledby="sc-h">
      <h3 id="sc-h" className="kicker">Destination</h3>
      {all.length === 0 ? (
        <Notice tone="warn">No social platforms are set up on this server yet. An administrator has to add credentials before anything can go out. Nothing will be published until then.</Notice>
      ) : (
        <div className="field">
          <label className="label" htmlFor="sc-account">Account</label>
          <select id="sc-account" className="input w-full max-w-full" value={dest&&data.destinationVersion===dest.destinationVersion ? dest.accountRef : ''} onChange={(e) => onChange({ ...data, accountRef: e.target.value||undefined,destinationVersion:dests.find(d=>d.accountRef===e.target.value)?.destinationVersion })} data-testid="select-social-account">
            <option value="">Choose an account</option>
            {dests.map((d) => <option key={`${d.platform}-${d.accountRef}`} value={d.accountRef} disabled={!d.configured}>{d.label}{d.configured ? '' : ' (not set up)'}</option>)}
          </select>
          <p className="hint">One server account per platform. Selecting it records which account this post is meant for; it does not test the connection.</p>
          {dests.length === 0 && <p className="hint text-destructive">No destination exists for {platform}.</p>}
        </div>
      )}

      {dest && (
        <>
          <p className="text-sm" data-testid="text-social-status">
            {dest.configured ? 'Credentials saved in settings. The connection is not checked until a post is actually sent.' : 'Not set up: credentials are missing, so this destination cannot post.'}
            {dest.status && <span className="meta"> · status: {dest.status}</span>}
          </p>
          <div className="panel p-3 min-w-0 overflow-hidden" aria-label={`Preview for ${dest.label}`} data-testid="preview-social">
            <p className="meta mb-2">{dest.label}</p>
            {caption ? <p className="whitespace-pre-wrap break-words text-sm">{caption}</p> : <p className="hint">No caption yet.</p>}
            {image && caps.image !== false && <img src={image} alt={alt} className="mt-2 w-full max-h-72 object-contain rounded border bg-muted/30" />}
            {image && <p className="hint mt-1">{alt ? (caps.altText ? `Alt text will be sent: "${alt}"` : 'Alt text is set, but this platform does not accept it.') : 'Alt text missing.'}</p>}
          </div>
          <p className={`text-sm ${over ? 'text-destructive' : 'hint'}`} role={over ? 'alert' : undefined} data-testid="text-social-count">
            {caption.length}{max ? ` / ${max}` : ''} characters{over ? ` — ${caption.length - max!} over the limit` : ''}
          </p>
          {isIg && !image && <Notice tone="bad">Instagram requires an image. Add one before scheduling.</Notice>}
          {isFb && <p className="hint">Facebook posts go to the configured Page only. Posting to personal profiles is not supported.</p>}
          {image && caps.image === false && <Notice tone="warn">This destination does not accept images; only the text will be posted.</Notice>}
          <ul className="space-y-1 text-sm">
            {feat(caps.text, 'Text')}{feat(caps.image, 'Image')}{feat(caps.altText, 'Alt text')}{feat(caps.crops, 'Cropped image sizes')}{feat(caps.scheduling, 'Provider-native scheduling')}
          </ul>
          <p className="hint">{scheduled ? `Queued for ${new Date(scheduled).toLocaleString()}. ` : ''}Scheduled posts wait in this site's own queue and are sent by the server at that time; they are not scheduled with the platform.</p>
          {dest.limitations.length > 0 && <ul className="list-disc pl-5 text-sm hint space-y-0.5">{dest.limitations.map((l) => <li key={l}>{l}</li>)}</ul>}
        </>
      )}
    </section>
  );
}

export default SocialComposerDetails;
