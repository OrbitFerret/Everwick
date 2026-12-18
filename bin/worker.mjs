import {openRuntime,settings} from '../host/runtime.mjs';
import {tick} from '../host/background.mjs';
const host=openRuntime(await settings(process.argv[2]));
try{ console.log(JSON.stringify(await tick(host))); }
finally{host.close();}
