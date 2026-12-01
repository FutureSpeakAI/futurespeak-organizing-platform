import {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {getGetSiteQueryKey,type ContentRecord,type FlexibleData} from '@workspace/api-client-react';
import {useAct,useMe,useSite,mfaState,errMsg} from '@/lib/fs';
import {Notice,Skeleton,ErrorState} from '@/components/shell';

export function OperationalHealth(){
  const {run}=useAct();const {data:me}=useMe();
  const q=useQuery({queryKey:['operational-health'],queryFn:()=>run('operational-health'),enabled:mfaState(me).verified,refetchInterval:60000});
  if(!mfaState(me).verified)return null;
  if(q.isLoading)return <Skeleton/>;
  if(q.error)return <ErrorState error={q.error} onRetry={()=>q.refetch()}/>;
  const d=q.data?.data as Record<string,any>|undefined;if(!d)return null;
  return <section aria-labelledby="health-heading" className="space-y-5">
    <div className="flex flex-wrap gap-3 justify-between"><h2 id="health-heading" className="font-display text-2xl">Installation health</h2><button className="btn btn-outline btn-sm" onClick={()=>q.refetch()}>Refresh observations</button></div>
    <p className="hint">Observed {String(d.observedAt)}. These are this installation's records, not a claim based on a development test.</p>
    <div className="grid md:grid-cols-2 gap-4">{[['Backup',d.backups],['Restore verification',d.restore],['Installed version',d.update]].map(([label,item]:any)=><section key={label} className="panel p-4 min-w-0"><h3 className="font-semibold">{label}</h3><p className="chip my-2">{String(item?.status||'unverified')}</p><p className="text-sm break-words">{String(item?.summary||item?.detail||'No evidence recorded.')}</p>{item?.currentRevision&&<p className="meta break-all">{item.currentRevision}</p>}</section>)}</div>
    <h3 className="font-display text-xl">Provider connections</h3><ul className="divide-y divide-border">{(d.providers||[]).map((p:any)=><li className="py-3 min-w-0" key={p.name}><strong>{p.name}</strong> <span className="chip">{String(p.status).replaceAll('_',' ')}</span><p className="text-sm mt-1 break-words">{p.detail}</p>{p.verificationScope&&<p className="hint mt-1">Observed {new Date(p.observedAt).toLocaleString()}: {p.verificationScope}</p>}{p.callback&&<p className="hint break-all">Registered callback: {p.callback}</p>}</li>)}</ul>
    <h3 className="font-display text-xl">Background work</h3>{!d.jobs?.length?<p>No queued or recorded work.</p>:<ul>{d.jobs.map((j:any)=><li className="py-1 break-words" key={`${j.type}:${j.status}`}>{j.type} · {j.status}: <strong>{j.count}</strong></li>)}</ul>}
    <Notice>{String(d.recovery)}</Notice>
  </section>;
}

export function ModuleSettings(){
  const {data:site}=useSite();const {run,pending}=useAct();const qc=useQueryClient();
  const names:Record<string,string>={issues:'Issues and outcomes',community:'Community discussion',organizing:'Events, initiatives and volunteering',support:'Financial support',advertising:'Advertising',distribution:'Social publishing and newsletters'};
  const [values,setValues]=useState<Record<string,boolean>>({});const [dirty,setDirty]=useState(false);const [message,setMessage]=useState('');const [error,setError]=useState('');
  useEffect(()=>{if(!dirty)setValues(Object.fromEntries(Object.keys(names).map(k=>[k,site?.modules?.[k]!==false])));},[site?.modules,dirty]);
  return <section className="panel p-5 mb-8"><h2 className="font-display text-2xl">Enable modules gradually</h2><p className="hint my-3">Switching a module off hides its public navigation and new workflows. Existing records are retained; members can still manage existing commitments from their account. Publication and account security remain available.</p>
    <fieldset className="space-y-3"><legend className="sr-only">Enabled modules</legend>{Object.entries(names).map(([k,label])=><label key={k} className="flex gap-3 items-start"><input type="checkbox" checked={values[k]!==false} onChange={e=>{setDirty(true);setValues({...values,[k]:e.target.checked});setMessage('');}}/>{label}</label>)}</fieldset>
    {error&&<div role="alert" className="mt-3"><Notice tone="bad">{error}</Notice></div>}{message&&<p role="status" className="mt-3">{message}</p>}
    <button className="btn btn-ink mt-4" disabled={!dirty||pending} onClick={async()=>{setError('');try{const r=await run('settings',undefined,{modules:values});setDirty(false);await qc.invalidateQueries({queryKey:getGetSiteQueryKey()});setMessage(r.message);}catch(e){setError(errMsg(e));}}}>Save module choices</button>
  </section>;
}

export function EventFollowup({record}:{record:ContentRecord}){
  const {run,pending}=useAct();const [subject,setSubject]=useState(`${record.demonstration?'DEMONSTRATION — ':''}Follow-up: ${record.title}`);const [body,setBody]=useState('');const [message,setMessage]=useState('');const [error,setError]=useState('');
  const q=useQuery({queryKey:['event-followups',record.id],queryFn:()=>run('event-followups',record.id)});
  const d=q.data?.data as {drafts?:FlexibleData[],recipients?:FlexibleData[],eligibleRecipients?:number}|undefined;
  return <section className="panel p-5 mt-8 min-w-0"><h2 className="font-display text-2xl">Prepare the event follow-up</h2><p className="hint mt-2">Private to assigned organizers. Only active, verified accounts with a going RSVP and current contact consent are eligible. RSVP is not confirmed attendance. Saving here does not queue or send mail.</p>
    {q.isLoading?<Skeleton/>:q.error?<ErrorState error={q.error} onRetry={()=>q.refetch()}/>:<p className="my-3">{d?.eligibleRecipients||0} currently eligible contacts.</p>}
    <label className="label mt-4" htmlFor="followup-subject">Subject</label><input className="input" id="followup-subject" value={subject} onChange={e=>setSubject(e.target.value)} maxLength={200}/>
    <label className="label mt-4" htmlFor="followup-body">Follow-up draft</label><textarea className="input min-h-36" id="followup-body" value={body} onChange={e=>setBody(e.target.value)} maxLength={20000}/>
    <details className="my-4"><summary className="cursor-pointer underline">Preview this message</summary><div className="mt-3 whitespace-pre-wrap break-words"><strong>{subject}</strong><p>{body||'Write a draft first.'}</p><p className="hint mt-3">Draft only. No recipients have been contacted.</p></div></details>
    {error&&<Notice tone="bad">{error}</Notice>}{message&&<p role="status">{message}</p>}
    <button className="btn btn-outline" disabled={pending||subject.trim().length<3||body.trim().length<10} onClick={async()=>{setError('');try{const r=await run('prepare-event-followup',record.id,{subject,body});setMessage(r.message);await q.refetch();}catch(e){setError(errMsg(e));}}}>Save private follow-up draft</button>
    <ul className="mt-5 divide-y divide-border">{d?.drafts?.map(f=><li key={String(f.id)} className="py-3 break-words"><strong>{String(f.subject)}</strong> <span className="chip">{String(f.status)}</span><details><summary className="underline cursor-pointer">Read saved draft</summary><p className="whitespace-pre-wrap my-2">{String(f.body)}</p></details>{f.status==='draft'&&<button className="btn btn-ghost btn-sm" onClick={async()=>{try{await run('cancel-event-followup',record.id,{followupId:f.id});await q.refetch();}catch(e){setError(errMsg(e));}}}>Cancel draft</button>}</li>)}</ul>
  </section>;
}
