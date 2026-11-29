"use client";

import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { MinecraftStar } from "./minecraft-art";
import { useTheme } from "./theme-provider";

type Flight = {
  id: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
};

export function FlyingStars({
  triggerKey,
  origin,
}: {
  triggerKey: string | null;
  origin: { x: number; y: number } | null;
}) {
  const { theme } = useTheme();
  const [flight, setFlight] = useState<Flight | null>(null);

  useEffect(() => {
    if (!triggerKey || typeof window === "undefined" || typeof document === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const badge = document.querySelector(".star-badge");
    if (!badge) return;

    const targetRect = badge.getBoundingClientRect();
    const startX = origin?.x ?? window.innerWidth * 0.45;
    const startY = origin?.y ?? window.innerHeight * 0.55;
    const endX = targetRect.left + targetRect.width / 2;
    const endY = targetRect.top + targetRect.height / 2;

    if (!reduced) {
      setFlight({
        id: triggerKey,
        startX,
        startY,
        dx: endX - startX,
        dy: endY - startY,
      });
    }

    const bounceTimer = setTimeout(() => {
      badge.classList.add("is-bouncing");
    }, reduced ? 0 : 480);
    const cleanupTimer = setTimeout(() => {
      badge.classList.remove("is-bouncing");
      setFlight(null);
    }, 1050);

    return () => {
      clearTimeout(bounceTimer);
      clearTimeout(cleanupTimer);
      badge.classList.remove("is-bouncing");
    };
  }, [triggerKey, origin]);

  if (!flight) return null;

  return (
    <div className="flying-star-layer" aria-hidden="true">
      {[0, 1, 2].map((idx) => (
        <span
          key={`${flight.id}-${idx}`}
          className="flying-star-item"
          style={
            {
              left: `${flight.startX + (idx - 1) * 14}px`,
              top: `${flight.startY}px`,
              "--fly-x": `${flight.dx - (idx - 1) * 14}px`,
              "--fly-y": `${flight.dy}px`,
              animationDelay: `${idx * 90}ms`,
            } as React.CSSProperties
          }
        >
          {theme === "minecraft" ? (
            <MinecraftStar size={20} variant={idx === 1 ? "diamond" : "gold"} />
          ) : (
            <Star size={20} fill="currentColor" />
          )}
        </span>
      ))}
    </div>
  );
}
