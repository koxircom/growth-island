import type { ReactNode } from "react";

export function MinecraftGrassBlock({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect width="16" height="16" fill="#7c5536" />
      <rect x="0" y="0" width="16" height="5" fill="#5da63e" />
      <rect x="1" y="1" width="14" height="2" fill="#74c24d" />
      <rect x="0" y="5" width="3" height="2" fill="#5da63e" />
      <rect x="5" y="5" width="2" height="1" fill="#5da63e" />
      <rect x="9" y="5" width="4" height="2" fill="#5da63e" />
      <rect x="14" y="5" width="2" height="1" fill="#5da63e" />
      <rect x="3" y="8" width="2" height="2" fill="#634229" />
      <rect x="10" y="10" width="3" height="2" fill="#926845" />
      <rect x="5" y="12" width="2" height="2" fill="#523620" />
      <rect x="12" y="7" width="2" height="2" fill="#634229" />
      <rect x="0" y="0" width="16" height="16" fill="none" stroke="#362417" strokeWidth="1" />
    </svg>
  );
}

export function MinecraftStar({
  size = 16,
  variant = "gold",
}: {
  size?: number;
  variant?: "gold" | "diamond" | "violet";
}) {
  const palette =
    variant === "diamond"
      ? { dark: "#177b88", mid: "#3dd8de", light: "#a8fbff" }
      : variant === "violet"
        ? { dark: "#5b21b6", mid: "#a855f7", light: "#e9d5ff" }
        : { dark: "#b45309", mid: "#fbbf24", light: "#fef08a" };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect x="6" y="1" width="4" height="2" fill={palette.dark} />
      <rect x="5" y="3" width="6" height="2" fill={palette.mid} />
      <rect x="1" y="5" width="14" height="3" fill={palette.dark} />
      <rect x="2" y="5" width="12" height="2" fill={palette.mid} />
      <rect x="4" y="8" width="8" height="3" fill={palette.mid} />
      <rect x="3" y="11" width="4" height="3" fill={palette.dark} />
      <rect x="9" y="11" width="4" height="3" fill={palette.dark} />
      <rect x="4" y="10" width="2" height="3" fill={palette.mid} />
      <rect x="10" y="10" width="2" height="3" fill={palette.mid} />
      <rect x="6" y="3" width="3" height="2" fill={palette.light} />
      <rect x="4" y="5" width="3" height="2" fill={palette.light} />
    </svg>
  );
}

export function MinecraftChestIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect x="1" y="2" width="14" height="12" fill="#8f5b28" stroke="#3c2610" strokeWidth="1" />
      <rect x="2" y="3" width="12" height="4" fill="#b47838" />
      <rect x="1" y="6" width="14" height="2" fill="#3c2610" />
      <rect x="7" y="5" width="2" height="4" fill="#e5e7eb" />
      <rect x="7" y="6" width="2" height="1" fill="#9ca3af" />
    </svg>
  );
}

export function MinecraftAnimal({ kind = "fox", size = 80 }: { kind?: string; size?: number }) {
  const bear = kind === "bear";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect width="16" height="16" fill={bear ? "#efe6cf" : "#d8eed9"} />
      {bear ? (
        <>
          <rect x="1" y="1" width="4" height="4" fill="#7c5234" />
          <rect x="11" y="1" width="4" height="4" fill="#7c5234" />
          <rect x="2" y="2" width="2" height="2" fill="#c79e79" />
          <rect x="12" y="2" width="2" height="2" fill="#c79e79" />
          <rect x="2" y="3" width="12" height="11" fill="#a8754b" />
          <rect x="3" y="4" width="10" height="2" fill="#bd895e" />
          <rect x="3" y="7" width="3" height="2" fill="#231f20" />
          <rect x="10" y="7" width="3" height="2" fill="#231f20" />
          <rect x="4" y="7" width="1" height="1" fill="#ffffff" />
          <rect x="11" y="7" width="1" height="1" fill="#ffffff" />
          <rect x="5" y="10" width="6" height="4" fill="#f3dfc1" />
          <rect x="7" y="10" width="2" height="2" fill="#2b1e16" />
          <rect x="6" y="12" width="4" height="1" fill="#4f3524" />
        </>
      ) : (
        <>
          <rect x="2" y="1" width="3" height="3" fill="#d96b27" />
          <rect x="11" y="1" width="3" height="3" fill="#d96b27" />
          <rect x="3" y="2" width="1" height="2" fill="#fce4c6" />
          <rect x="12" y="2" width="1" height="2" fill="#fce4c6" />
          <rect x="2" y="3" width="12" height="11" fill="#e67e30" />
          <rect x="2" y="10" width="5" height="4" fill="#fff7ea" />
          <rect x="9" y="10" width="5" height="4" fill="#fff7ea" />
          <rect x="6" y="11" width="4" height="3" fill="#fff7ea" />
          <rect x="3" y="7" width="3" height="2" fill="#1e293b" />
          <rect x="10" y="7" width="3" height="2" fill="#1e293b" />
          <rect x="3" y="7" width="1" height="1" fill="#ffffff" />
          <rect x="12" y="7" width="1" height="1" fill="#ffffff" />
          <rect x="6" y="9" width="4" height="3" fill="#f69b49" />
          <rect x="7" y="11" width="2" height="2" fill="#1f2937" />
        </>
      )}
      <rect x="0" y="0" width="16" height="16" fill="none" stroke="#47553f" strokeWidth="1" />
    </svg>
  );
}

export function MinecraftIsland() {
  return (
    <svg
      viewBox="0 0 600 280"
      className="island-art"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {/* Square pixelated clouds */}
      <g fill="#ffffff" opacity="0.9">
        <rect x="130" y="34" width="64" height="16" />
        <rect x="146" y="22" width="34" height="14" />
        <rect x="424" y="26" width="76" height="16" />
        <rect x="442" y="14" width="36" height="14" />
      </g>
      {/* Square Minecraft Sun */}
      <rect x="518" y="34" width="38" height="38" fill="#fde047" />
      <rect x="524" y="40" width="26" height="26" fill="#fef08a" />
      {/* Pixel water lagoon */}
      <rect x="140" y="216" width="390" height="36" fill="#38bdf8" opacity="0.55" />
      <rect x="164" y="224" width="340" height="24" fill="#60a5fa" opacity="0.45" />
      {/* Floating dirt/stone island base */}
      <rect x="176" y="182" width="296" height="36" fill="#8b5a3c" />
      <rect x="208" y="218" width="232" height="20" fill="#6b7280" />
      <rect x="248" y="238" width="152" height="14" fill="#4b5563" />
      <rect x="192" y="196" width="20" height="14" fill="#71462b" />
      <rect x="304" y="200" width="24" height="14" fill="#71462b" />
      <rect x="412" y="190" width="18" height="16" fill="#71462b" />
      {/* Lush green grass top layer */}
      <rect x="168" y="164" width="312" height="20" fill="#5da63e" />
      <rect x="180" y="168" width="288" height="10" fill="#74c24d" />
      <rect x="176" y="184" width="16" height="6" fill="#5da63e" />
      <rect x="236" y="184" width="22" height="8" fill="#5da63e" />
      <rect x="336" y="184" width="18" height="6" fill="#5da63e" />
      <rect x="434" y="184" width="20" height="7" fill="#5da63e" />
      {/* Oak Tree left */}
      <rect x="220" y="116" width="18" height="50" fill="#6e472b" />
      <rect x="194" y="76" width="70" height="44" fill="#3b8234" />
      <rect x="206" y="62" width="46" height="16" fill="#52a447" />
      <rect x="204" y="84" width="24" height="16" fill="#52a447" />
      {/* Birch/Oak sapling right */}
      <rect x="424" y="132" width="14" height="34" fill="#785135" />
      <rect x="404" y="100" width="54" height="34" fill="#46963d" />
      <rect x="414" y="88" width="34" height="14" fill="#66bb52" />
      {/* Wooden Adventure Cabin */}
      <rect x="308" y="102" width="84" height="62" fill="#c79458" />
      <rect x="308" y="102" width="84" height="8" fill="#9a6b38" />
      <rect x="298" y="88" width="104" height="16" fill="#8b4d2e" />
      <rect x="316" y="74" width="68" height="14" fill="#a25a37" />
      <rect x="334" y="62" width="32" height="12" fill="#8b4d2e" />
      {/* Cabin Door + Glowing Lantern Window */}
      <rect x="326" y="128" width="22" height="36" fill="#6b4226" />
      <rect x="342" y="144" width="4" height="4" fill="#fbbf24" />
      <rect x="360" y="122" width="20" height="20" fill="#fde68a" stroke="#6b4226" strokeWidth="3" />
      {/* Torch outside */}
      <rect x="288" y="146" width="6" height="18" fill="#784c2a" />
      <rect x="287" y="138" width="8" height="8" fill="#f97316" />
      <rect x="289" y="140" width="4" height="4" fill="#fef08a" />
      {/* Pixel golden stars floating */}
      <rect x="278" y="54" width="10" height="10" fill="#fbbf24" />
      <rect x="394" y="48" width="12" height="12" fill="#fde047" />
      {/* Grass flowers */}
      <rect x="190" y="156" width="8" height="8" fill="#ef4444" />
      <rect x="192" y="158" width="4" height="4" fill="#fef08a" />
      <rect x="454" y="156" width="8" height="8" fill="#facc15" />
    </svg>
  );
}

export function MinecraftGardenScene({
  stage,
  rest,
  celebrating,
}: {
  stage: number;
  rest: boolean;
  celebrating: boolean;
}) {
  const flowerColors = ["#f43f5e", "#facc15", "#38bdf8"];
  return (
    <svg
      className={celebrating ? "garden-scene is-celebrating" : "garden-scene"}
      viewBox="0 0 320 174"
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect x="0" y="0" width="320" height="174" fill={rest ? "#dbeafe" : "#dcfce7"} />
      {/* Square sun or moon */}
      <rect x="262" y="20" width="28" height="28" fill={rest ? "#cbd5e1" : "#facc15"} />
      <rect x="266" y="24" width="20" height="20" fill={rest ? "#e2e8f0" : "#fef08a"} />
      {/* Pixel cloud */}
      <g className="garden-cloud" fill="#ffffff">
        <rect x="24" y="26" width="54" height="14" />
        <rect x="36" y="18" width="28" height="10" />
      </g>
      {/* Dirt + grass meadow floor */}
      <rect x="0" y="140" width="320" height="34" fill="#85583a" />
      <rect x="0" y="132" width="320" height="12" fill="#5da63e" />
      <rect x="18" y="144" width="28" height="6" fill="#5da63e" />
      <rect x="122" y="144" width="34" height="6" fill="#5da63e" />
      <rect x="234" y="144" width="24" height="6" fill="#5da63e" />
      {/* Dirt path blocks */}
      <rect x="92" y="146" width="124" height="14" fill="#d6be8a" />
      {/* 3 Pixel flowers / saplings */}
      {[0, 1, 2].map((i) => {
        const x = 36 + i * 26;
        const lit = stage > i;
        return (
          <g key={i} className={lit ? "garden-flower blooming" : "garden-flower"}>
            <rect x={x} y="114" width="4" height="18" fill="#3b8234" />
            <rect x={x - 4} y="122" width="4" height="4" fill="#52a447" />
            {lit ? (
              <>
                <rect x={x - 5} y="102" width="14" height="12" fill={flowerColors[i]} />
                <rect x={x - 1} y="106" width="6" height="4" fill="#fef08a" />
              </>
            ) : (
              <rect x={x - 2} y="108" width="8" height="6" fill="#74c24d" />
            )}
          </g>
        );
      })}
      {/* Blocky Fox buddy */}
      <g className="garden-buddy">
        <rect x="226" y="116" width="22" height="10" fill="#e67e30" />
        <rect x="242" y="116" width="6" height="10" fill="#fff7ea" />
        <rect x="190" y="104" width="32" height="28" fill="#e67e30" />
        <rect x="196" y="112" width="20" height="18" fill="#fff7ea" />
        <rect x="184" y="64" width="10" height="10" fill="#c2591e" />
        <rect x="216" y="64" width="10" height="10" fill="#c2591e" />
        <rect x="184" y="72" width="42" height="34" fill="#e67e30" />
        <rect x="184" y="92" width="14" height="14" fill="#fff7ea" />
        <rect x="212" y="92" width="14" height="14" fill="#fff7ea" />
        <rect x="190" y="84" width="6" height="6" fill="#1e293b" />
        <rect x="214" y="84" width="6" height="6" fill="#1e293b" />
        <rect x="200" y="94" width="10" height="8" fill="#1e293b" />
      </g>
      {celebrating && (
        <g className="garden-sparkles" fill="#facc15">
          <rect x="148" y="64" width="8" height="8" />
          <rect x="256" y="70" width="8" height="8" />
          <rect x="172" y="48" width="6" height="6" />
        </g>
      )}
    </svg>
  );
}

export function MinecraftHabitSvg({ kind }: { kind: string }) {
  const art: Record<string, ReactNode> = {
    read: (
      <>
        <rect x="6" y="10" width="36" height="28" fill="#8b4513" />
        <rect x="9" y="13" width="14" height="22" fill="#fef3c7" />
        <rect x="25" y="13" width="14" height="22" fill="#fde68a" />
        <rect x="22" y="13" width="4" height="22" fill="#6b3410" />
        <rect x="12" y="18" width="8" height="3" fill="#475569" />
        <rect x="12" y="24" width="8" height="3" fill="#475569" />
        <rect x="28" y="18" width="8" height="3" fill="#7c3aed" />
        <rect x="28" y="24" width="8" height="3" fill="#7c3aed" />
      </>
    ),
    write: (
      <>
        <rect x="8" y="8" width="24" height="32" fill="#fef3c7" />
        <rect x="12" y="14" width="14" height="3" fill="#64748b" />
        <rect x="12" y="20" width="11" height="3" fill="#64748b" />
        <rect x="12" y="26" width="8" height="3" fill="#64748b" />
        <rect x="34" y="10" width="6" height="22" fill="#facc15" />
        <rect x="34" y="6" width="6" height="4" fill="#f472b6" />
        <rect x="34" y="32" width="6" height="4" fill="#334155" />
      </>
    ),
    school: (
      <>
        <rect x="6" y="18" width="36" height="24" fill="#b45309" />
        <rect x="10" y="10" width="28" height="8" fill="#d97706" />
        <rect x="19" y="28" width="10" height="14" fill="#451a03" />
        <rect x="10" y="24" width="6" height="6" fill="#bae6fd" />
        <rect x="32" y="24" width="6" height="6" fill="#bae6fd" />
        <rect x="20" y="12" width="8" height="6" fill="#fef08a" />
      </>
    ),
    bath: (
      <>
        <rect x="10" y="8" width="12" height="6" fill="#64748b" />
        <rect x="16" y="14" width="4" height="4" fill="#38bdf8" />
        <rect x="22" y="18" width="4" height="4" fill="#38bdf8" />
        <rect x="28" y="14" width="4" height="4" fill="#38bdf8" />
        <rect x="6" y="26" width="36" height="14" fill="#e2e8f0" />
        <rect x="10" y="28" width="28" height="6" fill="#7dd3fc" />
        <rect x="10" y="40" width="4" height="4" fill="#94a3b8" />
        <rect x="34" y="40" width="4" height="4" fill="#94a3b8" />
      </>
    ),
    sleep: (
      <>
        <rect x="4" y="24" width="40" height="14" fill="#78350f" />
        <rect x="6" y="20" width="36" height="10" fill="#dc2626" />
        <rect x="6" y="18" width="11" height="8" fill="#ffffff" />
        <rect x="32" y="4" width="10" height="10" fill="#fde047" />
        <rect x="36" y="4" width="6" height="6" fill="#1e293b" opacity="0.2" />
      </>
    ),
    bag: (
      <>
        <rect x="18" y="6" width="12" height="6" fill="#78350f" />
        <rect x="10" y="12" width="28" height="30" fill="#3b82f6" />
        <rect x="14" y="24" width="20" height="12" fill="#93c5fd" />
        <rect x="10" y="20" width="28" height="4" fill="#1d4ed8" />
      </>
    ),
    tidy: (
      <>
        <rect x="8" y="10" width="14" height="14" fill="#5da63e" />
        <rect x="26" y="10" width="14" height="14" fill="#fbbf24" />
        <rect x="8" y="26" width="32" height="14" fill="#b47838" />
        <rect x="8" y="30" width="32" height="3" fill="#451a03" />
        <rect x="22" y="29" width="4" height="6" fill="#e2e8f0" />
      </>
    ),
    family: (
      <>
        <rect x="6" y="10" width="16" height="16" fill="#fcd34d" />
        <rect x="26" y="10" width="16" height="16" fill="#fdba74" />
        <rect x="9" y="16" width="3" height="3" fill="#1e293b" />
        <rect x="16" y="16" width="3" height="3" fill="#1e293b" />
        <rect x="29" y="16" width="3" height="3" fill="#1e293b" />
        <rect x="36" y="16" width="3" height="3" fill="#1e293b" />
        <rect x="6" y="28" width="16" height="14" fill="#4ade80" />
        <rect x="26" y="28" width="16" height="14" fill="#38bdf8" />
      </>
    ),
    sport: (
      <>
        <rect x="22" y="6" width="10" height="10" fill="#facc15" />
        <rect x="16" y="16" width="14" height="14" fill="#38bdf8" />
        <rect x="8" y="20" width="8" height="4" fill="#fdba74" />
        <rect x="30" y="20" width="10" height="4" fill="#fdba74" />
        <rect x="16" y="30" width="5" height="12" fill="#475569" />
        <rect x="25" y="30" width="5" height="12" fill="#475569" />
      </>
    ),
    focus: (
      <>
        <rect x="12" y="8" width="24" height="32" fill="#fbbf24" />
        <rect x="16" y="12" width="16" height="24" fill="#ef4444" />
        <rect x="22" y="16" width="4" height="10" fill="#ffffff" />
        <rect x="22" y="22" width="8" height="4" fill="#ffffff" />
      </>
    ),
    "game-stop": (
      <>
        <rect x="6" y="18" width="36" height="18" fill="#475569" />
        <rect x="10" y="24" width="10" height="4" fill="#e2e8f0" />
        <rect x="13" y="21" width="4" height="10" fill="#e2e8f0" />
        <rect x="30" y="22" width="4" height="4" fill="#ef4444" />
        <rect x="34" y="26" width="4" height="4" fill="#22c55e" />
        <rect x="28" y="6" width="12" height="12" fill="#ef4444" />
        <rect x="31" y="9" width="6" height="6" fill="#ffffff" />
      </>
    ),
    review: (
      <>
        <rect x="6" y="8" width="26" height="18" fill="#fef3c7" />
        <rect x="10" y="13" width="16" height="3" fill="#475569" />
        <rect x="10" y="19" width="10" height="3" fill="#475569" />
        <rect x="16" y="26" width="26" height="16" fill="#bae6fd" />
        <rect x="20" y="31" width="16" height="3" fill="#1e3a8a" />
      </>
    ),
    meal: (
      <>
        <rect x="6" y="24" width="36" height="16" fill="#f8fafc" />
        <rect x="10" y="18" width="28" height="8" fill="#f59e0b" />
        <rect x="14" y="12" width="8" height="6" fill="#ef4444" />
        <rect x="26" y="12" width="8" height="6" fill="#22c55e" />
      </>
    ),
    morning: (
      <>
        <rect x="26" y="6" width="14" height="14" fill="#facc15" />
        <rect x="10" y="10" width="8" height="32" fill="#38bdf8" />
        <rect x="8" y="8" width="12" height="8" fill="#ffffff" />
        <rect x="22" y="24" width="12" height="14" fill="#bae6fd" />
      </>
    ),
  };

  return (
    <svg
      className="habit-picture"
      data-picture={kind}
      viewBox="0 0 48 48"
      width="38"
      height="38"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      {art[kind] || (
        <>
          <rect x="18" y="6" width="12" height="8" fill="#fbbf24" />
          <rect x="8" y="14" width="32" height="10" fill="#fbbf24" />
          <rect x="14" y="24" width="20" height="10" fill="#f59e0b" />
          <rect x="10" y="34" width="10" height="8" fill="#fbbf24" />
          <rect x="28" y="34" width="10" height="8" fill="#fbbf24" />
        </>
      )}
    </svg>
  );
}

export function MinecraftRewardSvg({ kind }: { kind: string }) {
  return (
    <svg
      viewBox="0 0 220 130"
      width="220"
      height="130"
      style={{ width: "100%", height: "100%" }}
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="14" y="10" width="192" height="110" fill="#e5f2dc" />
      <rect x="14" y="102" width="192" height="18" fill="#85583a" />
      <rect x="14" y="96" width="192" height="10" fill="#5da63e" />
      <rect x="174" y="20" width="12" height="12" fill="#facc15" />
      {kind === "tv" && (
        <>
          <rect x="56" y="26" width="108" height="68" fill="#334155" />
          <rect x="64" y="34" width="76" height="52" fill="#87ceeb" />
          <rect x="64" y="68" width="76" height="18" fill="#5da63e" />
          <rect x="104" y="52" width="22" height="18" fill="#fbbf24" />
          <rect x="148" y="42" width="8" height="8" fill="#ef4444" />
          <rect x="148" y="56" width="8" height="8" fill="#22c55e" />
        </>
      )}
      {kind === "game" && (
        <>
          <rect x="52" y="34" width="116" height="56" fill="#1e293b" />
          <rect x="52" y="34" width="24" height="56" fill="#38bdf8" />
          <rect x="144" y="34" width="24" height="56" fill="#ef4444" />
          <rect x="80" y="40" width="60" height="44" fill="#d9f99d" />
          <rect x="92" y="60" width="36" height="16" fill="#5da63e" />
          <rect x="60" y="54" width="8" height="8" fill="#0f172a" />
          <rect x="152" y="54" width="8" height="8" fill="#fef08a" />
        </>
      )}
      {kind === "book" && (
        <>
          <rect x="58" y="30" width="104" height="64" fill="#7c3aed" />
          <rect x="64" y="36" width="44" height="52" fill="#fef3c7" />
          <rect x="112" y="36" width="44" height="52" fill="#fde68a" />
          <rect x="72" y="46" width="28" height="6" fill="#a855f7" />
          <rect x="120" y="46" width="28" height="6" fill="#a855f7" />
          <rect x="72" y="60" width="24" height="6" fill="#64748b" />
          <rect x="120" y="60" width="24" height="6" fill="#64748b" />
        </>
      )}
      {kind === "art" && (
        <>
          <rect x="62" y="32" width="76" height="60" fill="#f3e8d2" />
          <rect x="72" y="42" width="14" height="14" fill="#ef4444" />
          <rect x="94" y="42" width="14" height="14" fill="#3b82f6" />
          <rect x="72" y="64" width="14" height="14" fill="#22c55e" />
          <rect x="94" y="64" width="14" height="14" fill="#facc15" />
          <rect x="146" y="28" width="10" height="64" fill="#9a6b38" />
          <rect x="146" y="22" width="10" height="10" fill="#38bdf8" />
        </>
      )}
      {kind === "outdoors" && (
        <>
          <rect x="64" y="48" width="12" height="48" fill="#6e472b" />
          <rect x="46" y="26" width="48" height="28" fill="#3b8234" />
          <rect x="108" y="54" width="52" height="42" fill="#d97706" />
          <rect x="118" y="38" width="32" height="18" fill="#b45309" />
          <rect x="128" y="70" width="14" height="26" fill="#fef3c7" />
        </>
      )}
      {kind === "icecream" && (
        <>
          <rect x="94" y="64" width="32" height="32" fill="#d97706" />
          <rect x="100" y="76" width="20" height="20" fill="#b45309" />
          <rect x="82" y="34" width="56" height="32" fill="#f8fafc" />
          <rect x="92" y="24" width="36" height="14" fill="#fda4af" />
          <rect x="104" y="18" width="10" height="8" fill="#ef4444" />
        </>
      )}
      {kind === "food" && (
        <>
          <rect x="70" y="52" width="80" height="44" fill="#d97706" />
          <rect x="70" y="38" width="80" height="16" fill="#ffffff" />
          <rect x="78" y="42" width="14" height="10" fill="#ef4444" />
          <rect x="104" y="42" width="14" height="10" fill="#ef4444" />
          <rect x="130" y="42" width="14" height="10" fill="#ef4444" />
        </>
      )}
      {kind === "toy" && (
        <>
          <rect x="60" y="60" width="44" height="36" fill="#ef4444" />
          <rect x="116" y="60" width="44" height="36" fill="#3b82f6" />
          <rect x="88" y="26" width="44" height="34" fill="#22c55e" />
          <rect x="96" y="20" width="10" height="6" fill="#16a34a" />
          <rect x="114" y="20" width="10" height="6" fill="#16a34a" />
        </>
      )}
      {kind === "music" && (
        <>
          <rect x="66" y="34" width="88" height="62" fill="#78350f" />
          <rect x="72" y="40" width="76" height="14" fill="#92400e" />
          <rect x="98" y="42" width="24" height="6" fill="#1e293b" />
          <rect x="140" y="20" width="8" height="16" fill="#a855f7" />
          <rect x="148" y="20" width="10" height="6" fill="#a855f7" />
        </>
      )}
      {kind === "gift" && (
        <>
          <rect x="70" y="46" width="80" height="50" fill="#b47838" />
          <rect x="66" y="36" width="88" height="16" fill="#ca8a42" />
          <rect x="70" y="54" width="80" height="6" fill="#451a03" />
          <rect x="104" y="46" width="12" height="16" fill="#e5e7eb" />
          <rect x="96" y="24" width="28" height="12" fill="#3dd8de" />
        </>
      )}
    </svg>
  );
}
