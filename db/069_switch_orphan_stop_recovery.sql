BEGIN;

-- Recover ended Switch sessions whose start/extend was auto-rolled back or cancelled in DB
-- (for reasons other than enforcement_failed / storage_failed) if the console executed late
-- and still reports an active playing/paused session on reconnect.
-- Preserve all existing worker EXECUTE grants on public.switch_update_status(jsonb).
CREATE OR REPLACE FUNCTION public.switch_update_status(p_status jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 b private.switch_binding%rowtype;
 ended_session private.switch_sessions%rowtype;
 pending_op private.switch_operations%rowtype;
 fid uuid;
 bid uuid;
 sid uuid;
 seq bigint;
 sample bigint;
 g integer;
 consumed numeric;
 remaining numeric;
 observed numeric;
 state text;
 session_id_text text;
 source_enabled boolean;
 read_only boolean;
 snap_seq bigint;
 new_seq bigint;
 op_count integer;
 diag jsonb := '{}'::jsonb;
BEGIN
 IF jsonb_typeof(p_status) IS DISTINCT FROM 'object' OR octet_length(p_status::text)>65536 THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 IF p_status->>'binding_id' !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 bid:=(p_status->>'binding_id')::uuid;
 PERFORM private.switch_assert_worker_binding(bid);
 SELECT family_id INTO fid FROM private.switch_binding WHERE binding_id=bid;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_bound'; END IF;
 IF fid IS NOT NULL THEN PERFORM 1 FROM public.families WHERE id=fid FOR UPDATE; END IF;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=bid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_bound'; END IF;
 IF p_status->>'v' IS DISTINCT FROM '1' OR lower(p_status->>'console_id') IS DISTINCT FROM b.console_id OR p_status->>'binding_id' IS DISTINCT FROM b.binding_id::text
  OR p_status->>'boot_id' !~ '^[0-9a-fA-F-]{36}$' OR jsonb_typeof(p_status->'sample_sequence') IS DISTINCT FROM 'number'
  OR jsonb_typeof(p_status->'observed_at') IS DISTINCT FROM 'number' OR jsonb_typeof(p_status->'granted_seconds') IS DISTINCT FROM 'number'
  OR jsonb_typeof(p_status->'clock_trusted') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p_status->'native_verified') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(p_status->'consumed_ns') IS DISTINCT FROM 'string' OR jsonb_typeof(p_status->'remaining_ns') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 sample:=(p_status->>'sample_sequence')::bigint; observed:=(p_status->>'observed_at')::numeric; g:=(p_status->>'granted_seconds')::integer;
 IF sample<0 OR observed<extract(epoch FROM clock_timestamp())-60 OR observed>extract(epoch FROM clock_timestamp())+60 OR g<0 OR g>10800
  OR p_status->>'consumed_ns' !~ '^[0-9]+$' OR p_status->>'remaining_ns' !~ '^[0-9]+$' THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 consumed:=(p_status->>'consumed_ns')::numeric; remaining:=(p_status->>'remaining_ns')::numeric;
 IF consumed<0 OR remaining<0 OR consumed+remaining<>g::numeric*1000000000 THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 IF b.status_snapshot->>'boot_id'=p_status->>'boot_id'
  AND (b.status_snapshot->>'sample_sequence')::bigint=sample
  AND b.status_snapshot @> p_status THEN RETURN; END IF;
 IF b.status_snapshot->>'boot_id' IS NOT DISTINCT FROM p_status->>'boot_id'
  AND coalesce((b.status_snapshot->>'sample_sequence')::bigint,-1)>=sample THEN RAISE EXCEPTION 'invalid_switch_status'; END IF;
 state:=p_status->>'session_state'; session_id_text:=coalesce(p_status->>'session_id','');
 IF state NOT IN ('none','playing','paused','exhausted','ended','unknown','sleeping')
  OR (session_id_text<>'' AND session_id_text !~ '^[0-9a-fA-F-]{36}$')
  OR (state='sleeping' AND (session_id_text<>'' OR g<>0 OR consumed<>0 OR remaining<>0)) THEN
  RAISE EXCEPTION 'invalid_switch_status';
 END IF;
 IF session_id_text<>'' THEN
  sid:=session_id_text::uuid;
  IF NOT EXISTS(SELECT 1 FROM private.switch_sessions WHERE id=sid AND family_id=b.family_id AND device_id=b.device_id AND binding_id=b.binding_id)
   AND NOT EXISTS(SELECT 1 FROM private.switch_test_hold t
    WHERE t.request_id=sid AND t.family_id=b.family_id AND t.device_id=b.device_id
    AND t.binding_id=b.binding_id AND t.console_id=b.console_id
    AND t.phase IN ('active','resolved')
    AND g = t.seconds
    AND coalesce((p_status->>'sequence')::bigint, 0) >= t.sequence)
   THEN RAISE EXCEPTION 'unknown_switch_session'; END IF;
 END IF;
 snap_seq:=coalesce((p_status->>'sequence')::bigint,0);
 source_enabled:=coalesce((p_status->>'source_enabled')::boolean,true); read_only:=coalesce((p_status->>'read_only')::boolean,false);
 IF jsonb_typeof(p_status->'native_temporary_override')='boolean' THEN
  diag:=diag||jsonb_build_object('native_temporary_override',(p_status->'native_temporary_override')::boolean);
 END IF;
 IF jsonb_typeof(p_status->'native_enabled')='boolean' THEN
  diag:=diag||jsonb_build_object('native_enabled',(p_status->'native_enabled')::boolean);
 END IF;
 IF jsonb_typeof(p_status->'native_restricted')='boolean' THEN
  diag:=diag||jsonb_build_object('native_restricted',(p_status->'native_restricted')::boolean);
 END IF;
 IF jsonb_typeof(p_status->'native_read_result')='number'
  AND (p_status->>'native_read_result')::numeric=trunc((p_status->>'native_read_result')::numeric) THEN
  diag:=diag||jsonb_build_object('native_read_result',(p_status->>'native_read_result')::bigint);
 END IF;
 UPDATE private.switch_binding SET status_snapshot=jsonb_build_object(
   'v',1,'console_id',b.console_id,'binding_id',b.binding_id,'boot_id',p_status->>'boot_id',
   'sample_sequence',sample,'observed_at',observed,'session_id',session_id_text,'session_state',state,
   'granted_seconds',g,'consumed_ns',p_status->>'consumed_ns','remaining_ns',p_status->>'remaining_ns',
   'consumed_seconds',ceil(consumed/1000000000.0)::integer,'remaining_seconds',ceil(remaining/1000000000.0)::integer,
   'clock_trusted',(p_status->>'clock_trusted')::boolean,'native_verified',(p_status->>'native_verified')::boolean,
   'sequence',snap_seq,'reason',coalesce(p_status->>'reason',''),'source_enabled',source_enabled,'read_only',read_only
  )||diag,
  status_checked_at=clock_timestamp()
 WHERE binding_id=b.binding_id;

 IF b.enabled AND b.family_id IS NOT NULL AND session_id_text<>'' AND state IN ('exhausted','paused','playing') THEN
  SELECT * INTO ended_session FROM private.switch_sessions es
  WHERE es.id=sid AND es.family_id=b.family_id AND es.binding_id=b.binding_id AND es.state='ended'
  FOR UPDATE;
  IF FOUND AND (
    state='exhausted'
    OR (state='paused' AND remaining=0)
    OR (coalesce(ended_session.remote->>'auto_rolled_back','')='true'
        AND coalesce(ended_session.remote->>'reason','') NOT IN ('enforcement_failed','storage_failed')
        AND coalesce(ended_session.remote->>'rollback_reason','') NOT IN ('enforcement_failed','storage_failed')
        AND coalesce(ended_session.remote->>'last_rollback_reason','') NOT IN ('enforcement_failed','storage_failed'))
   ) AND NOT EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=ended_session.id AND NOT o.resolved) THEN
   SELECT count(*) INTO op_count FROM private.switch_operations o WHERE o.binding_id=b.binding_id AND NOT o.resolved;
   IF op_count=0 THEN
    new_seq:=greatest(b.next_sequence,snap_seq)+1;
    UPDATE private.switch_binding SET next_sequence=new_seq WHERE binding_id=b.binding_id;
    INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
     VALUES(extensions.gen_random_uuid(),ended_session.id,b.family_id,'stop',0,0,new_seq,b.console_id,b.binding_id,jsonb_build_object('auto_cleanup_ended_exhausted',true,'id',ended_session.id));
   ELSIF op_count=1 THEN
    SELECT * INTO pending_op FROM private.switch_operations o WHERE o.binding_id=b.binding_id AND NOT o.resolved FOR UPDATE;
    IF FOUND AND pending_op.action='start' AND pending_op.command IS NULL AND pending_op.sequence>snap_seq AND pending_op.sequence=b.next_sequence THEN
     seq:=pending_op.sequence;
     UPDATE private.switch_binding SET next_sequence=seq+1 WHERE binding_id=b.binding_id;
     UPDATE private.switch_operations o SET sequence=seq+1,next_attempt_at=clock_timestamp() WHERE o.request_id=pending_op.request_id AND o.binding_id=b.binding_id;
     INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
      VALUES(extensions.gen_random_uuid(),ended_session.id,b.family_id,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('auto_cleanup_ended_exhausted',true,'id',ended_session.id));
    END IF;
   END IF;
  END IF;
 END IF;
END $function$;

COMMIT;
