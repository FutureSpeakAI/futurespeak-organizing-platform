import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { ConfirmDialog } from '@/components/parts';
import { ErrorState, Notice, Skeleton } from '@/components/shell';
import { authFetch, errMsg, mfaState, qp, STAFF, useMe, useSite } from '@/lib/fs';

type Acct = { id?: string; providerId: string; accountId: string };
const NAMES: Record<string, string> = { credential: 'Email and password', google: 'Google', apple: 'Apple', microsoft: 'Microsoft', github: 'GitHub' };
const label = (p: string) => NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1);
const SAFE_ERR = /^[a-z0-9_ .-]{1,80}$/i;

export function LinkedAccounts() {
  const { data: me } = useMe();
  const { data: site } = useSite();
  const [list, setList] = useState<Acct[] | null>(null);
  const [err, setErr] = useState('');
  const [actErr, setActErr] = useState('');
  const [busy, setBusy] = useState('');
  const [unlink, setUnlink] = useState<Acct | null>(null);
  const cbErr = qp('error');

  const load = async () => {
    setErr('');
    try {
      const r = await authFetch<unknown>('list-accounts', undefined, 'GET');
      const arr = Array.isArray(r) ? r : [];
      setList(arr.filter((a): a is Acct => !!a && typeof (a as Acct).providerId === 'string').map((a) => ({ id: a.id, providerId: a.providerId, accountId: String(a.accountId ?? '') })));
    } catch (x) { setErr(errMsg(x)); }
  };
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => { loadRef.current(); }, []);

  const staff = ((me as { roles?: string[] } | undefined)?.roles ?? []).some((r) => STAFF.includes(r));
  const needMfa = staff && !mfaState(me).verified;
  const linked = new Set((list ?? []).map((a) => a.providerId));
  const linkable = (site?.providers ?? []).filter((p) => !linked.has(p));
  const hasPassword = linked.has('credential');
  const cb = window.location.origin + '/account/security';

  return (
    <section className="panel p-6" aria-labelledby="link-h">
      <h2 id="link-h" className="font-display text-2xl mb-1">Sign-in methods</h2>
      <p className="text-sm text-muted-foreground mb-4">Accounts are linked only when you do it here while signed in, and the provider confirms the other account. Accounts are never merged just because the email addresses match. The linked account must use the same email address as this one.</p>
      {cbErr && <div className="mb-3"><Notice tone="bad">Linking did not complete{SAFE_ERR.test(cbErr) ? ` (${cbErr.replace(/_/g, ' ')})` : ''}. No sign-in method was added.</Notice></div>}
      {needMfa && <div className="mb-3"><Notice tone="warn">Staff accounts must verify two-factor in this session before linking or unlinking. Use the two-factor section on this page. Lost your device? <Link href="/account/recover" className="underline">Recover access</Link>.</Notice></div>}
      {err ? <ErrorState error={new Error(err)} onRetry={load} /> : !list ? <Skeleton lines={2} /> : (
        <>
          <ul className="divide-y divide-border mb-4">
            {list.length === 0 && <li className="py-3 hint">No sign-in methods were returned.</li>}
            {list.map((a) => {
              const last = list.length <= 1;
              return (
                <li key={`${a.providerId}:${a.accountId}`} className="py-3 flex flex-wrap justify-between items-center gap-3">
                  <span className="font-medium">{label(a.providerId)}</span>
                  <button className="btn btn-ghost btn-sm" disabled={last || needMfa || !!busy} title={last ? 'You cannot remove your only sign-in method' : undefined} onClick={() => { setActErr(''); setUnlink(a); }} data-testid={`button-unlink-${a.providerId}`}>{last ? 'Only method' : 'Unlink'}</button>
                </li>
              );
            })}
          </ul>
          {linkable.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {linkable.map((p) => (
                <button key={p} className="btn btn-outline btn-sm" disabled={needMfa || !!busy} data-testid={`button-link-${p}`} onClick={async () => {
                  setBusy(p); setActErr('');
                  try {
                    const r = await authFetch<{ url?: string }>('link-social', { provider: p, callbackURL: cb, errorCallbackURL: cb });
                    if (r?.url) { window.location.href = r.url; return; }
                    setActErr('The server did not return a provider link. Nothing was changed.');
                  } catch (x) { setActErr(errMsg(x)); }
                  setBusy('');
                }}>{busy === p ? 'Opening...' : `Link ${label(p)}`}</button>
              ))}
            </div>
          )}
          {!hasPassword && <p className="hint mt-4">You have no password on this account. To add one, use <Link href="/account/recover" className="underline">password recovery</Link>. It emails a link to set a password safely.</p>}
          {actErr && <div className="mt-3"><Notice tone="bad">{actErr}</Notice></div>}
        </>
      )}
      <ConfirmDialog open={!!unlink} onOpenChange={(o) => !o && setUnlink(null)} title={`Unlink ${unlink ? label(unlink.providerId) : ''}?`} body="You will no longer be able to sign in with this method. Your other methods are unchanged." confirmLabel="Unlink"
        onConfirm={async () => {
          await authFetch('unlink-account', { providerId: unlink!.providerId, accountId: unlink!.accountId });
          setUnlink(null); await load();
        }} />
    </section>
  );
}
