-- Synthetic only. Run once in a disposable project after 01, 02 and 04.
do $$
declare subject uuid:=gen_random_uuid(); pid uuid; draft jsonb;
begin
 insert into ew_memory.memory_profiles(name,owner_id) values ('Driftwood',subject) returning id into pid;
 insert into ew_memory.memories(profile_id,canonical_key,memory_type,title,content,stability,visibility,metadata)
 values (pid,'workshop','root','Workshop','Tali and Rin share a boat repair workshop.',
 'permanent','inject_always','{"status":"reviewed","needs_review":false}');
 draft:=ew_memory.stage(subject,'keel.1','signal','木工课','塔梨最近把木工课改在周六。',
   '本人确认最近调整了时间','normal','user_note');
 perform ew_memory.decide(pid,(draft->>'id')::uuid,1,'reviewed','Checked against the timetable');
 perform ew_memory.stage(subject,'keel.2','fragment','帆布','小汀把旧帆补成了遮阳棚。','检查日期','normal');
 raise notice 'Window %',ew_memory.window_for(subject);
end $$;
