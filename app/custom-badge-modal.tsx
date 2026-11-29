"use client";

import { useState } from "react";
import { Award, Star } from "lucide-react";
import { speakChildFeedback } from "@/lib/child-voice";
import {
  CUSTOM_BADGE_AWARDED_VOICE,
  CUSTOM_BADGE_RANK_LIST,
  CUSTOM_BADGE_RANKS,
  CUSTOM_BADGE_TEMPLATES,
  findCustomBadgeTemplate,
} from "@/lib/custom-badges";
import type { CustomBadgeRank, Dashboard } from "@/lib/model";
import { ChildQuickSwitch } from "./child-quick-switch";
import { CustomBadgeArt, CustomBadgeRankTag } from "./custom-badge-art";
import { useTheme } from "./theme-provider";

type Mutate = (action: string, payload: Record<string, unknown>) => Promise<unknown>;

export function CustomBadgeModal({
  data,
  initialChild,
  busy,
  error,
  mutate,
  close,
}: {
  data: Dashboard;
  initialChild?: string;
  busy: boolean;
  error: string;
  mutate: Mutate;
  close: () => void;
}) {
  const { theme } = useTheme();
  const isMc = theme === "minecraft";
  const [childId, setChildId] = useState(initialChild || data.children[0]?.id || "");
  const [badgeKey, setBadgeKey] = useState<string>(CUSTOM_BADGE_TEMPLATES[0].key);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [rank, setRank] = useState<CustomBadgeRank>("SS");
  const [confirming, setConfirming] = useState(false);

  const selectedChild = data.children.find((c) => c.id === childId) || data.children[0];
  const selectedTemplate = findCustomBadgeTemplate(badgeKey);
  const rankSpec = CUSTOM_BADGE_RANKS[rank];
  const trimmedTitle = title.trim();
  const trimmedNote = note.trim();
  const canContinue = Boolean(selectedChild?.id) && trimmedTitle.length >= 1 && trimmedTitle.length <= 60;

  if (confirming) {
    return (
      <div className="custom-badge-confirm" role="group" aria-label="确认颁发自定义成长徽章">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="custom-badge-preview-card">
          <CustomBadgeArt badgeKey={badgeKey} isMc={isMc} size={42} />
          <div className="custom-badge-preview-meta">
            <div className="custom-badge-preview-head">
              <CustomBadgeRankTag rank={rank} />
              <strong>{trimmedTitle}</strong>
            </div>
            <p className="small">
              颁发给 <strong>{selectedChild?.nickname}</strong> · 图案：{selectedTemplate.name} · 自动奖励{" "}
              <strong>+{rankSpec.stars} 颗星星</strong>
            </p>
            {trimmedNote && <p className="custom-badge-note">记录：{trimmedNote}</p>}
          </div>
        </div>
        <p className="small">确认后会立即记入孩子的专属成长徽章墙和星星账本。</p>
        <div className="dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => setConfirming(false)}
          >
            返回修改
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !canContinue}
            onClick={async () => {
              const res = await mutate("custom_badge_award", {
                child_id: selectedChild.id,
                badge_key: badgeKey,
                title: trimmedTitle,
                note: trimmedNote,
                rank,
              });
              if (res) {
                speakChildFeedback(CUSTOM_BADGE_AWARDED_VOICE);
                close();
              }
            }}
          >
            {busy ? "正在颁发…" : `确认颁发（+${rankSpec.stars} 星）`}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="custom-badge-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canContinue) return;
        setConfirming(true);
      }}
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <ChildQuickSwitch
        children={data.children}
        value={childId}
        onChange={setChildId}
        disabled={busy}
        label="颁发给哪位小朋友"
      />

      <div className="custom-badge-step">
        <span className="custom-badge-step-title">第 1 步 · 选择一个徽章图案</span>
        <div className="badge-picker-grid" role="radiogroup" aria-label="选择徽章图案">
          {CUSTOM_BADGE_TEMPLATES.map((tpl) => {
            const active = tpl.key === badgeKey;
            return (
              <button
                key={tpl.key}
                type="button"
                role="radio"
                aria-checked={active}
                className={`badge-picker-item${active ? " is-active" : ""}`}
                onClick={() => setBadgeKey(tpl.key)}
                title={tpl.desc}
              >
                <CustomBadgeArt badgeKey={tpl.key} isMc={isMc} size={30} />
                <span>{tpl.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="custom-badge-step">
        <span className="custom-badge-step-title">第 2 步 · 输入自定义徽章标题</span>
        <label className="field">
          <span>徽章名称（必填，1–60 字）</span>
          <input
            name="badge_title"
            required
            maxLength={60}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：安静守护爸爸午睡、主动整理好书包"
          />
        </label>
        <label className="field">
          <span>成长故事记录（可选，最多 300 字）</span>
          <textarea
            name="badge_note"
            rows={2}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例如：爸爸睡觉时主动关上门，还提醒妹妹“爸爸在睡觉，我们安静一点”。"
          />
        </label>
      </div>

      <div className="custom-badge-step">
        <span className="custom-badge-step-title">第 3 步 · 选择徽章等级（自动匹配星星）</span>
        <div className="badge-rank-grid" role="radiogroup" aria-label="选择徽章等级">
          {CUSTOM_BADGE_RANK_LIST.map((item) => {
            const active = item.rank === rank;
            return (
              <button
                key={item.rank}
                type="button"
                role="radio"
                aria-checked={active}
                className={`badge-rank-option is-rank-${item.rank}${active ? " is-active" : ""}`}
                onClick={() => setRank(item.rank)}
              >
                <CustomBadgeRankTag rank={item.rank} />
                <strong>+{item.stars} 颗星星</strong>
                <small>{item.tagline}</small>
              </button>
            );
          })}
        </div>
      </div>

      <div className="custom-badge-preview-card" aria-live="polite">
        <CustomBadgeArt badgeKey={badgeKey} isMc={isMc} size={38} />
        <div className="custom-badge-preview-meta">
          <div className="custom-badge-preview-head">
            <CustomBadgeRankTag rank={rank} />
            <strong>{trimmedTitle || `${selectedTemplate.name}（待填写标题）`}</strong>
          </div>
          <span className="small">
            <Award size={13} aria-hidden="true" /> {rankSpec.label} ·{" "}
            <Star size={13} aria-hidden="true" /> 自动奖励 {rankSpec.stars} 颗星星
          </span>
        </div>
      </div>

      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={close}>
          取消
        </button>
        <button type="submit" className="primary" disabled={busy || !canContinue}>
          下一步：确认颁发（+{rankSpec.stars} 星）
        </button>
      </div>
    </form>
  );
}
