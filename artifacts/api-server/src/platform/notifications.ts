import type {PoolClient} from "pg";
import {query,uid} from "./database";
import {queueMail} from "./mail";
import {origin} from "./config";
export async function notify(userIds:string[],type:"replies"|"events"|"tasks",recordId:string,eventKey:string,client?:PoolClient){
  for(const userId of new Set(userIds.filter(Boolean))){
    const inserted=await query(`INSERT INTO notifications(id,user_id,record_id,type,event_key)
    SELECT $1,user_id,$2,$3,$4 FROM membership WHERE user_id=$5 AND status='active' AND coalesce((preferences->>$3)::boolean,true)
    ON CONFLICT(user_id,event_key) DO NOTHING RETURNING id`,[uid(),recordId,type,eventKey,userId],client);
    if(inserted.length&&process.env.SMTP_URL){
      const [recipient]=await query('SELECT u.email FROM "user" u JOIN membership m ON m.user_id=u.id WHERE u.id=$1 AND u."emailVerified"=true AND coalesce((m.preferences->>\'email\')::boolean,false)=true',[userId],client);
      if(recipient)await queueMail(recipient.email,"Community account notification",`You have a new ${type} notification. Sign in to review it: ${origin}/account\nPrivate content and participant details are not included in this message.`,"notification",`notification:${inserted[0].id}`,client,{notificationUserId:userId,notificationType:type});
    }
  }
}
