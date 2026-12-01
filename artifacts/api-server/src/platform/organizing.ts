import { query, assert, uid, transaction, audit } from "./database";
import { requireActor, privileged, award, type Actor } from "./auth";
import { record, readable, scoped } from "./content";
import {notify} from "./notifications";
import {lockOrganizingParents} from "./organizing-locks";

export async function organizing(who: Actor | null, action: string, id: string, value: any) {
  requireActor(who);
  assert(who.status==="active"||["cancel-rsvp","release-task"].includes(action),403,"This account is restricted. Contact moderation or submit an appeal.");
  const row=await record(id);
  const ownCancellation=["cancel-rsvp","release-task"].includes(action)&&(await query("SELECT 1 FROM commitments WHERE user_id=$1 AND record_id=$2",[who.id,id])).length>0;
  assert(["event","task"].includes(row.kind) && (ownCancellation||readable(who,row)),404,"This commitment was not found.");
  if(["roster","attendance","confirm-task","assign-task"].includes(action)) {
    privileged(who,"owner","administrator","organizer"); assert(scoped(who,row),403,"You are not an organizer for this record.");
    if(action==="roster") {
      if(row.kind==="task"&&row.data.eventId){const parent=await record(row.data.eventId);assert(parent.kind==="event"&&scoped(who,parent),403,"You must manage the associated event to view its participants.");}
      const participants=await query(`SELECT co.id,co.user_id AS "userId",u.name,CASE WHEN co.consent THEN u.email ELSE NULL END AS email,co.status,co.attendance,co.consent,co.confirmed_by AS "confirmedBy" FROM commitments co JOIN "user" u ON u.id=co.user_id WHERE co.record_id=$1 ORDER BY co.created_at`,[id]);
      const candidates=row.kind==="task"&&row.data.eventId?await query(`SELECT u.id AS "userId",u.name FROM commitments c JOIN "user" u ON u.id=c.user_id WHERE c.record_id=$1 AND c.status='going' AND c.consent=true`,[row.data.eventId]):[];
      return {ok:true,message:"Private organizer roster.",data:{participants,candidates}};
    }
    if(action==="assign-task"){
      return transaction(async client=>{
      await lockOrganizingParents(client,row.data);await query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[id],client);
      const current=await record(id,client);assert(current.version===row.version&&scoped(who,current),409,"This task changed. Reload before assigning it.");
      assert(current.kind==="task"&&current.status==="published"&&current.data.eventId,400,"Publish this task and associate it with an event before assigning it.");
      const parent=await record(current.data.eventId,client);assert(parent.kind==="event"&&scoped(who,parent),403,"You must manage the associated event.");assert(parent.status==="published",409,"This event is cancelled or unavailable.");
      const [participant]=await query("SELECT id FROM commitments WHERE record_id=$1 AND user_id=$2 AND status='going' AND consent=true FOR UPDATE",[parent.id,value.userId],client);
      assert(participant,403,"Assign only an active participant who consented to organizer contact.");
      const assigned=await query("INSERT INTO commitments(id,record_id,user_id,kind,status,consent) VALUES($1,$2,$3,'task','assigned',true) ON CONFLICT(record_id,user_id) DO UPDATE SET status='assigned',updated_at=now() WHERE commitments.status='cancelled' RETURNING id",[uid(),id,value.userId],client);
      assert(assigned.length,409,"This person already has an active task commitment.");
      await notify([value.userId],"tasks",id,`task-assigned:${assigned[0].id}`,client);
      await audit(who.id,action,id,{userId:value.userId},client);return {ok:true,message:"Task assigned for the member to accept or decline. No message was sent."};
      });
    }
    return transaction(async client=>{
      await lockOrganizingParents(client,row.data);
      await query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[id],client);
      const current=await record(id,client);assert(current.version===row.version&&scoped(who,current)&&current.status==="published",409,"This organizing opportunity changed or is no longer active.");
      if(action==="confirm-task")for(const parentId of [current.data.eventId,current.data.initiativeId].filter(Boolean)){
        const parent=await record(parentId,client);assert(parent.status==="published",409,"The related opportunity is cancelled or unavailable.");
      }
      const [commit]=await query("SELECT * FROM commitments WHERE record_id=$1 AND user_id=$2 FOR UPDATE",[id,value.userId],client);assert(commit,404,"Participant not found.");
      if(action==="attendance"){
        assert(current.kind==="event"&&commit.status==="going",400,"Only an active RSVP can have confirmed attendance.");
        await query("UPDATE commitments SET attendance=$3,confirmed_by=$4,updated_at=now() WHERE record_id=$1 AND user_id=$2",[id,value.userId,!!value.confirmed,who.id],client);
      }else{
        assert(current.kind==="task"&&commit.status==="submitted",409,"The volunteer must have an active submitted completion before confirmation.");
        await query("UPDATE commitments SET status='confirmed',confirmed_by=$2,updated_at=now() WHERE id=$1 AND status='submitted'",[commit.id,who.id],client);
        await award(value.userId,"volunteer-confirmed",id,who.id,client);
        await notify([value.userId],"tasks",id,`task-confirmed:${commit.id}`,client);
      }
      await audit(who.id,action,id,{userId:value.userId},client);return {ok:true,message:"Organizer confirmation saved."};
    });
  }
  assert(row.status==="published"||["cancel-rsvp","release-task"].includes(action),409,"This opportunity is not accepting commitments.");
  return transaction(async client=>{
    await lockOrganizingParents(client,row.data);
    await query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[id],client);
    const current=await record(id,client);
    assert(current.version===row.version,409,"This opportunity changed. Reload its current details before trying again.");
    assert(current.status==="published"||["cancel-rsvp","release-task"].includes(action),409,"This opportunity is no longer accepting commitments.");
    const [existing]=await query("SELECT * FROM commitments WHERE record_id=$1 AND user_id=$2 FOR UPDATE",[id,who.id],client);
    if(action==="cancel-rsvp") {
      assert(current.kind==="event",400,"This is not an event.");
      if(existing?.status!=="cancelled" && existing) {
        await query("UPDATE commitments SET status='cancelled',updated_at=now() WHERE id=$1",[existing.id],client);
        if(existing.status==="going" && current.status==="published") {
          const [next]=await query("SELECT id,user_id FROM commitments WHERE record_id=$1 AND status='waitlisted' ORDER BY created_at LIMIT 1 FOR UPDATE",[id],client);
          if(next){await query("UPDATE commitments SET status='going',updated_at=now() WHERE id=$1",[next.id],client);await notify([next.user_id],"events",id,`waitlist-promoted:${next.id}`,client);}
        }
      }
      await audit(who.id,action,id,{},client); return {ok:true,message:"RSVP cancelled. Availability has been updated."};
    }
    if(action==="rsvp") {
      assert(current.kind==="event",400,"This is not an event.");
      assert(current.status==="published",409,"This event is cancelled or unavailable.");
      assert(new Date(current.data.startsAt)>new Date(),409,"Registration for this event has closed.");
      assert(typeof value.consent==="boolean",400,"Choose whether organizers may contact you.");
      const schedule={startsAt:current.data.startsAt,endsAt:current.data.endsAt||null,timezone:current.data.timezone||"UTC"};
      if(existing && ["going","waitlisted"].includes(existing.status)) return {ok:true,message:`Your RSVP is already ${existing.status}.`,data:{status:existing.status,...schedule}};
      const [{count}]=await query("SELECT count(*)::int AS count FROM commitments WHERE record_id=$1 AND status='going'",[id],client);
      const status=count<(current.data.capacity||100000)?"going":"waitlisted";
      await query("INSERT INTO commitments(id,record_id,user_id,kind,status,consent) VALUES($1,$2,$3,'event',$4,$5) ON CONFLICT(record_id,user_id) DO UPDATE SET status=$4,consent=$5,attendance=false,created_at=now(),updated_at=now()",[uid(),id,who.id,status,value.consent],client);
      await query("INSERT INTO consent_history(id,subject_id,purpose,granted) VALUES($1,$2,$3,$4)",[uid(),who.id,`organizer-contact:${id}`,value.consent],client);
      await audit(who.id,action,id,{status},client);
      return {ok:true,message:status==="going"?"Your RSVP is saved. Attendance is not yet confirmed. No confirmation email was sent.":"You are on the waitlist. No confirmation email was sent.",data:{status,...schedule}};
    }
    assert(current.kind==="task",400,"This is not a volunteer task.");
    if(action!=="release-task")for(const parentId of [current.data.eventId,current.data.initiativeId].filter(Boolean)){
      const parent=await record(parentId,client);assert(parent.status==="published",409,"The related organizing opportunity is no longer active.");
    }
    if(action==="release-task"){
      assert(existing&&["assigned","claimed","submitted"].includes(existing.status),409,"No releasable task commitment exists.");
      await query("UPDATE commitments SET status='cancelled',updated_at=now() WHERE id=$1",[existing.id],client);
      return {ok:true,message:"Task declined or released."};
    }
    if(action==="claim-task") {
      assert(typeof value.consent==="boolean",400,"Choose contact consent.");
      if(!existing) await query("INSERT INTO commitments(id,record_id,user_id,kind,status,consent) VALUES($1,$2,$3,'task','claimed',$4)",[uid(),id,who.id,value.consent],client);
      else if(["assigned","cancelled"].includes(existing.status))await query("UPDATE commitments SET status='claimed',consent=$2,updated_at=now() WHERE id=$1",[existing.id,value.consent],client);
      await query("INSERT INTO consent_history(id,subject_id,purpose,granted) VALUES($1,$2,$3,$4)",[uid(),who.id,`volunteer-contact:${id}`,value.consent],client);
      return {ok:true,message:"Task commitment saved."};
    }
    assert(action==="complete-task" && existing?.status==="claimed",409,"Claim the task before submitting completion.");
    await query("UPDATE commitments SET status='submitted',updated_at=now() WHERE id=$1",[existing.id],client);
    return {ok:true,message:"Completion submitted. An organizer must confirm your contribution."};
  });
}
