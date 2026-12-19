import {manualSession} from './session.mjs';
import {runFocusedSession} from './dream-focused.mjs';
import {inventory} from './inventory.mjs';

// No default transport. The caller owns the lease, authorization revision and durable accounting.
export async function dream(options, respond){
  const {profile,stage,run,upper,revision,scopes,restore,alive}=options;
  const session=await manualSession({profile,stage,run,upper,revision,scopes,restore,alive,...inventory(options)});
  if(!session)return null;
  const result=await runFocusedSession({profile,stage,subjective:true,
    preset:stage==='deep'?'deepHigh':undefined},session,respond);
  await session.validate();
  return result;
}
