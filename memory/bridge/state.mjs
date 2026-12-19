import {createHash} from "node:crypto";
export async function createBridge(db, principals, resolveLocal, now = Date.now) {
  // Model the existing singleton with a tagged source, never a second active pointer.
  /* Schema installed by 03-handoff.sql. */

  return async function operate(credential, action, args = {}) {
    const principal = principals.get(credential);
    if (!principal || !principal.profile || !["hosted","official"].includes(principal.endpoint) || !Array.isArray(principal.actions) || !principal.actions.includes(action)) throw Error("forbidden");
    const {profile, endpoint} = principal;
    const target = endpoint === "hosted" ? "official" : "hosted";
    return db.transaction(async tx => {
      await tx.query("select pg_advisory_xact_lock(hashtext($1))",[profile]);
      const head = (await tx.query("select * from ew_memory.handoff_state where profile_id=$1 for update",[profile])).rows[0];
      const revision = head?.revision ?? 0;
      const time = now();
      if (action === "status") return {revision};
      if (action !== "read" && args.revision !== revision) throw Error("stale");
      if (action === "publish") {
        const snapshot = endpoint==="official" && typeof args.snapshot==="string" ? args.snapshot : null;
        if(endpoint==="official"&&snapshot===null)throw Error("snapshot");
        if (snapshot!==null) {
          if (!snapshot.trim() || [...snapshot].length>360) throw Error("unbounded");
          const hash=createHash("sha256").update(snapshot).digest("hex");
          args={sourceId:hash,version:hash};
        }
        const source = snapshot===null ? await resolveLocal(profile,endpoint,args.sourceId,args.version)
          : {authorized:true,active:true,shareable:true,time,version:args.version};
        if (!source?.authorized || !source.active || !source.shareable ||
            !Number.isSafeInteger(source.time) || source.time > time ||
            source.time + 86400000 <= time || source.version !== args.version) throw Error("ineligible");
        if (head && head.state === "available" && head.expires_at > time && endpoint !== head.origin)
          throw Error("decide pending handoff first");
        if (head && Number(head.expires_at) >= source.time + 86400000) throw Error("older source");
        const claim = await tx.query(`insert into ew_memory.handoff_publications values($1,$2,$3,$4)
          on conflict do nothing returning 1`,[profile,endpoint,args.sourceId,args.version]);
        if (!claim.rows.length) throw Error("duplicate");
        await tx.query(`insert into ew_memory.handoff_state values($1,$2,$3,$4,$5,$6,$7,$8,'available',$9)
          on conflict(profile_id) do update set revision=excluded.revision,origin=excluded.origin,
          destination=excluded.destination,source_id=excluded.source_id,source_version=excluded.source_version,
          updated_at=excluded.updated_at,expires_at=excluded.expires_at,state='available',snapshot=excluded.snapshot`,
          [profile,revision+1,endpoint,target,args.sourceId,args.version,time,source.time+86400000,snapshot]);
        return {revision:revision+1,state:"available"};
      }
      if (!head) return {revision:0,state:"empty"};
      const transition = async state => {
        await tx.query(`update ew_memory.handoff_state set state=$2,revision=revision+1,updated_at=$3,snapshot=null where profile_id=$1`,
          [profile,state,time]);
        return {revision:revision+1,state};
      };
      if (action === "revoke") {
        if (endpoint !== head.origin) throw Error("forbidden");
        if (head.state === "revoked") return {revision,state:head.state};
        return transition("revoked");
      }
      if (endpoint !== head.destination) throw Error("forbidden");
      if (head.state !== "available") return {revision,state:head.state};
      if (time >= head.expires_at) return action==="read"?{revision,state:"expired"}:transition("expired");
      if (action === "ignore") return transition("ignored");
      const source = head.snapshot===null ? await resolveLocal(profile,head.origin,head.source_id,head.source_version)
        : {active:true,authorized:true,shareable:true,time:Number(head.updated_at),version:head.source_version,excerpt:head.snapshot};
      if (!source?.active || !source.authorized || !source.shareable || source.version !== head.source_version ||
          source.time+86400000 !== Number(head.expires_at)) return action==="read"?{revision,state:"invalid"}:transition("invalid");
      if (action === "read") return {revision,from:head.origin,to:head.destination,updatedAt:Number(head.updated_at),
        expiresAt:Number(head.expires_at),state:head.state,version:head.source_version,
        verification:head.origin==="official"?"explicit_snapshot_only":"active_version"};
      if (action !== "resume") throw Error("invalid action");
      if (!source.excerpt?.trim() || [...source.excerpt].length>360) throw Error("unbounded");
      return {...await transition("consumed"),excerpt:source.excerpt};
    });
  };
}
