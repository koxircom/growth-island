BEGIN;

-- Ensure Switch console active slots (record.active) are always released via GI_ALLOC_STOP
-- before a subsequent start, and recover any already-ended DB session still active/exhausted on console.

-- 1) When a parent_free session reaches exhausted, keep it active in DB and enqueue a stop command
-- so the console actually clears record.active instead of rejecting subsequent starts with busy.
-- Preserve all existing worker EXECUTE grants on switch_resolve_session (do not REVOKE ALL).
CREATE OR REPLACE FUNCTION public.switch_resolve_session(p_session_id uuid, p_session jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 s private.switch_sessions%rowtype;
 b private.switch_binding%rowtype;
 stored jsonb;
 state text;
 g integer;
 consumed numeric;
 remaining numeric;
 ns integer;
 refund integer;
 seq bigint;
BEGIN
 SELECT * INTO s FROM private.switch_sessions WHERE id=p_session_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_switch_session'; END IF;
 PERFORM private.switch_assert_worker_binding(s.binding_id);
 PERFORM 1 FROM public.families WHERE id=s.family_id FOR UPDATE;
 SELECT * INTO s FROM private.switch_sessions WHERE id=p_session_id FOR UPDATE;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=s.binding_id FOR UPDATE;
 IF NOT FOUND OR b.family_id IS DISTINCT FROM s.family_id OR b.device_id IS DISTINCT FROM s.device_id THEN RAISE EXCEPTION 'switch_binding_required'; END IF;
 IF jsonb_typeof(p_session) IS DISTINCT FROM 'object' OR p_session->>'v' IS DISTINCT FROM '1'
  OR p_session->>'console_id' IS DISTINCT FROM b.console_id OR p_session->>'binding_id' IS DISTINCT FROM s.binding_id::text
  OR p_session->>'session_id' IS DISTINCT FROM s.id::text THEN RAISE EXCEPTION 'invalid_switch_session'; END IF;
 IF s.state='ended' THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM private.switch_operations WHERE usage_id=p_session_id AND NOT resolved) THEN RETURN; END IF;
 IF (p_session->>'granted_seconds') !~ '^[0-9]+$'
  OR (p_session->>'consumed_ns') !~ '^[0-9]+$' OR (p_session->>'remaining_ns') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'invalid_switch_session'; END IF;
 state:=p_session->>'session_state';
 IF state NOT IN ('playing','paused','ended','exhausted','unknown') THEN RAISE EXCEPTION 'invalid_switch_session'; END IF;
 g:=(p_session->>'granted_seconds')::integer; consumed:=(p_session->>'consumed_ns')::numeric; remaining:=(p_session->>'remaining_ns')::numeric;
 IF g<>s.granted_seconds OR consumed<0 OR remaining<0 OR consumed+remaining<>g::numeric*1000000000 OR consumed<s.consumed_ns THEN RAISE EXCEPTION 'invalid_switch_conservation'; END IF;
 ns:=ceil(consumed/1000000000.0)::integer;
 stored:=p_session || jsonb_build_object('consumed_seconds',ns,'remaining_seconds',ceil(remaining/1000000000.0)::integer);
 IF state='ended' THEN
  refund:=g-ns;
  IF refund>0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(s.family_id,s.child_id,s.device_id,refund,'refund',s.id) ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  UPDATE private.switch_sessions SET state='ended',consumed_ns=consumed,consumed_seconds=ns,remote=stored,ended_at=coalesce(ended_at,clock_timestamp()) WHERE id=s.id AND binding_id=s.binding_id;
 ELSIF state='exhausted' THEN
  IF remaining<>0 THEN RAISE EXCEPTION 'invalid_switch_exhaustion'; END IF;
  UPDATE private.switch_sessions SET state='active',consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=s.binding_id;
  IF coalesce(s.parent_free,false)
   AND NOT EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved) THEN
   seq:=greatest(b.next_sequence,coalesce((b.status_snapshot->>'sequence')::bigint,0))+1;
   UPDATE private.switch_binding SET next_sequence=seq WHERE binding_id=b.binding_id;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(extensions.gen_random_uuid(),s.id,s.family_id,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('auto_close_exhausted_parent_free',true,'id',s.id));
  END IF;
 ELSE
  UPDATE private.switch_sessions SET state='active',consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=s.binding_id;
 END IF;
END $function$;

-- 2) parent_switch_close must always enqueue stop unless the console already confirmed ended/none.
CREATE OR REPLACE FUNCTION public.parent_switch_close(p_parent_token text, p_binding_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 f uuid; h text; seq bigint;
 console_already_ended boolean := false;
 prior private.mutation_requests%rowtype;
 b private.switch_binding%rowtype;
 s private.switch_sessions%rowtype;
 pending_op private.switch_operations%rowtype;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request_id'; END IF;
 PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
 h:=encode(extensions.digest(jsonb_build_object('binding_id',p_binding_id)::text,'sha256'),'hex');
 SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
 IF FOUND THEN
  IF prior.action<>'parent_switch_close' OR prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN public.get_switch_operations(p_parent_token);
 END IF;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding_id AND family_id=f FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
 SELECT * INTO s FROM private.switch_sessions WHERE binding_id=b.binding_id AND family_id=f AND state<>'ended' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'switch_not_active'; END IF;
 console_already_ended := b.status_checked_at IS NOT NULL
  AND b.status_checked_at >= clock_timestamp()-interval '30 seconds'
  AND (
   coalesce(b.status_snapshot->>'session_id','') <> s.id::text
   OR coalesce(b.status_snapshot->>'session_state','') IN ('ended','none')
  );
 SELECT * INTO pending_op FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF pending_op.command IS NOT NULL THEN RAISE EXCEPTION 'switch_operation_pending'; END IF;
  IF pending_op.action='stop' THEN
   INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_close',h);
   INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_close',s.id);
   RETURN public.get_switch_operations(p_parent_token);
  END IF;
  UPDATE private.switch_operations
   SET resolved=true,phase='expired',result=jsonb_build_object('cancelled_by','parent','reason','parent_cancelled_before_dispatch')
   WHERE request_id=pending_op.request_id AND binding_id=b.binding_id;
  IF pending_op.action IN ('start','extend') AND pending_op.seconds_delta > 0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id)
    VALUES(f,s.child_id,s.device_id,pending_op.seconds_delta,'refund',pending_op.request_id)
    ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  IF pending_op.action='start' OR s.state='pending' OR console_already_ended THEN
   UPDATE private.switch_sessions
    SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
        remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason',CASE WHEN console_already_ended THEN 'parent_closed_exhausted' ELSE 'parent_cancelled_before_dispatch' END)
    WHERE id=s.id AND binding_id=b.binding_id;
  ELSIF s.state='active' THEN
   -- Active session had an unsent extend op: cancel + refund extend, AND enqueue stop in one click.
   UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
  END IF;
 ELSE
  IF s.state<>'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
  IF console_already_ended THEN
   UPDATE private.switch_sessions
    SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
        remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason','parent_closed_exhausted')
    WHERE id=s.id AND binding_id=b.binding_id;
  ELSE
   UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
  END IF;
 END IF;
 INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_close',h);
 INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_close',s.id);
 RETURN public.get_switch_operations(p_parent_token);
END $function$;

REVOKE ALL ON FUNCTION public.parent_switch_close(text,uuid,uuid) FROM PUBLIC,anon,growth_app;
GRANT EXECUTE ON FUNCTION public.parent_switch_close(text,uuid,uuid) TO authenticated;

-- 3) Guard switch_resolve_operation against double-refunding if a cleanup stop resolves an already-ended session.
-- Preserve all existing worker EXECUTE grants on switch_resolve_operation (do not REVOKE ALL).
CREATE OR REPLACE FUNCTION public.switch_resolve_operation(p_request_id uuid, p_result jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 o private.switch_operations%rowtype; s private.switch_sessions%rowtype; b private.switch_binding%rowtype; stored jsonb;
 phase text; state text; g integer; consumed numeric; remaining numeric; previous numeric; refund integer; ns integer;
BEGIN
 SELECT * INTO o FROM private.switch_operations WHERE request_id=p_request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_switch_operation'; END IF;
 PERFORM private.switch_assert_worker_binding(o.binding_id);
 PERFORM 1 FROM public.families WHERE id=o.family_id FOR UPDATE;
 SELECT * INTO o FROM private.switch_operations WHERE request_id=p_request_id FOR UPDATE;
 IF o.resolved THEN RETURN; END IF;
 SELECT * INTO s FROM private.switch_sessions WHERE id=o.usage_id AND family_id=o.family_id FOR UPDATE;
 IF NOT FOUND OR s.binding_id IS DISTINCT FROM o.binding_id THEN RAISE EXCEPTION 'unknown_switch_session'; END IF;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=o.binding_id;
 IF NOT FOUND OR b.family_id IS DISTINCT FROM o.family_id OR b.binding_id IS DISTINCT FROM o.binding_id OR b.console_id IS DISTINCT FROM o.console_id THEN RAISE EXCEPTION 'switch_binding_required'; END IF;
 IF jsonb_typeof(p_result) IS DISTINCT FROM 'object' OR p_result->>'v' IS DISTINCT FROM '1'
  OR p_result->>'action' IS DISTINCT FROM o.action OR p_result->>'console_id' IS DISTINCT FROM o.console_id
  OR p_result->>'binding_id' IS DISTINCT FROM o.binding_id::text OR p_result->>'request_id' IS DISTINCT FROM o.request_id::text
  OR p_result->>'session_id' IS DISTINCT FROM o.usage_id::text OR p_result->>'request_hash' IS DISTINCT FROM o.command_hash
  OR (p_result->>'sequence')::bigint IS DISTINCT FROM o.sequence THEN RAISE EXCEPTION 'invalid_switch_result'; END IF;
 phase:=p_result->>'phase'; state:=p_result->>'session_state';
 IF phase NOT IN ('prepared','applied','rejected','expired','unknown') OR state NOT IN ('none','playing','paused','exhausted','ended','unknown') THEN RAISE EXCEPTION 'invalid_switch_result'; END IF;
 IF (p_result->>'granted_seconds') !~ '^[0-9]+$' OR (p_result->>'consumed_ns') !~ '^[0-9]+$' OR (p_result->>'remaining_ns') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'invalid_switch_result'; END IF;
 g:=(p_result->>'granted_seconds')::integer; consumed:=(p_result->>'consumed_ns')::numeric; remaining:=(p_result->>'remaining_ns')::numeric;
 IF g<0 OR g>10800 OR consumed<0 OR remaining<0 OR consumed+remaining<>g::numeric*1000000000 THEN RAISE EXCEPTION 'invalid_switch_conservation'; END IF;
 previous:=s.consumed_ns;
 IF consumed<previous THEN RAISE EXCEPTION 'switch_consumption_regressed'; END IF;
 ns:=ceil(consumed/1000000000.0)::integer;
 stored:=p_result || jsonb_build_object('consumed_seconds',ns,'remaining_seconds',ceil(remaining/1000000000.0)::integer);
 IF phase IN ('prepared','unknown') THEN
  IF g<>s.granted_seconds AND g<>o.total_seconds THEN RAISE EXCEPTION 'invalid_switch_hold'; END IF;
  UPDATE private.switch_operations SET result=stored,phase=p_result->>'phase',next_attempt_at=clock_timestamp()+interval '15 seconds'
   WHERE request_id=p_request_id AND binding_id=o.binding_id;
  RETURN;
 END IF;
 IF phase IN ('rejected','expired') THEN
  IF g<>s.granted_seconds THEN RAISE EXCEPTION 'invalid_switch_rejection'; END IF;
  IF o.action IN ('start','extend') THEN
   IF NOT s.parent_free AND s.child_id IS NOT NULL THEN
    INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(o.family_id,s.child_id,s.device_id,o.seconds_delta,'refund',o.request_id) ON CONFLICT(source_type,source_id) DO NOTHING;
   END IF;
   IF o.action='start' THEN UPDATE private.switch_sessions SET state='ended',consumed_ns=consumed,consumed_seconds=ns,ended_at=clock_timestamp(),remote=stored WHERE id=s.id AND binding_id=o.binding_id;
   ELSE UPDATE private.switch_sessions SET consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=o.binding_id; END IF;
  ELSE UPDATE private.switch_sessions SET consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=o.binding_id;
  END IF;
  UPDATE private.switch_operations SET resolved=true,phase=p_result->>'phase',result=stored WHERE request_id=p_request_id AND binding_id=o.binding_id;
  RETURN;
 END IF;
 IF phase='applied' THEN
  IF o.action IN ('start','extend') THEN
   IF g<>o.total_seconds OR g<s.granted_seconds OR state NOT IN ('playing','paused','ended','exhausted') THEN RAISE EXCEPTION 'invalid_switch_grant'; END IF;
  ELSE
   IF g<>s.granted_seconds OR state NOT IN ('ended','exhausted') THEN RAISE EXCEPTION 'invalid_switch_stop'; END IF;
  END IF;
 ELSE RAISE EXCEPTION 'invalid_switch_result'; END IF;
 ns:=ceil(consumed/1000000000.0)::integer;
 IF state='exhausted' AND o.action IN ('start','extend') THEN
  IF remaining<>0 THEN RAISE EXCEPTION 'invalid_switch_exhaustion'; END IF;
  UPDATE private.switch_sessions SET state='active',granted_seconds=g,consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=o.binding_id;
 ELSIF state='ended' OR (state='exhausted' AND o.action='stop') THEN
  refund:=g-ns;
  IF refund<0 THEN RAISE EXCEPTION 'invalid_switch_consumption'; END IF;
  IF refund>0 AND NOT s.parent_free AND s.child_id IS NOT NULL AND s.state<>'ended' THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(o.family_id,s.child_id,s.device_id,refund,'refund',CASE WHEN o.action='stop' THEN o.request_id ELSE s.id END) ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  UPDATE private.switch_sessions SET state='ended',granted_seconds=g,consumed_ns=consumed,consumed_seconds=ns,remote=stored,ended_at=coalesce(ended_at,clock_timestamp()) WHERE id=s.id AND binding_id=o.binding_id;
 ELSE
  UPDATE private.switch_sessions SET state='active',granted_seconds=g,consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=o.binding_id;
 END IF;
 UPDATE private.switch_operations SET resolved=true,phase='applied',result=stored WHERE request_id=p_request_id AND binding_id=o.binding_id;
END $function$;

-- 4) Auto-enqueue a cleanup stop when status reports an exhausted/zero-paused console session
-- whose DB session is already marked ended (e.g., pre-064 parent_closed_exhausted recovery),
-- shifting an unsent queued start forward by +1 sequence if needed.
-- Preserve all existing worker EXECUTE grants on switch_update_status (do not REVOKE ALL).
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
 UPDATE private.switch_binding SET status_snapshot=jsonb_build_object('v',1,'console_id',b.console_id,'binding_id',b.binding_id,'boot_id',p_status->>'boot_id','sample_sequence',sample,'observed_at',observed,'session_id',session_id_text,'session_state',state,'granted_seconds',g,'consumed_ns',p_status->>'consumed_ns','remaining_ns',p_status->>'remaining_ns','consumed_seconds',ceil(consumed/1000000000.0)::integer,'remaining_seconds',ceil(remaining/1000000000.0)::integer,'clock_trusted',(p_status->>'clock_trusted')::boolean,'native_verified',(p_status->>'native_verified')::boolean,'sequence',snap_seq,'reason',coalesce(p_status->>'reason',''),'source_enabled',source_enabled,'read_only',read_only),status_checked_at=clock_timestamp() WHERE binding_id=b.binding_id;

 IF b.enabled AND b.family_id IS NOT NULL AND session_id_text<>'' AND (state='exhausted' OR (state='paused' AND remaining=0)) THEN
  SELECT * INTO ended_session FROM private.switch_sessions es
  WHERE es.id=sid AND es.family_id=b.family_id AND es.binding_id=b.binding_id AND es.state='ended'
  FOR UPDATE;
  IF FOUND AND NOT EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=ended_session.id AND NOT o.resolved) THEN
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

-- 5) Claim lowest-sequence ready operation first so cleanup stop runs before queued start.
-- Preserve all existing worker EXECUTE grants on switch_claim_operation_for (do not REVOKE ALL).
CREATE OR REPLACE FUNCTION public.switch_claim_operation_for(p_binding_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE o private.switch_operations%rowtype;
BEGIN
 IF p_binding_id IS NULL THEN RAISE EXCEPTION 'switch_binding_required'; END IF;
 PERFORM private.switch_assert_worker_binding(p_binding_id);
 SELECT * INTO o FROM private.switch_operations op
 WHERE op.binding_id=p_binding_id AND NOT op.resolved AND op.next_attempt_at<=clock_timestamp()
 ORDER BY op.sequence ASC, op.next_attempt_at ASC, op.created_at ASC FOR UPDATE SKIP LOCKED LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE private.switch_operations op
 SET attempts=op.attempts+1,
     next_attempt_at=clock_timestamp()+CASE WHEN o.attempts<6 THEN interval '2 seconds' ELSE interval '15 seconds' END
 WHERE op.request_id=o.request_id AND op.binding_id=p_binding_id;
 RETURN jsonb_build_object(
   'request_id',o.request_id,
   'usage_id',o.usage_id,
   'action',o.action,
   'seconds',o.seconds_delta,
   'total_seconds',o.total_seconds,
   'sequence',o.sequence,
   'console_id',o.console_id,
   'binding_id',o.binding_id,
   'command',o.command,
   'command_hash',o.command_hash
 );
END $function$;

-- 6) Disallow preparing/dispatching start while console is still exhausted (record.active=true);
-- require ended or none so stop runs first.
CREATE OR REPLACE FUNCTION private.switch_assert_command_ready(
  p_family uuid,
  p_binding uuid,
  p_console text,
  p_action text,
  p_usage_id uuid,
  p_sequence bigint,
  p_boot_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  b private.switch_binding%rowtype;
  s private.switch_sessions%rowtype;
  dev public.family_devices%rowtype;
  zone text;
  state text;
  session_id_text text;
  snapshot_sequence bigint;
BEGIN
  PERFORM private.switch_assert_worker_binding(p_binding);
  PERFORM private.switch_assert_send_ready(p_family,p_binding,p_console);
  SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding;
  IF NOT FOUND THEN RAISE EXCEPTION 'switch_binding_required'; END IF;
  SELECT * INTO s FROM private.switch_sessions current_session
  WHERE current_session.id=p_usage_id
    AND current_session.family_id=p_family
    AND current_session.binding_id=p_binding;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'switch_binding_required';
  END IF;
  IF p_action IN ('start','extend') AND NOT coalesce(s.parent_free,false) THEN
    SELECT * INTO dev FROM public.family_devices WHERE id=b.device_id AND family_id=p_family;
    IF coalesce(dev.schedule_enabled,false) THEN
      SELECT timezone INTO zone FROM public.families WHERE id=p_family;
      IF private.device_window_end(dev.schedules,zone,clock_timestamp()) IS NULL THEN
        RAISE EXCEPTION 'switch_not_ready';
      END IF;
    END IF;
  END IF;
  state:=b.status_snapshot->>'session_state';
  session_id_text:=coalesce(b.status_snapshot->>'session_id','');
  snapshot_sequence:=(b.status_snapshot->>'sequence')::bigint;
  IF b.status_snapshot->>'boot_id' IS DISTINCT FROM p_boot_id
     OR snapshot_sequence IS DISTINCT FROM p_sequence-1
     OR (p_action='start' AND NOT (
       (state='none' AND session_id_text='') OR
       (state='ended' AND EXISTS(SELECT 1 FROM private.switch_sessions previous
         WHERE previous.id::text=session_id_text AND previous.family_id=p_family
           AND previous.device_id=b.device_id AND previous.binding_id=p_binding AND previous.state='ended'))
       OR (state='ended' AND EXISTS(
         SELECT 1 FROM private.switch_test_hold t
         WHERE t.request_id::text=session_id_text AND t.family_id=p_family
           AND t.device_id=b.device_id AND t.binding_id=p_binding AND t.console_id=p_console
           AND t.phase='resolved' AND t.terminal_wire IS NOT NULL
           AND t.sequence<=snapshot_sequence
           AND t.terminal_state->>'session_state' IN ('ended','exhausted')
           AND t.terminal_state->>'session_id'=session_id_text
           AND t.terminal_state->>'boot_id'=p_boot_id
           AND (t.terminal_state->>'sample_sequence')::bigint <= (b.status_snapshot->>'sample_sequence')::bigint
       ))
     ))
     OR (p_action IN ('extend','stop') AND (
       state IS NULL OR state NOT IN ('playing','exhausted','ended')
       OR session_id_text IS DISTINCT FROM p_usage_id::text
     )) THEN
    RAISE EXCEPTION 'switch_not_ready';
  END IF;
END $function$;

COMMIT;
