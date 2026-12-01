import Stripe from "stripe";
import type { Request, Response } from "express";
import { query, assert, uid, transaction } from "./database";
import { requireActor, type Actor } from "./auth";
import { origin,defaults,privateConfig } from "./config";
import {createHash} from "node:crypto";
import {processorId,recordSettlement,recordInvoice} from "./payment-ledger";

/** Configuration readiness, not a claim of a verified provider connection. */
export function supportAvailability(settings: { supportPayee?: string }, environment: Partial<Record<"STRIPE_SECRET_KEY"|"STRIPE_WEBHOOK_SECRET"|"APPROVE_LIVE_PAYMENTS",string>>=process.env) {
  const key=environment.STRIPE_SECRET_KEY||"";
  const sandbox=key.startsWith("sk_test_"),live=key.startsWith("sk_live_");
  const approved=!live||environment.APPROVE_LIVE_PAYMENTS==="true";
  const available=!!settings.supportPayee?.trim()&&!!environment.STRIPE_WEBHOOK_SECRET&&(sandbox||live)&&approved;
  return {
    supportAvailable:available,
    supportMode:available?(sandbox?"sandbox":"live"):"disabled",
    supportMessage:!available?"Contributions are not open yet. Checkout is unavailable on this installation.":sandbox
      ?"Sandbox checkout is configured for testing only. No real contributions are being accepted; the provider connection still needs verification."
      :"Hosted checkout is configured. Availability is confirmed by the processor when checkout opens; payments are recorded only after verified processor confirmation.",
  };
}

export function stripeClient() {
  const key=process.env.STRIPE_SECRET_KEY;
  assert(key,503,"Stripe is not configured. No checkout or charge was created.");
  assert(!key.startsWith("sk_live_")||process.env.APPROVE_LIVE_PAYMENTS==="true",403,"Live payments are not approved. Use test credentials.");
  return new Stripe(key);
}
export async function checkout(who: Actor | null, value: any) {
  requireActor(who); const amount=Number(value.amount);
  assert(Number.isInteger(amount)&&amount>=100&&amount<=1000000,400,"Choose a support amount between $1 and $10,000.");
  assert(process.env.STRIPE_WEBHOOK_SECRET,503,"Verified payment webhooks must be configured before checkout.");
  const stripe=stripeClient();
  const [installation]=await query("SELECT data FROM installation WHERE id=1");const settings={...defaults,...privateConfig(),...installation.data};
  assert(settings.supportPayee,503,"The owner must configure the legal payee before accepting support.");
  const requestId=String(value.requestId||`${Math.floor(Date.now()/120000)}:${amount}:${!!value.recurring}`).slice(0,100);
  const id="pay_"+createHash("sha256").update(`${who.id}:${requestId}`).digest("hex").slice(0,40);
  const session=await stripe.checkout.sessions.create({mode:value.recurring?"subscription":"payment",customer_email:who.email,
    client_reference_id:who.id,metadata:{paymentId:id,userId:who.id,application:"FutureSpeak.AI"},
    ...(value.recurring?{subscription_data:{metadata:{paymentId:id,application:"FutureSpeak.AI"}}}:{payment_intent_data:{metadata:{paymentId:id,application:"FutureSpeak.AI"}}}),
    line_items:[{quantity:1,price_data:{currency:"usd",unit_amount:amount,product_data:{name:settings.supportWording||defaults.supportWording},...(value.recurring?{recurring:{interval:"month" as const}}:{})}}],
    success_url:`${origin}/support?checkout=returned`,cancel_url:`${origin}/support?checkout=cancelled`,
  },{idempotencyKey:`support:${who.id}:${requestId}`});
  await query("INSERT INTO payments(id,user_id,checkout_id,amount,status,recurring) VALUES($1,$2,$3,$4,'pending',$5) ON CONFLICT(checkout_id) DO NOTHING",[id,who.id,session.id,amount,!!value.recurring]);
  return {ok:true,message:"Hosted checkout created. Payment remains pending until a verified webhook arrives.",url:session.url||undefined};
}
export async function reconcile(event: Stripe.Event) {
  await transaction(async client=>{
    const inserted=await query("INSERT INTO payment_events(id,type) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id",[event.id,event.type],client);
    if(!inserted.length)return;
    const object:any=event.data.object;
    if(event.type==="checkout.session.completed" || event.type==="checkout.session.async_payment_succeeded") {
      const [payment]=await query("SELECT * FROM payments WHERE checkout_id=$1 FOR UPDATE",[object.id],client);
      if(!payment&&object.metadata?.paymentId)assert(false,503,"Related checkout has not been stored yet. Retry this payment notification.");
      if(payment&&object.payment_status==="paid"){
        await query("UPDATE payments SET status=CASE WHEN status IN('refunded','partially_refunded','cancelled') OR latest_invoice_at IS NOT NULL THEN status ELSE 'paid' END,customer_id=coalesce($2,customer_id),subscription_id=coalesce($3,subscription_id),updated_at=now() WHERE checkout_id=$1",[object.id,processorId(object.customer),processorId(object.subscription)],client);
        if(!payment.recurring&&!object.subscription)await recordSettlement(client,payment.id,object,"checkout","paid",event.created);
      }
    } else if(event.type==="checkout.session.expired") await query("UPDATE payments SET status='expired',updated_at=now() WHERE checkout_id=$1 AND status='pending'",[object.id],client);
    else if(event.type==="checkout.session.async_payment_failed") await query("UPDATE payments SET status='failed',updated_at=now() WHERE checkout_id=$1 AND status='pending'",[object.id],client);
    else if(event.type==="invoice.paid"||event.type==="invoice.payment_failed")await recordInvoice(client,object,event.type==="invoice.paid",event.created);
    else if(event.type==="customer.subscription.deleted") await query("UPDATE payments SET status='cancelled',subscription_status='canceled',updated_at=now() WHERE subscription_id=$1",[object.id],client);
    else if(event.type==="customer.subscription.updated")await query("UPDATE payments SET subscription_status=$2,status=CASE WHEN $2='canceled' THEN 'cancelled' ELSE status END,updated_at=now() WHERE subscription_id=$1",[object.id,object.status],client);
    else if(event.type==="charge.refunded") {
      const intent=processorId(object.payment_intent);const status=object.amount_refunded>=object.amount?"refunded":"partially_refunded";
      let entries=await query("SELECT * FROM payment_transactions WHERE payment_intent_id=$1",[intent],client);
      if(!entries.length&&object.metadata?.application==="FutureSpeak.AI"){
        const [payment]=await query("SELECT * FROM payments WHERE id=$1",[object.metadata.paymentId],client);
        assert(payment,503,"Related checkout is not available yet. Retry this notification.");
        if(!payment.recurring){
          await recordSettlement(client,payment.id,{...object,id:payment.checkout_id,amount_total:object.amount,payment_intent:intent},"checkout","paid",event.created);
          entries=await query("SELECT * FROM payment_transactions WHERE payment_id=$1 AND kind='checkout'",[payment.id],client);
        }
      }
      if(!entries.length&&intent){
        const stripe=stripeClient();
        const invoicePayments=await stripe.invoicePayments.list({payment:{type:"payment_intent",payment_intent:intent},limit:10});
        for(const item of invoicePayments.data){
          const invoice=await stripe.invoices.retrieve(processorId(item.invoice)!);await recordInvoice(client,invoice,true,event.created);
        }
        entries=await query("SELECT * FROM payment_transactions WHERE processor_id=ANY($1::text[]) OR payment_intent_id=$2",[invoicePayments.data.map(i=>processorId(i.invoice)).filter(Boolean),intent],client);
        if(!entries.length){
          const sessions=await stripe.checkout.sessions.list({payment_intent:intent,limit:1});
          if(sessions.data[0]){
            const [payment]=await query("SELECT * FROM payments WHERE checkout_id=$1",[sessions.data[0].id],client);
            if(payment){await recordSettlement(client,payment.id,sessions.data[0],"checkout","paid",event.created);entries=await query("SELECT * FROM payment_transactions WHERE payment_id=$1 AND kind='checkout'",[payment.id],client);}
          }
        }
      }
      for(const entry of entries){
        await query("UPDATE payment_transactions SET status=CASE WHEN status='refunded' THEN status ELSE $2 END,refunded_amount=greatest(refunded_amount,$3),refund_status='succeeded',receipt_url=coalesce($4,receipt_url),updated_at=now() WHERE id=$1",[entry.id,status,object.amount_refunded,object.receipt_url||null],client);
        await query("UPDATE payments SET status=CASE WHEN status IN('cancelled','refunded') THEN status ELSE $2 END,receipt_url=coalesce($3,receipt_url),updated_at=now() WHERE id=$1 AND(NOT recurring OR latest_invoice_id=$4)",[entry.payment_id,status,object.receipt_url||null,entry.processor_id],client);
      }
    } else if(event.type==="charge.succeeded"&&object.payment_intent) {
      const sessions=await stripeClient().checkout.sessions.list({payment_intent:object.payment_intent,limit:1});
      if(sessions.data[0])await query("UPDATE payments SET receipt_url=$2 WHERE checkout_id=$1",[sessions.data[0].id,object.receipt_url],client);
      await query("UPDATE payment_transactions SET receipt_url=$2 WHERE payment_intent_id=$1",[processorId(object.payment_intent),object.receipt_url],client);
    }
  });
}
export async function paymentWebhook(req: Request,res: Response) {
  try {
    assert(process.env.STRIPE_WEBHOOK_SECRET,503,"Payment webhooks are not configured.");
    const event=stripeClient().webhooks.constructEvent(req.body,String(req.headers["stripe-signature"]||""),process.env.STRIPE_WEBHOOK_SECRET);
    await reconcile(event); res.json({received:true});
  } catch(error:any) { res.status(error.status||400).json({error:error.status===503?error.message:"Payment notification could not be verified or processed."}); }
}
export async function billingPortal(who: Actor | null) {
  requireActor(who); const [p]=await query("SELECT customer_id FROM payments WHERE user_id=$1 AND customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1",[who.id]);
  assert(p,404,"No processor customer record exists for your account.");
  const session=await stripeClient().billingPortal.sessions.create({customer:p.customer_id,return_url:`${origin}/account`});
  return {ok:true,message:"Open the processor to manage recurring support.",url:session.url};
}
