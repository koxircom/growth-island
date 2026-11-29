-- Parent free-play Switch controls (open / close / live status) without affecting child star/time wallets.

ALTER TABLE private.switch_sessions
  ADD COLUMN IF NOT EXISTS parent_free boolean NOT NULL DEFAULT false;

ALTER TABLE private.switch_sessions
  ALTER COLUMN child_id DROP NOT NULL;

ALTER TABLE private.switch_sessions
  DROP CONSTRAINT IF EXISTS switch_session_parent_free_child_check;

ALTER TABLE private.switch_sessions
  ADD CONSTRAINT switch_session_parent_free_child_check
  CHECK (parent_free OR child_id IS NOT NULL);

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
  IF refund>0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id) VALUES(o.family_id,s.child_id,s.device_id,refund,'refund',CASE WHEN o.action='stop' THEN o.request_id ELSE s.id END) ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  UPDATE private.switch_sessions SET state='ended',granted_seconds=g,consumed_ns=consumed,consumed_seconds=ns,remote=stored,ended_at=coalesce(ended_at,clock_timestamp()) WHERE id=s.id AND binding_id=o.binding_id;
 ELSE
  UPDATE private.switch_sessions SET state='active',granted_seconds=g,consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=o.binding_id;
 END IF;
 UPDATE private.switch_operations SET resolved=true,phase='applied',result=stored WHERE request_id=p_request_id AND binding_id=o.binding_id;
END $function$;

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
  UPDATE private.switch_sessions SET state='active',consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=s.binding_id;
 ELSE
  UPDATE private.switch_sessions SET state='active',consumed_ns=consumed,consumed_seconds=ns,remote=stored WHERE id=s.id AND binding_id=s.binding_id;
 END IF;
END $function$;

CREATE OR REPLACE FUNCTION private.get_dashboard_before_posting_snapshots()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE f uuid; result jsonb;
BEGIN
 result:=private.get_dashboard_before_switch(); f:=private.owned_family();
 RETURN result || jsonb_build_object(
  'switch_settings',(SELECT jsonb_build_object('device_id',device_id,'console_id',console_id,'binding_id',binding_id,'enabled',enabled) FROM private.switch_binding WHERE singleton AND family_id=f),
  'switch_status',(SELECT jsonb_build_object('checked_at',status_checked_at,'snapshot',status_snapshot) FROM private.switch_binding WHERE singleton AND family_id=f),
  'switch_consoles',coalesce((SELECT jsonb_agg(jsonb_build_object('binding_id',binding_id,'device_id',device_id,'label',coalesce(display_name,'Switch'),'enabled',enabled,'online',coalesce(status_checked_at >= statement_timestamp()-interval '30 seconds',false),'status',jsonb_build_object('checked_at',status_checked_at,'snapshot',status_snapshot)) ORDER BY binding_row_id) FROM private.switch_binding WHERE family_id=f AND binding_id IS NOT NULL),'[]'::jsonb),
  'switch_sessions',coalesce((SELECT jsonb_agg(x.item ORDER BY x.created_at DESC) FROM (SELECT s.created_at,jsonb_build_object('id',s.id,'child_id',s.child_id,'device_id',s.device_id,'binding_id',s.binding_id,'parent_free',s.parent_free,'state',s.state,'granted_seconds',s.granted_seconds,'consumed_seconds',s.consumed_seconds,'remote',s.remote,'pending',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved),'last_result',(SELECT o.result FROM private.switch_operations o WHERE o.usage_id=s.id ORDER BY o.created_at DESC LIMIT 1)) item FROM private.switch_sessions s WHERE s.family_id=f ORDER BY s.created_at DESC LIMIT 100)x),'[]'::jsonb)
 );
END $function$;

CREATE OR REPLACE FUNCTION public.get_switch_operations(p_parent_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE f uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
 RETURN jsonb_build_object(
 'read_at',statement_timestamp(),
 'devices',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'active',d.active) ORDER BY d.created_at,d.id) FROM public.family_devices d WHERE d.family_id=f),'[]'::jsonb),
 'children',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',c.id,'nickname',c.nickname)) FROM public.children c WHERE c.family_id=f),'[]'::jsonb),
 'balances',COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT child_id,device_id,sum(seconds_delta) AS seconds FROM public.device_time_ledger WHERE family_id=f GROUP BY child_id,device_id)x),'[]'::jsonb),
 'consoles',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'binding_id',b.binding_id,
   'device_id',b.device_id,
   'console_id',b.console_id,
   'label',coalesce(b.display_name,'Switch'),
   'enabled',b.enabled,
   'online',coalesce(b.status_checked_at >= statement_timestamp()-interval '30 seconds',false),
   'status',jsonb_build_object('checked_at',b.status_checked_at,'snapshot',b.status_snapshot),
   'active_session',(SELECT jsonb_build_object(
     'id',s.id,'child_id',s.child_id,'device_id',s.device_id,'binding_id',s.binding_id,
     'parent_free',s.parent_free,'state',s.state,'granted_seconds',s.granted_seconds,
     'consumed_seconds',s.consumed_seconds,'remote',s.remote,'created_at',s.created_at,
     'pending',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved),
     'pending_unsent',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved AND o.command IS NULL),
     'pending_action',(SELECT o.action FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved ORDER BY o.created_at DESC LIMIT 1),
     'last_result',(SELECT o.result FROM private.switch_operations o WHERE o.usage_id=s.id ORDER BY o.created_at DESC LIMIT 1)
   ) FROM private.switch_sessions s WHERE s.family_id=f AND s.binding_id=b.binding_id AND s.state<>'ended' ORDER BY s.created_at DESC LIMIT 1),
   'latest_session',(SELECT jsonb_build_object(
     'id',s.id,'child_id',s.child_id,'device_id',s.device_id,'binding_id',s.binding_id,
     'parent_free',s.parent_free,'state',s.state,'granted_seconds',s.granted_seconds,
     'consumed_seconds',s.consumed_seconds,'remote',s.remote,'created_at',s.created_at,'ended_at',s.ended_at,
     'pending',EXISTS(SELECT 1 FROM private.switch_operations o WHERE o.usage_id=s.id AND NOT o.resolved),
     'last_result',(SELECT o.result FROM private.switch_operations o WHERE o.usage_id=s.id ORDER BY o.created_at DESC LIMIT 1)
   ) FROM private.switch_sessions s WHERE s.family_id=f AND s.binding_id=b.binding_id ORDER BY s.created_at DESC LIMIT 1)
 ) ORDER BY b.binding_row_id) FROM private.switch_binding b WHERE b.family_id=f AND b.binding_id IS NOT NULL),'[]'::jsonb),
 'redemptions',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (
 SELECT r.id,r.child_id,r.device_id,r.device_name,r.reward_name,r.cost,r.duration_seconds,r.status,r.created_at,r.reviewed_at,
 (SELECT sum(l.seconds_delta) FROM public.device_time_ledger l WHERE l.family_id=f AND l.child_id=r.child_id AND l.device_id=r.device_id AND l.source_type='grant' AND l.source_id=r.id) AS credited_seconds
 FROM public.redemptions r WHERE r.family_id=f AND r.kind='device_time' ORDER BY r.created_at DESC,r.id LIMIT 200)x),'[]'::jsonb),
 'usage',COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.started_at DESC,x.id) FROM (
 SELECT id,child_id,device_id,device_name,started_at,deadline_at,ended_at,reserved_seconds,actual_seconds,status
 FROM public.device_usage_sessions WHERE family_id=f ORDER BY started_at DESC,id LIMIT 200)x),'[]'::jsonb)
 );
END $$;

CREATE OR REPLACE FUNCTION public.parent_switch_open(p_parent_token text, p_binding_id uuid, p_seconds integer, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 f uuid; h text; seq bigint; obj uuid;
 prior private.mutation_requests%rowtype;
 b private.switch_binding%rowtype;
 device public.family_devices%rowtype;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication_required'; END IF;
 f:=private.owned_family();
 IF f IS NULL OR NOT private.parent_valid(f,p_parent_token) THEN RAISE EXCEPTION 'parent_required'; END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'invalid_request_id'; END IF;
 IF p_seconds IS NULL OR p_seconds < 60 OR p_seconds > 10800 THEN RAISE EXCEPTION 'invalid_device_duration'; END IF;
 PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
 h:=encode(extensions.digest(jsonb_build_object('binding_id',p_binding_id,'seconds',p_seconds)::text,'sha256'),'hex');
 SELECT * INTO prior FROM private.mutation_requests WHERE family_id=f AND request_id=p_request_id;
 IF FOUND THEN
  IF prior.action<>'parent_switch_open' OR prior.payload_hash<>h THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
  RETURN public.get_switch_operations(p_parent_token);
 END IF;
 SELECT * INTO b FROM private.switch_binding WHERE binding_id=p_binding_id AND family_id=f FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled THEN RAISE EXCEPTION 'invalid_switch_binding'; END IF;
 SELECT * INTO device FROM public.family_devices WHERE id=b.device_id AND family_id=f AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'device_inactive'; END IF;
 IF coalesce(device.schedule_enabled,false) THEN RAISE EXCEPTION 'switch_schedule_unsupported'; END IF;
 PERFORM private.switch_assert_ready(f,b.binding_id);
 IF b.status_checked_at IS NOT NULL AND b.status_checked_at >= clock_timestamp()-interval '15 seconds' THEN
  IF coalesce(b.status_snapshot->>'native_verified','false') IS DISTINCT FROM 'true'
   OR coalesce(b.status_snapshot->>'session_state','unknown') IN ('unknown','sleeping') THEN
   RAISE EXCEPTION 'switch_native_unverified';
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM private.switch_sessions WHERE binding_id=b.binding_id AND state<>'ended') THEN RAISE EXCEPTION 'switch_busy'; END IF;
 UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
 INSERT INTO private.switch_sessions(id,family_id,child_id,device_id,binding_id,state,parent_free)
  VALUES(gen_random_uuid(),f,NULL,b.device_id,b.binding_id,'pending',true) RETURNING id INTO obj;
 INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
  VALUES(p_request_id,obj,f,'start',p_seconds,p_seconds,seq,b.console_id,b.binding_id,jsonb_build_object('parent_free',true,'binding_id',b.binding_id,'seconds',p_seconds));
 INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_open',h);
 INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_open',obj);
 RETURN public.get_switch_operations(p_parent_token);
END $function$;

CREATE OR REPLACE FUNCTION public.parent_switch_close(p_parent_token text, p_binding_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 f uuid; h text; seq bigint;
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
 SELECT * INTO pending_op FROM private.switch_operations WHERE usage_id=s.id AND NOT resolved ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF pending_op.command IS NOT NULL THEN RAISE EXCEPTION 'switch_operation_pending'; END IF;
  UPDATE private.switch_operations
   SET resolved=true,phase='expired',result=jsonb_build_object('cancelled_by','parent','reason','parent_cancelled_before_dispatch')
   WHERE request_id=pending_op.request_id AND binding_id=b.binding_id;
  IF pending_op.action IN ('start','extend') AND pending_op.seconds_delta > 0 AND NOT s.parent_free AND s.child_id IS NOT NULL THEN
   INSERT INTO public.device_time_ledger(family_id,child_id,device_id,seconds_delta,source_type,source_id)
    VALUES(f,s.child_id,s.device_id,pending_op.seconds_delta,'refund',pending_op.request_id)
    ON CONFLICT(source_type,source_id) DO NOTHING;
  END IF;
  IF pending_op.action='start' OR s.state='pending' THEN
   UPDATE private.switch_sessions
    SET state='ended',ended_at=coalesce(ended_at,clock_timestamp()),
        remote=coalesce(remote,'{}'::jsonb)||jsonb_build_object('cancelled_by','parent')
    WHERE id=s.id AND binding_id=b.binding_id;
  ELSIF s.state='active' THEN
   -- Active session had an unsent extend op: cancel + refund extend, AND still enqueue stop in one click.
   UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
   INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
    VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
  END IF;
 ELSE
  IF s.state<>'active' THEN RAISE EXCEPTION 'switch_not_active'; END IF;
  UPDATE private.switch_binding SET next_sequence=next_sequence+1 WHERE binding_id=b.binding_id RETURNING next_sequence INTO seq;
  INSERT INTO private.switch_operations(request_id,usage_id,family_id,action,seconds_delta,total_seconds,sequence,console_id,binding_id,payload)
   VALUES(p_request_id,s.id,f,'stop',0,0,seq,b.console_id,b.binding_id,jsonb_build_object('parent_close',true,'id',s.id));
 END IF;
 INSERT INTO private.mutation_requests(family_id,request_id,action,payload_hash) VALUES(f,p_request_id,'parent_switch_close',h);
 INSERT INTO private.audit_log(family_id,actor_id,action,object_id) VALUES(f,auth.uid(),'parent_switch_close',s.id);
 RETURN public.get_switch_operations(p_parent_token);
END $function$;

REVOKE ALL ON FUNCTION public.parent_switch_open(text,uuid,integer,uuid), public.parent_switch_close(text,uuid,uuid) FROM PUBLIC,anon,growth_app;
GRANT EXECUTE ON FUNCTION public.parent_switch_open(text,uuid,integer,uuid), public.parent_switch_close(text,uuid,uuid) TO authenticated;
