"use client";

import { RefreshCw, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { isNewerVersion } from "@/lib/app-update";
import { APP_VERSION } from "@/lib/version";

export function StatusChip({ online }: { online: boolean }) {
  const [updateAvailable, setUpdateAvailable] = useState(false);

  const checkHealth = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    try {
      const res = await fetch("/api/health", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) return;
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; version?: unknown } | null;
      if (payload?.ok && isNewerVersion(payload.version, APP_VERSION)) {
        setUpdateAvailable(true);
      }
    } catch {
      // Ignore transient offline/probe failures silently.
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void checkHealth();
      }
    }, 60000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkHealth();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [checkHealth]);

  if (!online) {
    return (
      <span className="top-status-chip is-offline" role="status">
        <WifiOff size={15} aria-hidden="true" />
        <span>离线</span>
      </span>
    );
  }

  if (updateAvailable) {
    return (
      <button
        type="button"
        className="secondary top-status-chip is-update"
        onClick={() => location.reload()}
      >
        <RefreshCw size={15} aria-hidden="true" />
        <span>有新版本 · 点此更新</span>
      </button>
    );
  }

  return null;
}
