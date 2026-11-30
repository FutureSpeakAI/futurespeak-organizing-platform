/** Loopback-only SMTP capture adapter. It never relays mail to any recipient. */
import {createServer} from "node:net";
export async function createTestMailbox(){
  const messages=[];const sockets=new Set();let uncertainNext=false;
  const server=createServer(socket=>{
    sockets.add(socket);socket.on("close",()=>sockets.delete(socket));socket.on("error",()=>{});
    let buffer="",data=false,body="";socket.write("220 local-verification ESMTP\r\n");
    socket.on("data",chunk=>{
      buffer+=chunk.toString("utf8");
      while(buffer.includes("\n")){
        const index=buffer.indexOf("\n");const line=buffer.slice(0,index).replace(/\r$/,"");buffer=buffer.slice(index+1);
        if(data){
          if(line==="."){messages.push(body);body="";data=false;if(uncertainNext){uncertainNext=false;socket.destroy();return;}socket.write("250 2.0.0 accepted by local capture only\r\n");}
          else body+=line.replace(/^\.\./,".")+"\r\n";
        }else if(/^EHLO|^HELO/i.test(line))socket.write("250-local-verification\r\n250 SIZE 1000000\r\n");
        else if(/^MAIL FROM:/i.test(line))socket.write("250 2.1.0 sender accepted\r\n");
        else if(/^RCPT TO:/i.test(line))socket.write(/@[^> ]*example\.invalid[> ]?$/i.test(line)?"250 2.1.5 local test recipient\r\n":"550 Only reserved example.invalid test recipients are accepted\r\n");
        else if(/^DATA$/i.test(line)){data=true;body="";socket.write("354 Finish with a single dot\r\n");}
        else if(/^QUIT$/i.test(line)){socket.end("221 local capture closed\r\n");}
        else socket.write("250 OK\r\n");
      }
    });
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const address=server.address();
  return {messages,url:`smtp://127.0.0.1:${address.port}`,makeNextAcceptanceUncertain:()=>{uncertainNext=true;},close:async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}};
}
export function messageLinks(message){
  const text=message.replace(/=\r?\n/g,"").replace(/=([0-9A-F]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  return text.match(/https?:\/\/[^\s<>"]+/g)||[];
}
