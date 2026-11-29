import {describe,it,expect} from 'vitest';
import {
 redemptionDiagnosis,
 switchOperationResultDiagnosis,
 switchSessionStateLabel,
 switchSnapshotNotice,
 switchStatusLimitations,
 type SwitchRedemption,
} from './switch-status';
const order:SwitchRedemption={id:'test-order',child_id:'test-child',device_id:'test-device',device_name:'Switch',reward_name:'Test',cost:2,duration_seconds:600,status:'approved',created_at:'2026-11-12T00:00:00Z',reviewed_at:null,credited_seconds:600};
describe('Switch accounting must never masquerade as device evidence',()=>{
 it('reports unconnected state and remaining time as unknown',()=>{expect(switchStatusLimitations.online).toContain('未知');expect(switchStatusLimitations.remaining).toContain('未知');});
 it('approved and credited is still unconfirmed on the console',()=>{const d=redemptionDiagnosis(order);expect(d.label).toContain('设备生效未知');expect(d.attention).toBe(true);});
 it.each([null,0,599,601,'not-a-number'])('detects missing or inconsistent credit %s',credit=>{expect(redemptionDiagnosis({...order,credited_seconds:credit}).label).toContain('到账异常');});
 it('accepts PG bigint string only as local accounting',()=>{expect(redemptionDiagnosis({...order,credited_seconds:'600'}).label).toContain('设备生效未知');});
 it.each(['pending','rejected'] as const)('does not call %s device applied',status=>{expect(redemptionDiagnosis({...order,status,credited_seconds:null}).attention).toBe(false);});
});

describe('Switch status Simplified Chinese localization',()=>{
 it.each([
  ['none','待机（无活动会话）'],
  ['sleeping','休眠中'],
  ['playing','游玩中'],
  ['paused','已暂停 / 休眠中'],
  ['exhausted','本次时长已用完'],
  ['ended','已结束'],
  ['unknown','状态待确认'],
  [null,'未上报'],
  [undefined,'未上报'],
  ['unexpected_raw_value','状态待确认'],
 ])('translates protocol session_state %s to %s without leaking raw English',(raw,expected)=>{
  const label=switchSessionStateLabel(raw);
  expect(label).toBe(expected);
  expect(label).not.toMatch(/[a-z]/i);
 });

 it('formats rejected/busy, expired, and parent-cancelled results in Simplified Chinese',()=>{
  expect(switchOperationResultDiagnosis({phase:'rejected',reason:'busy'})).toContain('繁忙');
  expect(switchOperationResultDiagnosis({phase:'rejected',reason:'clock_untrusted'})).toContain('时钟');
  expect(switchOperationResultDiagnosis({phase:'expired',reason:'ok'})).toContain('过期');
  expect(switchOperationResultDiagnosis({cancelled_by:'parent',reason:'parent_closed_exhausted'})).toContain('已关闭');
  expect(switchOperationResultDiagnosis({phase:'applied',reason:'ok'})).toBeNull();
 });

 it('explains enforcement_failed, native errors, unknown fault lock, offline warnings, and idle exhausted state in Simplified Chinese',()=>{
  const enforcement=switchSnapshotNotice({online:true,reason:'enforcement_failed',nativeVerified:true});
  expect(enforcement).toContain('底层家长控制');
  expect(enforcement).toContain('校验失败');
  expect(enforcement).not.toContain('enforcement_failed');

  const nativeErr=switchSnapshotNotice({online:true,reason:'ok',nativeVerified:false,nativeError:123});
  expect(nativeErr).toContain('123');

  const zeroCodeUnknown=switchSnapshotNotice({online:true,sessionState:'unknown',reason:'unknown',nativeVerified:false,nativeError:0});
  expect(zeroCodeUnknown).toContain('故障锁定态');
  expect(zeroCodeUnknown).not.toContain('错误 0');

  const offlineWarn=switchSnapshotNotice({online:false,includeOfflineWarning:true,temporaryOverride:true});
  expect(offlineWarn).toContain('离线前异常');
  expect(offlineWarn).toContain('今日临时解除限制');

  expect(switchSnapshotNotice({online:false,temporaryOverride:true})).toBe('');

  const exhaustedIdle=switchSnapshotNotice({online:true,sessionState:'exhausted',reason:'ok',nativeVerified:true,hasActiveSession:false});
  expect(exhaustedIdle).toContain('自动发送结束指令');
  expect(exhaustedIdle).not.toContain('exhausted');
 });
});
