import {privileged,type Actor} from "./auth";
import {query,assert,audit,transaction} from "./database";
import {stripeClient,reconcile} from "./payments";
import {processorId,recordSettlement} from "./payment-ledger";

export async function paymentOperation(who:Actor|null,action:string,id:string,value:any={},providedStripe?:any){
  privileged(who,"owner","administrator");
  if(action==="refund-payment"){
    assert(value.confirmation==="REFUND",400,"Type REFUND to request the remaining refundable amount.");
    const [entry]=await query("SELECT * FROM payment_transactions WHERE id=$1",[id]);assert(entry,404,"Processor transaction not found.");
    if(entry.status==="refunded")return {ok:true,message:"This transaction is already confirmed refunded."};
    assert(["paid","partially_refunded"].includes(entry.status)&&entry.payment_intent_id,409,"A confirmed charge and payment intent are required.");
    assert(!["pending","requires_action"].includes(entry.refund_status),409,"A processor refund is already pending. Reconcile before retrying.");
    const stripe=providedStripe||stripeClient();const amount=entry.amount-entry.refunded_amount;assert(amount>0,409,"No refundable balance remains.");
    const refund=await stripe.refunds.create({payment_intent:entry.payment_intent_id,amount},{idempotencyKey:`refund-full:${id}:${String(value.requestId||entry.refund_id||amount).slice(0,100)}`});
    assert(refund.id&&Number.isInteger(refund.amount)&&refund.amount>0&&refund.amount<=amount&&["succeeded","pending","requires_action","failed","canceled"].includes(refund.status),502,"Processor did not return a recognized refund result.");
    await transaction(async client=>{
      const [current]=await query("SELECT * FROM payment_transactions WHERE id=$1 FOR UPDATE",[id],client);
      if(current.refund_id===refund.id)return;
      const total=refund.status==="succeeded"?Math.min(current.amount,current.refunded_amount+refund.amount):current.refunded_amount;
      const status=total>=current.amount?"refunded":total>0?"partially_refunded":current.status;
      await query("UPDATE payment_transactions SET refund_id=$2,refund_status=$3,refunded_amount=$4,status=$5,updated_at=now() WHERE id=$1",[id,refund.id,refund.status,total,status],client);
      if(refund.status==="succeeded")await query("UPDATE payments SET status=CASE WHEN status='cancelled' THEN status ELSE $2 END,updated_at=now() WHERE id=$1 AND(NOT recurring OR latest_invoice_id=$3)",[entry.payment_id,status,entry.processor_id],client);
      await audit(who.id,"payment-refund",id,{processorId:refund.id,status:refund.status,amount:refund.amount},client);
    });
    return {ok:!["failed","canceled"].includes(refund.status),message:refund.status==="succeeded"?"Processor confirmed the refund.":`Processor refund status: ${refund.status}.`,data:{processorId:refund.id,status:refund.status}};
  }
  const [payment]=await query("SELECT * FROM payments WHERE id=$1",[id]);assert(payment,404,"Payment record not found.");
  if(action==="cancel-subscription"){
    assert(value.confirmation==="CANCEL SUPPORT",400,"Type CANCEL SUPPORT to cancel future recurring support.");
    assert(payment.subscription_id,409,"This record has no recurring processor subscription.");
    if(payment.subscription_status==="canceled")return {ok:true,message:"Processor cancellation is already recorded."};
    const stripe=providedStripe||stripeClient();const result=await stripe.subscriptions.cancel(payment.subscription_id,{}, {idempotencyKey:`cancel-support:${payment.subscription_id}`});
    assert(result.id===payment.subscription_id&&result.status==="canceled",502,"Processor did not confirm cancellation.");
    await query("UPDATE payments SET status='cancelled',subscription_status='canceled',updated_at=now() WHERE id=$1",[id]);
    await audit(who.id,"subscription-cancelled",id,{processorId:result.id});
    return {ok:true,message:"Processor confirmed cancellation. Prior charges were not refunded."};
  }
  assert(action==="reconcile-payment",404,"Unknown payment operation.");
  const stripe=providedStripe||stripeClient();let invoices=0;
  const session=await stripe.checkout.sessions.retrieve(payment.checkout_id);
  assert(session.id===payment.checkout_id,502,"Processor checkout identifier did not match.");
  if(session.payment_status==="paid"||session.status==="expired")await reconcile({id:`reconcile:${session.id}:${session.payment_status}:${session.status}`,type:session.status==="expired"?"checkout.session.expired":"checkout.session.completed",created:Math.floor(Date.now()/1000),data:{object:session}} as any);
  if(payment.subscription_id){
    const subscription=await stripe.subscriptions.retrieve(payment.subscription_id);assert(subscription.id===payment.subscription_id,502,"Processor subscription identifier did not match.");
    await query("UPDATE payments SET subscription_status=$2,status=CASE WHEN $2='canceled' THEN 'cancelled' ELSE status END,updated_at=now() WHERE id=$1",[id,subscription.status]);
    let cursor:string|undefined;
    do{
      const page=await stripe.invoices.list({subscription:payment.subscription_id,limit:100,...(cursor?{starting_after:cursor}:{})});
      for(const invoice of page.data){
        if(invoice.status==="paid")await reconcile({id:`reconcile:${invoice.id}:${invoice.status}:${invoice.amount_paid}`,type:"invoice.paid",created:invoice.created,data:{object:invoice}} as any);
        else await transaction(c=>recordSettlement(c,id,invoice,"invoice","pending",invoice.created));
        invoices++;
      }
      assert(!page.has_more||page.data.length>0,502,"Processor returned an incomplete invoice page.");
      cursor=page.has_more?page.data.at(-1).id:undefined;
    }while(cursor);
  }
  const charges=await query("SELECT DISTINCT payment_intent_id FROM payment_transactions WHERE payment_id=$1 AND payment_intent_id IS NOT NULL",[id]);
  for(const entry of charges){
    const intent=await stripe.paymentIntents.retrieve(entry.payment_intent_id,{expand:["latest_charge"]});
    const charge=typeof intent.latest_charge==="string"?await stripe.charges.retrieve(intent.latest_charge):intent.latest_charge;
    if(charge?.amount_refunded>0)await reconcile({id:`reconcile:${charge.id}:refund:${charge.amount_refunded}`,type:"charge.refunded",created:Math.floor(Date.now()/1000),data:{object:charge}} as any);
    else if(charge?.receipt_url)await query("UPDATE payment_transactions SET receipt_url=$2 WHERE payment_intent_id=$1",[entry.payment_intent_id,charge.receipt_url]);
  }
  const refunds=await query("SELECT id,processor_id,refund_id,refunded_amount,amount,status FROM payment_transactions WHERE payment_id=$1 AND refund_id IS NOT NULL AND refund_status IN('pending','requires_action')",[id]);
  for(const entry of refunds){
    const refund=await stripe.refunds.retrieve(entry.refund_id);assert(refund.id===entry.refund_id,502,"Processor refund identifier did not match.");
    const amount=refund.status==="succeeded"?Math.min(entry.amount,entry.refunded_amount+refund.amount):entry.refunded_amount;
    const status=amount>=entry.amount?"refunded":amount>0?"partially_refunded":entry.status;
    await transaction(async client=>{
      const updated=await query("UPDATE payment_transactions SET refund_status=$2,refunded_amount=$3,status=$4,updated_at=now() WHERE id=$1 AND refund_status IN('pending','requires_action') RETURNING id",[entry.id,refund.status,amount,status],client);
      if(updated.length&&refund.status==="succeeded")await query("UPDATE payments SET status=CASE WHEN status='cancelled' THEN status ELSE $2 END,updated_at=now() WHERE id=$1 AND(NOT recurring OR latest_invoice_id=$3)",[id,status,entry.processor_id],client);
    });
  }
  await audit(who.id,"payment-reconciled",id,{invoices,processorId:processorId(session)});
  return {ok:true,message:`Processor records retrieved; ${invoices} invoice records checked. Pending is never treated as paid.`,data:{invoices}};
}
