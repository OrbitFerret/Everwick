// Copy outside the checkout. Executable, operator-controlled configuration only.
import {homedir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
const e=process.env;
const dir=join(homedir(),'.everwick');
export default {
  dir,account:'local',rooms:['main','study'],revision:'first',
  keyHex:e.EVERWICK_KEY,token:e.EVERWICK_TOKEN,
  authorize:kind=>!existsSync(join(dir,'pause-'+kind)),
  enabled:e.EVERWICK_CHAT==='yes',allowProcess:e.EVERWICK_PROCESS==='yes',
  baseURL:e.EVERWICK_BASE,model:e.EVERWICK_MODEL,effort:e.EVERWICK_EFFORT,secret:e.EVERWICK_SECRET,
  rates:e.EVERWICK_RATES?JSON.parse(e.EVERWICK_RATES):null,
  budget:{day:Number(e.EVERWICK_DAY??0),month:Number(e.EVERWICK_MONTH??0)},
  instructions:'Answer the user directly. Indicate uncertainty when evidence is insufficient.',
  bootstrap:'Use a consistent style across rooms. Keep unrelated conversations separate.',
  anchor:'My standing preference is to keep estimates separate from observations.',
  cache:'implicit',photos:false,handoff:false,
  background:{policy:{enabled:false}}
};
