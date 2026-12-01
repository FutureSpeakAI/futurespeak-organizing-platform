import type {PoolClient} from "pg";
import {query,uid} from "./database";
import {queueMail} from "./mail";
import {origin} from "./config";
export async function notify(userIds:string[],type:"replies"|"events"|"tasks"|"issues",recordId:string,eventKey:string,client?:PoolClient){
  for(const userId of new Set(userIds.filter(Boolean))){
    const inserted=await query(`INSERT INTO notifications(id,user_id,record_id,type,event_key)
    SELECT $1,user_id,$2,$3,$4 FROM membership WHERE user_id=$5 AND status='active' AND coalesce((preferences->>$3)::boolean,true)
    AND NOT EXISTS(SELECT 1 FROM interactions i JOIN content c ON c.id=$2 WHERE i.user_id=$5 AND((i.type='block' AND i.record_id=c.author_id) OR(i.type='mute' AND i.record_id IN(c.id,c.parent))))
    ON CONFLICT(user_id,event_key) DO NOTHING RETURNING id`,[uid(),recordId,type,eventKey,userId],client);
    if(inserted.length&&process.env.SMTP_URL){
      const [recipient]=await query('SELECT u.email,m.preferences FROM "user" u JOIN membership m ON m.user_id=u.id WHERE u.id=$1 AND u."emailVerified"=true AND coalesce((m.preferences->>\'email\')::boolean,false)=true',[userId],client);
      const cadence=recipient?.preferences.cadence||"immediate";
      if(recipient&&cadence==="immediate")await queueMail(recipient.email,"Community account notification",`You have a new ${type} notification. Sign in to review it: ${origin}/account\nPrivate content and participant details are not included in this message.`,"notification",`notification:${inserted[0].id}`,client,{notificationUserId:userId,notificationId:inserted[0].id,notificationType:type,notificationCadence:"immediate"});
      else if(recipient&&["daily","weekly"].includes(cadence)){
        const interval=cadence==="weekly"?7:1;
        const bucket=Math.floor(Date.now()/(interval*86400000));
        await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'notification-digest',$2,$3,now()+make_interval(days=>$4)) ON CONFLICT(type,record_id) DO NOTHING",[uid(),`${userId}:${cadence}:${bucket}`,JSON.stringify({userId,cadence}),interval],client);
      }
    }
  }
}
