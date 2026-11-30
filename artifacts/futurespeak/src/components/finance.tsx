import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/parts';
import { ErrorState, Notice, Skeleton } from '@/components/shell';
import { mfaState, useMe, useAct, errMsg, fmtDate, hasRole } from '@/lib/fs';

type Row = Record<string, unknown>;
type Page = { rows: Row[]; total: number | null; pages: number };

export function safeHttpUrl(u: unknown): string | null {
  if (typeof u !== 'string' || !u) return null;
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null; } catch { return null; }
}
export function money(amount: unknown, currency: unknown): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '-';
  const cur = typeof currency === 'string' && /^[a-z]{3}$/i.test(currency) ? currency.toUpperCase() : 'USD';
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur }).format(amount / 100); } catch { return `${(amount / 100).toFixed(2)} ${cur}`; }
}
export function Receipt({ url }: { url: unknown }) {
  const safe = safeHttpUrl(url);
  return safe ? <a href={safe} target="_blank" rel="noopener noreferrer" className="underline">Receipt</a> : <span className="hint">No receipt</span>;
}
function chip(st: string) {
  return `chip ${['paid', 'succeeded', 'active'].includes(st) ? 'chip-accent' : ['failed', 'canceled', 'cancelled', 'refunded'].includes(st) ? 'chip-bad' : 'chip-warn'}`;
}
const s = (v: unknown) => (v == null || v === '' ? '' : String(v));

const STATUSES = ['', 'pending', 'paid', 'partially_refunded', 'refunded', 'failed', 'past_due', 'canceled', 'cancelled'];

export function FinancePanel() {
  const { data: me } = useMe();
  const { run } = useAct();
  const privileged = hasRole((me as { roles?: string[] } | undefined)?.roles);
  const mfa = mfaState(me).verified;
  const canWrite = privileged && mfa;
  const [tab, setTab] = useState<'payments' | 'transactions'>('payments');
  const [q, setQ] = useState('');
  const [qApplied, setQApplied] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pay, setPay] = useState<Page | null>(null);
  const [tx, setTx] = useState<Page | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [refundRow, setRefundRow] = useState<Row | null>(null);
  const [busyId, setBusyId] = useState('');
  const refundKeys = useRef(new Map<string, string>());

  const load = async () => {
    setLoading(true); setErr('');
    try {
      const r = await run('payments', undefined, { page, q: qApplied, status });
      if (!r.ok) { setErr(r.message || 'Payments could not be loaded.'); return; }
      const d = (r.data ?? {}) as Row;
      const n = (v: unknown) => (typeof v === 'number' ? v : null);
      setPay({ rows: Array.isArray(d.payments) ? (d.payments as Row[]) : [], total: n(d.total), pages: n(d.pages) ?? 1 });
      setTx({ rows: Array.isArray(d.transactions) ? (d.transactions as Row[]) : [], total: n(d.transactionTotal), pages: n(d.transactionPages) ?? 1 });
    } catch (x) { setErr(errMsg(x)); } finally { setLoading(false); }
  };
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => { loadRef.current(); }, [page, qApplied, status]);

  const cur = tab === 'payments' ? pay : tx;
  const pages = Math.max(1, cur?.pages ?? 1);

  const reconcile = async (id: string) => {
    setBusyId(id); setNote(null);
    try { const r = await run('reconcile-payment', id); setNote({ ok: r.ok, text: r.message || (r.ok ? 'Reconciliation returned no message.' : 'Reconciliation failed.') }); }
    catch (x) { setNote({ ok: false, text: errMsg(x) }); }
    finally { setBusyId(''); load(); }
  };

  return (
    <section aria-labelledby="fin-h" className="min-w-0">
      <div className="flex flex-wrap gap-2 items-end mb-3 min-w-0">
        <h2 id="fin-h" className="font-display text-2xl mr-auto min-w-0">Payments ledger</h2>
        <form className="flex flex-wrap gap-2 w-full sm:w-auto min-w-0" onSubmit={(e) => { e.preventDefault(); setPage(1); setQApplied(q.trim()); }}>
          <label className="sr-only" htmlFor="fin-q">Search payments</label>
          <input id="fin-q" type="search" className="input !min-h-9 w-full sm:!w-52" placeholder="Payment or processor id" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-finance-search" />
          <label className="sr-only" htmlFor="fin-st">Status</label>
          <select id="fin-st" className="input !min-h-9 w-full sm:!w-44" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} data-testid="select-finance-status">
            {STATUSES.map((x) => <option key={x} value={x}>{x ? x.replace(/_/g, ' ') : 'Any status'}</option>)}
          </select>
          <button className="btn btn-outline btn-sm" type="submit">Search</button>
          <button className="btn btn-ghost btn-sm" type="button" disabled={loading} onClick={() => load()} data-testid="button-finance-refresh">Refresh</button>
        </form>
      </div>
      {!privileged ? <Notice tone="info">Reconciliation, refunds and cancellations are limited to owners and administrators.</Notice>
        : !mfa && <Notice tone="warn">Verify two-factor for this session to reconcile, refund or cancel.</Notice>}
      <div role="tablist" aria-label="Ledger view" className="flex gap-1 border-b border-border my-3 overflow-x-auto">
        {(['payments', 'transactions'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm capitalize -mb-px border-b-2 ${tab === t ? 'border-primary font-medium' : 'border-transparent text-muted-foreground'}`} data-testid={`tab-${t}`}>
            {t}{(t === 'payments' ? pay : tx)?.total != null ? ` (${(t === 'payments' ? pay : tx)!.total})` : ''}
          </button>
        ))}
      </div>
      {note && <div className="mb-3"><Notice tone={note.ok ? 'ok' : 'bad'}>{note.text}</Notice></div>}
      {err ? <ErrorState error={new Error(err)} onRetry={load} /> : !cur ? <Skeleton lines={4} /> : cur.rows.length === 0 ? (
        <p className="hint panel p-4">{qApplied || status ? 'No records match this search or status.' : tab === 'payments' ? 'No payments recorded. Rows appear when checkout is started.' : 'No processor transactions recorded yet.'}</p>
      ) : (
        <div className={`panel overflow-x-auto relative min-w-0 w-full max-w-full ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <table className="w-full min-w-[720px] text-sm">
            {tab === 'payments' ? (
              <>
                <thead><tr className="text-left border-b border-border"><th className="p-3">Payment</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Subscription</th><th className="p-3">Created</th><th className="p-3">Receipt</th><th className="p-3"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{cur.rows.map((r) => {
                  const id = s(r.id); const sub = s(r.subscription_status);
                  const canCancel = r.has_subscription === true && !['canceled', 'cancelled', 'incomplete_expired'].includes(sub);
                  return (
                    <tr key={id} className="border-b border-border last:border-0 align-top">
                      <td className="p-3 font-mono text-xs break-all max-w-[160px]">{id}</td>
                      <td className="p-3 whitespace-nowrap">{money(r.amount, r.currency)}{r.recurring ? ' / month' : ''}</td>
                      <td className="p-3"><span className={chip(s(r.status))}>{s(r.status).replace(/_/g, ' ') || '-'}</span></td>
                      <td className="p-3">{r.has_subscription ? <span className={chip(sub)}>{sub.replace(/_/g, ' ') || 'unknown'}</span> : <span className="hint">none</span>}</td>
                      <td className="p-3 whitespace-nowrap">{fmtDate(s(r.created_at))}{r.updated_at ? <span className="block hint">updated {fmtDate(s(r.updated_at))}</span> : null}</td>
                      <td className="p-3"><Receipt url={r.receipt_url} /></td>
                      <td className="p-3 text-right whitespace-nowrap space-x-1">
                        {privileged && <button className="btn btn-outline btn-sm" disabled={!canWrite || busyId === id} onClick={() => reconcile(id)} data-testid={`button-reconcile-${id}`}>{busyId === id ? 'Checking...' : 'Reconcile'}</button>}
                        {privileged && canCancel && <button className="btn btn-danger btn-sm" disabled={!canWrite} onClick={() => setCancelId(id)} data-testid={`button-cancel-sub-${id}`}>Cancel subscription</button>}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </>
            ) : (
              <>
                <thead><tr className="text-left border-b border-border"><th className="p-3">Transaction</th><th className="p-3">Kind</th><th className="p-3">Amount</th><th className="p-3">Status</th><th className="p-3">Refunded</th><th className="p-3">Created</th><th className="p-3">Receipt</th><th className="p-3"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{cur.rows.map((r) => {
                  const id = s(r.id); const st = s(r.status); const rs = s(r.refund_status);
                  const canRefund = r.refundable === true && ['paid', 'partially_refunded'].includes(st) && !['pending', 'requires_action'].includes(rs);
                  return (
                    <tr key={id} className="border-b border-border last:border-0 align-top">
                      <td className="p-3 font-mono text-xs break-all max-w-[180px]">{id}<span className="block hint">payment {s(r.payment_id)}</span>{r.processor_id ? <span className="block hint">{s(r.processor_id)}</span> : null}</td>
                      <td className="p-3">{s(r.kind) || '-'}</td>
                      <td className="p-3 whitespace-nowrap">{money(r.amount, r.currency)}</td>
                      <td className="p-3"><span className={chip(st)}>{st.replace(/_/g, ' ') || '-'}</span></td>
                      <td className="p-3 whitespace-nowrap">{typeof r.refunded_amount === 'number' && r.refunded_amount > 0 ? money(r.refunded_amount, r.currency) : '-'}{rs && <span className="block hint">{rs.replace(/_/g, ' ')}</span>}</td>
                      <td className="p-3 whitespace-nowrap">{fmtDate(s(r.created_at))}</td>
                      <td className="p-3"><Receipt url={r.receipt_url} /></td>
                      <td className="p-3 text-right">{privileged && canRefund && <button className="btn btn-danger btn-sm" disabled={!canWrite} onClick={() => setRefundRow(r)} data-testid={`button-refund-${id}`}>Refund remaining</button>}</td>
                    </tr>
                  );
                })}</tbody>
              </>
            )}
          </table>
        </div>
      )}
      {cur && pages > 1 && (
        <nav aria-label="Ledger pages" className="flex items-center gap-3 mt-3 text-sm">
          <button className="btn btn-outline btn-sm" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button className="btn btn-outline btn-sm" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>Next</button>
        </nav>
      )}
      <ConfirmDialog open={!!cancelId} onOpenChange={(o) => !o && setCancelId(null)} title="Cancel this recurring contribution?" body="The processor subscription will be cancelled. Past payments are not refunded. This is logged." typed="CANCEL SUPPORT" confirmLabel="Cancel subscription"
        onConfirm={async () => {
          const id = cancelId!;
          const r = await run('cancel-subscription', id, { confirmation: 'CANCEL SUPPORT' });
          if (!r.ok) throw new Error(r.message || 'Cancellation failed.');
          setNote({ ok: true, text: r.message || 'The processor returned no message. Check the subscription status below.' });
          setCancelId(null); load();
        }} />
      <ConfirmDialog open={!!refundRow} onOpenChange={(o) => !o && setRefundRow(null)}
        title={`Refund ${refundRow ? money((refundRow.amount as number) - (typeof refundRow.refunded_amount === 'number' ? refundRow.refunded_amount : 0), refundRow.currency) : ''}?`}
        body="This refunds the full remaining balance of this transaction through the processor. Partial refunds are not offered here. The result is whatever the processor reports." typed="REFUND" confirmLabel="Request refund"
        onConfirm={async () => {
          const id = s(refundRow!.id);
          let key = refundKeys.current.get(id);
          if (!key) { key = crypto.randomUUID(); refundKeys.current.set(id, key); }
          const r = await run('refund-payment', id, { confirmation: 'REFUND', requestId: key });
          if (!r.ok) throw new Error(r.message || 'Refund request failed.');
          const st = s((r.data as Row | undefined)?.status ?? (r.data as Row | undefined)?.refund_status);
          if (st === 'succeeded') refundKeys.current.delete(id);
          setNote({ ok: st !== 'failed', text: `${r.message || 'Refund request returned.'}${st ? ` Processor status: ${st.replace(/_/g, ' ')}.` : ''}` });
          setRefundRow(null); load();
        }} />
    </section>
  );
}
