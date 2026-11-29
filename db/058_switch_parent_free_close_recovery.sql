BEGIN;

-- 1) When a parent_free session reaches exhausted, settle it to ended automatically.
-- Preserve all existing worker EXECUTE grants on switch_resolve_session (do not REVOKE ALL).
CREATE OR REPLACE FUNCTION public.switch_resolve_session(p_session_id uuid, p_session jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE s private.switch_sessions%rowtype; b private.switch_binding%rowtype; stored jsonb; state text; g integer; consumed numeric; remaining numeric; ns integer; refund integer;
BEGIN
 SELECT * INTO s FROM private.switch_sessions WHERE id=p_session_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_switch_session'; END IF;
 PERFORM private.switch_assert_worker_binding(s.binding_id);
 PERFORM 1 FROM public.families WHERE id=s.family_id FOR UPDATE;
 SELECT * INTO s FROM private.switch_sessions WHERE id=p_session_id FOR UPDATE;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=s.binding_id;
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
  IF coalesce(s.parent_free,false) THEN
   UPDATE private.switch_sessions SET state='ended',consumed_ns=consumed,consumed_seconds=ns,remote=stored,ended_at=coalesce(ended_at,clock_timestamp()) WHERE id=s.id AND binding_id=s.binding_id;
  ELSE
   UPDATE private.switch_sessions SET state='active',consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=s.binding_id;
  END IF;
 ELSE
  UPDATE private.switch_sessions SET state='active',consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=s.binding_id;
 END IF;
END $function$;

-- 2) Allow parent_switch_close to cleanly close an already-exhausted parent_free session without queueing an unsendable stop command.
CREATE OR REPLACE FUNCTION public.parent_switch_close(p_parent_token text, p_binding_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 f uuid; h text; seq bigint;
 exhausted_parent_free boolean := false;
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
 exhausted_parent_free := coalesce(s.parent_free,false)
  AND s.granted_seconds > 0
  AND s.consumed_ns >= s.granted_seconds::numeric * 1000000000
  AND coalesce(b.status_snapshot->>'session_state', s.remote->>'session_state', '') IN ('exhausted','ended','unknown');
 SELECT * INTO pending_op FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF pending_op.command IS NOT NULL THEN RAISE EXCEPTION 'switch_operation_pending'; END IF;
  UPDATE private.switch_operations
   SET resolved=true,phase='expired',result=jsonb_build_object('cancelled_by','parent','reason',CASE WHEN exhausted_parent_free THEN 'parent_closed_exhausted' ELSE 'parent_cancelled_before_dispatch' END)
   WHERE request_id=pending_op.request_id AND binding_id=b.binding_id;
  IF pending_op.action IN ('start','extend') AND pending_op.seconds_delta > 0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id)
    VALUES(f,s.child_id,s.device_id,pending_op.seconds_delta,'refund',pending_op.request_id)
    ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  IF pending_op.action='start' OR s.state='pending' OR exhausted_parent_free THEN
   UPDATE private.switch_sessions
    SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
        remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent','reason',CASE WHEN exhausted_parent_free THEN 'parent_closed_exhausted' ELSE 'parent_cancelled_before_dispatch' END)
    WHERE id=s.id AND binding_id=b.binding_id;
  ELSIF s.state='active' THEN
   -- Active session had an unsent extend op: cancel + refund extend, AND still enqueue stop in one click.
   UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
  END IF;
 ELSE
  IF s.state<>'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
  IF exhausted_parent_free THEN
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

COMMIT;
