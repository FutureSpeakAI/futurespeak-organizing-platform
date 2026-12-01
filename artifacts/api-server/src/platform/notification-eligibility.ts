import type {PoolClient} from "pg";
import type {Actor} from "./auth";
import {query} from "./database";
import {visibilitySql} from "./content";

/** Email has no interactive staff-session proof. Never infer it from a role. */
export async function notificationRecipient(userId:string,cadence:string,type:string,expectedEmail?:string,notificationId?:string,client?:PoolClient){
  if(type!=="digest"&&!notificationId)return null; // Legacy unbound mail cannot be reauthorized.
  const values:any[]=[userId,cadence,type,expectedEmail||null,notificationId||null];
  const visibility=visibilitySql({id:userId,roles:["member"],mfaVerified:false} as Actor,values);
  const [recipient]=await query(`SELECT u.email FROM "user" u JOIN membership m ON m.user_id=u.id
    WHERE u.id=$1 AND u."emailVerified"=true AND m.status='active'
    AND($4::text IS NULL OR u.email=$4) AND m.preferences->>'email'='true'
    AND coalesce(m.preferences->>'cadence','immediate')=$2
    AND EXISTS(SELECT 1 FROM notifications n JOIN content c ON c.id=n.record_id LEFT JOIN content p ON p.id=c.parent
      WHERE n.user_id=u.id AND n.read_at IS NULL AND($5::text IS NULL OR n.id=$5)
      AND($3='digest' OR n.type=$3) AND coalesce((m.preferences->>n.type)::boolean,true)
      AND ${visibility}
      AND NOT EXISTS(SELECT 1 FROM interactions i WHERE i.user_id=u.id
        AND((i.type='mute' AND i.record_id IN(c.id,c.parent)) OR(i.type='block' AND i.record_id=c.author_id))))`,values,client);
  return recipient||null;
}
