import type {PoolClient} from "pg";
import {query,assert} from "./database";
export const processorId=(value:any):string|null=>typeof value==="string"?value:value?.id||null;
export async function recordSettlement(client:PoolClient,paymentId:string,object:any,kind:"invoice"|"checkout",status:"paid"|"failed"|"pending",fallbackCreated?:number){
  const amount=kind==="invoice"?(status==="paid"?object.amount_paid:object.amount_due):object.amount_total;
  // Older event versions can omit a total; never invent a transaction amount.
  if(!Number.isInteger(amount)||amount<0)return;
  const paymentIntent=processorId(object.payment_intent)||processorId(object.payments?.data?.find((p:any)=>p.payment?.type==="payment_intent")?.payment?.payment_intent);
  await query(`INSERT INTO payment_transactions(id,payment_id,processor_id,kind,amount,currency,status,payment_intent_id,receipt_url,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT(id) DO UPDATE SET
    status=CASE WHEN payment_transactions.status IN('refunded','partially_refunded') THEN payment_transactions.status WHEN payment_transactions.status='paid' AND excluded.status<>'paid' THEN 'paid' ELSE excluded.status END,
    amount=CASE WHEN payment_transactions.status IN('paid','refunded','partially_refunded') AND excluded.status<>'paid' THEN payment_transactions.amount ELSE excluded.amount END,
    payment_intent_id=coalesce(excluded.payment_intent_id,payment_transactions.payment_intent_id),
    receipt_url=coalesce(excluded.receipt_url,payment_transactions.receipt_url),updated_at=now()`,
    [`${kind}:${object.id}`,paymentId,object.id,kind,amount,object.currency||"usd",status,paymentIntent,object.hosted_invoice_url||object.receipt_url||null,new Date((object.created||fallbackCreated||Date.now()/1000)*1000)],client);
}
export async function recordInvoice(client:PoolClient,object:any,paid:boolean,eventCreated?:number){
  const subscription=processorId(object.parent?.subscription_details?.subscription)||processorId(object.subscription);
  if(!subscription)return; // Not an application subscription invoice.
  const metadata=object.parent?.subscription_details?.metadata||object.subscription_details?.metadata||{};
  const [payment]=await query("SELECT * FROM payments WHERE subscription_id=$1 OR(id=$2 AND subscription_id IS NULL) FOR UPDATE",[subscription,metadata.application==="FutureSpeak.AI"?metadata.paymentId||"":""],client);
  if(!payment){
    assert(metadata.application!=="FutureSpeak.AI",503,"Related checkout has not arrived yet. Retry this payment notification.");
    return; // Other software may use the same processor account.
  }
  await query("UPDATE payments SET subscription_id=coalesce(subscription_id,$2),customer_id=coalesce(customer_id,$3) WHERE id=$1",[payment.id,subscription,processorId(object.customer)],client);
  await recordSettlement(client,payment.id,object,"invoice",paid?"paid":"failed",eventCreated);
  const [entry]=await query("SELECT status FROM payment_transactions WHERE id=$1",[`invoice:${object.id}`],client);
  const settled=entry?.status==="paid"||["refunded","partially_refunded"].includes(entry?.status);
  await query(`UPDATE payments SET
    status=CASE WHEN status IN('cancelled','refunded','partially_refunded') THEN status ELSE $2 END,
    latest_invoice_at=$3,latest_invoice_id=$4,receipt_url=coalesce($5,receipt_url),updated_at=now()
    WHERE id=$1 AND(latest_invoice_at IS NULL OR latest_invoice_at<=$3)`,
    [payment.id,settled?"paid":"past_due",new Date((object.created||eventCreated||Date.now()/1000)*1000),object.id,object.hosted_invoice_url||null],client);
}
