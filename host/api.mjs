import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {chat} from './chat.mjs';
import {check,identifier} from './storage.mjs';

export function api(host){
  const {cfg,store}=host;
  check(typeof cfg.token==='string'&&cfg.token.length>=32,'token_required');
  const token=Buffer.from('Bearer '+cfg.token);
  const server=createServer(async(req,res)=>{
    const send=(code,value)=>{
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(value));
    };
    try{
      const auth=Buffer.from(req.headers.authorization??'');
      if(req.headers.host!=='127.0.0.1:'+server.address().port||req.headers.origin!==undefined||
         auth.length!==token.length||!timingSafeEqual(auth,token))return send(403,{error:'denied'});
      if(req.url==='/health'&&req.method==='GET')return send(200,{enabled:cfg.enabled===true&&cfg.allowProcess===true&&host.authorized()});
      check(host.authorized()&&req.method==='POST'&&req.headers['content-type']?.split(';')[0]==='application/json','denied');
      const chunks=[];let n=0;
      for await(const part of req){n+=part.length;check(n<=29*1024*1024);chunks.push(part);}
      const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const allowed=x=>identifier(x)&&cfg.rooms.includes(x);
      check(host.authorized()&&allowed(b.room),'denied');
      switch(req.url){
        case '/chat':return send(200,await chat(host,b));
        case '/receipt':{
          check(identifier(b.id));
          const st=store.status(b.id);
          check(st?.room===b.room,'missing');
          return send(200,{...st,usage:store.receipt(b.id)});
        }
        case '/history':{
          const t=cfg.handoff&&store.current(b.room);
          return send(200,{history:store.history(b.room),inbox:store.inbox(b.room),
            transfer:t&&allowed(t.origin)?{...t,available:!!store.link(b.room)}:null});
        }
        case '/handoff':
          check(cfg.handoff===true&&allowed(b.origin),'denied');
          return send(200,store.transfer({...b,target:b.room}));
        default:return send(404,{error:'missing'});
      }
    }catch(e){
      const known=['missing','denied','busy','disabled','unconfirmed','budget','conflict','id_conflict','obsolete','context_limit',
        'tool_limit','invalid_request','revoked','incomplete','bad_image','photo_denied','invalid_watermark','tool_denied'];
      const safe=known.includes(e.message);
      send(safe?409:502,{error:safe?e.message:'check_receipt_before_retry'});
    }
  });
  server.requestTimeout=60000;
  return server;
}
