// Offline only. Keep every reservation, even if the process died before sending.
import {settings,openRuntime} from '../host/runtime.mjs';
import {readdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
const host=openRuntime(await settings(process.argv[2]));
try {
  const markers=readdirSync(host.dir).filter(n=>/^active-[a-f0-9-]{36}$/.test(n));
  const open=host.cfg.rooms.flatMap(room=>host.store.unfinished(room));
  if(process.argv[3]==='--quarantine-offline'){
    for(const {id,status} of open)if(status==='open')host.store.fail(id);
    if(host.store.idle())for(const marker of markers)unlinkSync(join(host.dir,marker));
  }
  console.log(JSON.stringify({before:open,markersBefore:markers.length,idle:host.store.idle()}));
}finally{host.close();}
