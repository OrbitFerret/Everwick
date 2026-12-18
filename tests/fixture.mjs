import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {openRuntime} from '../host/runtime.mjs';
import {chat} from '../host/chat.mjs';

export const rates={input:5,read:0.5,short:6.25,long:12.5,output:30};
export const usage={input_tokens:120,output_tokens:20,total_tokens:140,
  input_tokens_details:{cached_tokens:64,cache_write_tokens:0},output_tokens_details:{reasoning_tokens:9}};
export const message=text=>({type:'message',role:'assistant',content:[{type:'output_text',text}]});
export const call=(name,args,id='call')=>({type:'function_call',name,call_id:id,arguments:JSON.stringify(args)});
export const ok=(output=[message('accepted')],counts=usage)=>({status:'completed',output,usage:counts});
export const transport=fn=>async(url,opts)=>{
  if(!url.startsWith('http://127.0.0.1:1/'))throw Error('network disabled');
  return Response.json(await fn(await new Response(opts.body).json(),url));
};
export function fixture(t,override={},fn=()=>ok()){
  let now=Date.UTC(2024,1,10),seq=0;
  const dir=mkdtempSync(join(tmpdir(),'everwick-'));
  const cfg={account:'operator',dir,keyHex:randomBytes(32).toString('hex'),token:randomBytes(32).toString('hex'),
    enabled:true,allowProcess:true,model:'synthetic',effort:'high',baseURL:'http://127.0.0.1:1/v1',
    instructions:'Be accurate',bootstrap:'Two rooms',anchor:'Metric units',revision:'one',rooms:['a','b'],
    authorize:()=>true,budget:{day:5000000,month:6000000},rates,...override};
  const open=()=>openRuntime(cfg,{clock:()=>now,send:transport(fn)});
  let host=open();
  t.after(()=>{host.close();rmSync(dir,{recursive:true,force:true});});
  return {cfg,get host(){return host;},advance:ms=>now+=ms,reopen:()=>{host.close();host=open();},
    ask:(extra={})=>chat(host,{room:'a',id:'question_num_'+(++seq),question:'sample '+seq,...extra})};
}
