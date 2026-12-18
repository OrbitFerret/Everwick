import {openRuntime,settings} from '../host/runtime.mjs';
import {api} from '../host/api.mjs';
const cfg=await settings(process.argv[2]);
const host=openRuntime(cfg);
const server=api(host);
server.on('close',host.close);
server.listen(cfg.port??8787,'127.0.0.1',()=>console.log('Everwick on loopback port',server.address().port));
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close());
