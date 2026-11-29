"use client";
import { useCallback, useEffect, useState } from "react";
import { safeError } from "@/lib/model";

export type FamilyInviteRow = {
  id: string;
  code_hint: string;
  note: string;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  code?: string;
};

export function ParentFamilyInvites({ token }: { token: string }) {
  const [invites, setInvites] = useState<FamilyInviteRow[]>([]);
  const [note, setNote] = useState("");
  const [maxUses, setMaxUses] = useState(1);
  const [expiresDays, setExpiresDays] = useState(7);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createdCode, setCreatedCode] = useState("");
  const [copied, setCopied] = useState(false);

  const loadInvites = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/parent/invites", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parent_token: token, action: "list" }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "读取邀请码失败");
      setInvites(Array.isArray(body?.data) ? body.data : []);
    } catch (e) {
      setError(safeError(e));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadInvites();
  }, [loadInvites]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || busy) return;
    setBusy(true);
    setError("");
    setCreatedCode("");
    setCopied(false);
    try {
      const response = await fetch("/api/parent/invites", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parent_token: token,
          action: "create",
          note: note.trim(),
          max_uses: maxUses,
          expires_days: expiresDays,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "生成邀请码失败");
      const created = body?.data as FamilyInviteRow | undefined;
      if (created?.code) {
        setCreatedCode(created.code);
      }
      setNote("");
      await loadInvites();
    } catch (e) {
      setError(safeError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (inviteId: string) => {
    if (!token || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/parent/invites", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parent_token: token, action: "revoke", invite_id: inviteId }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "作废邀请码失败");
      setInvites(Array.isArray(body?.data) ? body.data : []);
    } catch (e) {
      setError(safeError(e));
    } finally {
      setBusy(false);
    }
  };

  const copyCode = async () => {
    if (!createdCode) return;
    try {
      await navigator.clipboard.writeText(createdCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="settings-section" aria-label="邀请朋友家庭加入">
      <div className="panel-heading">
        <div>
          <h3>邀请朋友家庭加入</h3>
          <p className="small">朋友家庭拥有独立账号、孩子与星星账本，不能控制或查看本家庭的家用电视与 Switch。</p>
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      {createdCode && (
        <div className="admin-row" role="status">
          <div>
            <strong>新邀请码：{createdCode}</strong>
            <p className="small">邀请码仅此时完整显示，请复制后通过微信发给朋友。</p>
          </div>
          <button type="button" className="secondary" onClick={() => void copyCode()}>
            {copied ? "已复制" : "复制邀请码"}
          </button>
        </div>
      )}

      <form onSubmit={handleCreate}>
        <label className="field">
          <span>备注（如 朋友小宇家）</span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={60}
            placeholder="填写朋友家庭备注，方便管理"
          />
        </label>
        <div className="inline-fields">
          <label className="field">
            <span>可用次数</span>
            <input
              type="number"
              min={1}
              max={10}
              value={maxUses}
              onChange={(e) => setMaxUses(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
            />
          </label>
          <label className="field">
            <span>有效天数</span>
            <input
              type="number"
              min={1}
              max={30}
              value={expiresDays}
              onChange={(e) => setExpiresDays(Math.max(1, Math.min(30, Number(e.target.value) || 7)))}
            />
          </label>
        </div>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "正在生成…" : "生成邀请码"}
        </button>
      </form>

      <div style={{ marginTop: 14 }}>
        <h4>历史邀请码</h4>
        {loading ? (
          <p className="small">正在加载邀请记录…</p>
        ) : invites.length === 0 ? (
          <p className="small">还没有生成过邀请码。</p>
        ) : (
          invites.map((inv) => {
            const expired = Boolean(inv.expires_at && Date.parse(inv.expires_at) <= Date.now());
            const exhausted = inv.used_count >= inv.max_uses;
            const statusText = inv.revoked_at
              ? "已作废"
              : exhausted
              ? "已用完"
              : expired
              ? "已过期"
              : "可用";
            return (
              <div className="admin-row" key={inv.id}>
                <div>
                  <strong>{inv.code_hint}</strong>
                  {inv.note ? ` · ${inv.note}` : ""}
                  <p className="small">
                    已用 {inv.used_count}/{inv.max_uses} 次 · 状态：{statusText}
                  </p>
                </div>
                {!inv.revoked_at && !exhausted && !expired && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void handleRevoke(inv.id)}
                  >
                    作废
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
