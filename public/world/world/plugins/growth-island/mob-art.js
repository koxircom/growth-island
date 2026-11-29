function svgUrl(svg) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function makeMobSvg(bg, shapes) {
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges"><rect width="16" height="16" rx="2" fill="${bg}"/>${shapes}</svg>`,
  );
}

const MOB_ART = {
  pig: makeMobSvg(
    "#dcfce7",
    `<rect x="3" y="4" width="10" height="8" fill="#f9a8d4"/>
     <rect x="3" y="4" width="10" height="1" fill="#fbcfe8"/>
     <rect x="4" y="6" width="2" height="2" fill="#ffffff"/>
     <rect x="4" y="7" width="1" height="1" fill="#1e293b"/>
     <rect x="10" y="6" width="2" height="2" fill="#ffffff"/>
     <rect x="11" y="7" width="1" height="1" fill="#1e293b"/>
     <rect x="5" y="8" width="6" height="4" fill="#f472b6"/>
     <rect x="6" y="9" width="1" height="2" fill="#9d174d"/>
     <rect x="9" y="9" width="1" height="2" fill="#9d174d"/>`,
  ),
  sheep: makeMobSvg(
    "#e0f2fe",
    `<rect x="2" y="3" width="12" height="10" fill="#f8fafc"/>
     <rect x="2" y="3" width="12" height="2" fill="#e2e8f0"/>
     <rect x="4" y="5" width="8" height="7" fill="#fde6d8"/>
     <rect x="5" y="7" width="1" height="1" fill="#1e293b"/>
     <rect x="10" y="7" width="1" height="1" fill="#1e293b"/>
     <rect x="6" y="10" width="4" height="2" fill="#f9a8d4"/>`,
  ),
  chicken: makeMobSvg(
    "#fef3c7",
    `<rect x="4" y="3" width="8" height="10" fill="#ffffff"/>
     <rect x="6" y="1" width="4" height="2" fill="#ef4444"/>
     <rect x="5" y="5" width="1" height="2" fill="#1e293b"/>
     <rect x="10" y="5" width="1" height="2" fill="#1e293b"/>
     <rect x="5" y="7" width="6" height="3" fill="#f59e0b"/>
     <rect x="7" y="10" width="2" height="3" fill="#dc2626"/>`,
  ),
  turtle: makeMobSvg(
    "#ccfbf1",
    `<rect x="3" y="4" width="10" height="7" fill="#15803d"/>
     <rect x="4" y="5" width="8" height="5" fill="#22c55e"/>
     <rect x="5" y="6" width="2" height="2" fill="#166534"/>
     <rect x="9" y="6" width="2" height="2" fill="#166534"/>
     <rect x="5" y="10" width="6" height="3" fill="#4ade80"/>
     <rect x="6" y="11" width="1" height="1" fill="#0f172a"/>
     <rect x="9" y="11" width="1" height="1" fill="#0f172a"/>`,
  ),
  bee: makeMobSvg(
    "#fef9c3",
    `<rect x="5" y="2" width="2" height="2" fill="#bfdbfe"/>
     <rect x="9" y="2" width="2" height="2" fill="#bfdbfe"/>
     <rect x="3" y="4" width="10" height="8" fill="#facc15"/>
     <rect x="6" y="4" width="2" height="8" fill="#451a03"/>
     <rect x="10" y="4" width="2" height="8" fill="#451a03"/>
     <rect x="4" y="7" width="2" height="2" fill="#0ea5e9"/>
     <rect x="4" y="6" width="1" height="1" fill="#ffffff"/>`,
  ),
  fox: makeMobSvg(
    "#dcfce7",
    `<rect x="3" y="2" width="3" height="2" fill="#c2410c"/>
     <rect x="10" y="2" width="3" height="2" fill="#c2410c"/>
     <rect x="3" y="4" width="10" height="8" fill="#f97316"/>
     <rect x="3" y="9" width="10" height="3" fill="#fff7ed"/>
     <rect x="4" y="7" width="2" height="2" fill="#1e293b"/>
     <rect x="10" y="7" width="2" height="2" fill="#1e293b"/>
     <rect x="7" y="10" width="2" height="2" fill="#1e293b"/>`,
  ),
  panda: makeMobSvg(
    "#dcfce7",
    `<rect x="3" y="2" width="3" height="3" fill="#1e293b"/>
     <rect x="10" y="2" width="3" height="3" fill="#1e293b"/>
     <rect x="3" y="4" width="10" height="9" fill="#ffffff"/>
     <rect x="4" y="6" width="3" height="3" fill="#1e293b"/>
     <rect x="9" y="6" width="3" height="3" fill="#1e293b"/>
     <rect x="5" y="7" width="1" height="1" fill="#ffffff"/>
     <rect x="10" y="7" width="1" height="1" fill="#ffffff"/>
     <rect x="7" y="9" width="2" height="2" fill="#0f172a"/>`,
  ),
  parrot: makeMobSvg(
    "#e0f2fe",
    `<rect x="6" y="1" width="4" height="3" fill="#ef4444"/>
     <rect x="4" y="4" width="8" height="8" fill="#ef4444"/>
     <rect x="4" y="10" width="8" height="3" fill="#2563eb"/>
     <rect x="4" y="6" width="2" height="2" fill="#f8fafc"/>
     <rect x="5" y="6" width="1" height="1" fill="#0f172a"/>
     <rect x="10" y="6" width="2" height="2" fill="#f8fafc"/>
     <rect x="10" y="6" width="1" height="1" fill="#0f172a"/>
     <rect x="6" y="7" width="4" height="3" fill="#facc15"/>`,
  ),
  dolphin: makeMobSvg(
    "#dbeafe",
    `<rect x="2" y="5" width="11" height="6" fill="#60a5fa"/>
     <rect x="6" y="3" width="3" height="2" fill="#3b82f6"/>
     <rect x="12" y="7" width="3" height="2" fill="#93c5fd"/>
     <rect x="4" y="9" width="8" height="2" fill="#eff6ff"/>
     <rect x="10" y="6" width="1" height="1" fill="#0f172a"/>`,
  ),
  snow_golem: makeMobSvg(
    "#e0f2fe",
    `<rect x="3" y="3" width="10" height="9" fill="#f97316"/>
     <rect x="4" y="4" width="8" height="7" fill="#fb923c"/>
     <rect x="5" y="5" width="2" height="2" fill="#431407"/>
     <rect x="9" y="5" width="2" height="2" fill="#431407"/>
     <rect x="5" y="9" width="6" height="1" fill="#431407"/>
     <rect x="4" y="12" width="8" height="2" fill="#f8fafc"/>`,
  ),
  villager: makeMobSvg(
    "#fef3c7",
    `<rect x="4" y="2" width="8" height="11" fill="#d9a074"/>
     <rect x="4" y="2" width="8" height="2" fill="#a16207"/>
     <rect x="5" y="5" width="6" height="1" fill="#451a03"/>
     <rect x="5" y="6" width="2" height="2" fill="#15803d"/>
     <rect x="9" y="6" width="2" height="2" fill="#15803d"/>
     <rect x="7" y="8" width="2" height="4" fill="#b45309"/>`,
  ),
  creeper: makeMobSvg(
    "#dcfce7",
    `<rect x="3" y="3" width="10" height="10" fill="#22c55e"/>
     <rect x="4" y="4" width="2" height="2" fill="#16a34a"/>
     <rect x="10" y="4" width="2" height="2" fill="#16a34a"/>
     <rect x="4" y="5" width="3" height="3" fill="#0f172a"/>
     <rect x="9" y="5" width="3" height="3" fill="#0f172a"/>
     <rect x="7" y="8" width="2" height="2" fill="#0f172a"/>
     <rect x="5" y="9" width="6" height="3" fill="#0f172a"/>
     <rect x="7" y="11" width="2" height="1" fill="#22c55e"/>`,
  ),
  iron_golem: makeMobSvg(
    "#f1f5f9",
    `<rect x="3" y="2" width="10" height="11" fill="#cbd5e1"/>
     <rect x="5" y="2" width="4" height="3" fill="#65a30d"/>
     <rect x="4" y="6" width="2" height="2" fill="#991b1b"/>
     <rect x="10" y="6" width="2" height="2" fill="#991b1b"/>
     <rect x="7" y="7" width="2" height="5" fill="#94a3b8"/>
     <rect x="5" y="11" width="6" height="1" fill="#64748b"/>`,
  ),
  enderman: makeMobSvg(
    "#ede9fe",
    `<rect x="3" y="3" width="10" height="10" fill="#18181b"/>
     <rect x="4" y="7" width="3" height="2" fill="#e879f9"/>
     <rect x="9" y="7" width="3" height="2" fill="#e879f9"/>
     <rect x="5" y="7" width="1" height="2" fill="#ffffff"/>
     <rect x="10" y="7" width="1" height="2" fill="#ffffff"/>`,
  ),
  ender_dragon: makeMobSvg(
    "#2e1065",
    `<rect x="3" y="2" width="2" height="2" fill="#4c1d95"/>
     <rect x="11" y="2" width="2" height="2" fill="#4c1d95"/>
     <rect x="3" y="4" width="10" height="8" fill="#18181b"/>
     <rect x="4" y="7" width="3" height="2" fill="#d946ef"/>
     <rect x="9" y="7" width="3" height="2" fill="#d946ef"/>
     <rect x="5" y="10" width="6" height="3" fill="#27272a"/>
     <rect x="6" y="11" width="1" height="1" fill="#a855f7"/>
     <rect x="9" y="11" width="1" height="1" fill="#a855f7"/>`,
  ),
};

export function mobArtDataUrl(mobId) {
  return MOB_ART[mobId] || MOB_ART.pig;
}
