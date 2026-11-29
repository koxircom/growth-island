function svgUrl(svg) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function makeFishSvg({ body, shade, belly, fin, eye = "#0f172a", aura = "", crest = "", shell = false }) {
  const shapes = shell
    ? `
      <rect x="4" y="4" width="8" height="8" fill="${body}"/>
      <rect x="3" y="6" width="10" height="5" fill="${body}"/>
      <rect x="5" y="3" width="6" height="2" fill="${fin}"/>
      <rect x="6" y="6" width="5" height="4" fill="${belly}"/>
      <rect x="7" y="7" width="3" height="2" fill="${shade}"/>
      <rect x="5" y="10" width="6" height="2" fill="${shade}"/>
    `
    : `
      ${aura ? `<rect x="2" y="4" width="12" height="8" fill="${aura}" opacity="0.28"/>` : ""}
      <rect x="4" y="5" width="7" height="6" fill="${body}"/>
      <rect x="3" y="6" width="9" height="4" fill="${body}"/>
      <rect x="4" y="5" width="6" height="1" fill="${shade}"/>
      <rect x="4" y="10" width="6" height="1" fill="${belly}"/>
      <rect x="11" y="6" width="2" height="4" fill="${fin}"/>
      <rect x="13" y="5" width="2" height="2" fill="${fin}"/>
      <rect x="13" y="9" width="2" height="2" fill="${fin}"/>
      <rect x="6" y="3" width="4" height="2" fill="${fin}"/>
      <rect x="6" y="11" width="3" height="2" fill="${fin}"/>
      ${crest}
      <rect x="5" y="7" width="1" height="1" fill="#ffffff"/>
      <rect x="5" y="8" width="1" height="1" fill="${eye}"/>
    `;
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges"><rect width="16" height="16" rx="2" fill="#e0f2fe"/>${shapes}</svg>`,
  );
}

const FISH_ART = {
  sardine: makeFishSvg({ body: "#94a3b8", shade: "#475569", belly: "#e2e8f0", fin: "#64748b" }),
  clownfish: makeFishSvg({
    body: "#f97316",
    shade: "#c2410c",
    belly: "#fed7aa",
    fin: "#ea580c",
    crest: '<rect x="7" y="6" width="1" height="4" fill="#ffffff"/><rect x="10" y="6" width="1" height="4" fill="#ffffff"/>',
  }),
  puffer: makeFishSvg({
    body: "#facc15",
    shade: "#ca8a04",
    belly: "#fef9c3",
    fin: "#38bdf8",
    crest: '<rect x="3" y="4" width="1" height="1" fill="#ca8a04"/><rect x="10" y="4" width="1" height="1" fill="#ca8a04"/><rect x="3" y="11" width="1" height="1" fill="#ca8a04"/>',
  }),
  star_shell: makeFishSvg({ body: "#f472b6", shade: "#be185d", belly: "#fce7f3", fin: "#facc15", shell: true }),
  silver_crucian: makeFishSvg({ body: "#cbd5e1", shade: "#64748b", belly: "#f8fafc", fin: "#34d399", aura: "#bbf7d0" }),
  amber_lantern: makeFishSvg({
    body: "#d97706",
    shade: "#78350f",
    belly: "#fde68a",
    fin: "#f59e0b",
    crest: '<rect x="2" y="5" width="2" height="1" fill="#f59e0b"/><rect x="1" y="6" width="2" height="2" fill="#fef08a"/>',
  }),
  moon_koi: makeFishSvg({
    body: "#ffffff",
    shade: "#ef4444",
    belly: "#fee2e2",
    fin: "#fb923c",
    crest: '<rect x="6" y="6" width="2" height="2" fill="#ef4444"/><rect x="9" y="8" width="2" height="2" fill="#1e293b"/>',
  }),
  jade_grouper: makeFishSvg({ body: "#10b981", shade: "#047857", belly: "#a7f3d0", fin: "#0d9488", aura: "#6ee7b7" }),
  gold_bream: makeFishSvg({
    body: "#eab308",
    shade: "#a16207",
    belly: "#fef08a",
    fin: "#f59e0b",
    aura: "#fde047",
    crest: '<rect x="5" y="2" width="1" height="2" fill="#fde047"/><rect x="7" y="1" width="1" height="3" fill="#fde047"/><rect x="9" y="2" width="1" height="2" fill="#fde047"/>',
  }),
  sapphire_marlin: makeFishSvg({
    body: "#2563eb",
    shade: "#1e3a8a",
    belly: "#bfdbfe",
    fin: "#38bdf8",
    aura: "#93c5fd",
    crest: '<rect x="1" y="7" width="3" height="2" fill="#1d4ed8"/>',
  }),
  star_whale: makeFishSvg({
    body: "#3b82f6",
    shade: "#1d4ed8",
    belly: "#dbeafe",
    fin: "#facc15",
    aura: "#fcd34d",
    crest: '<rect x="7" y="1" width="1" height="2" fill="#7dd3fc"/><rect x="6" y="1" width="1" height="1" fill="#bae6fd"/><rect x="8" y="1" width="1" height="1" fill="#bae6fd"/>',
  }),
  dragon_arowana: makeFishSvg({
    body: "#7c3aed",
    shade: "#4c1d95",
    belly: "#f5d0fe",
    fin: "#facc15",
    eye: "#ef4444",
    aura: "#f472b6",
    crest: '<rect x="5" y="2" width="2" height="2" fill="#facc15"/><rect x="8" y="2" width="2" height="2" fill="#f472b6"/><rect x="2" y="10" width="2" height="1" fill="#facc15"/>',
  }),
};

export function fishArtDataUrl(fishId) {
  return FISH_ART[fishId] || FISH_ART.sardine;
}

function makeRodSvg(pole, tip, glow = "") {
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">
      <rect width="16" height="16" rx="2" fill="#f1f5f9"/>
      ${glow ? `<rect x="9" y="1" width="5" height="5" fill="${glow}" opacity="0.35"/>` : ""}
      <rect x="2" y="12" width="2" height="2" fill="#451a03"/>
      <rect x="4" y="10" width="2" height="2" fill="${pole}"/>
      <rect x="6" y="8" width="2" height="2" fill="${pole}"/>
      <rect x="8" y="6" width="2" height="2" fill="${pole}"/>
      <rect x="10" y="4" width="2" height="2" fill="${pole}"/>
      <rect x="11" y="3" width="2" height="2" fill="${tip}"/>
      <rect x="12" y="5" width="1" height="6" fill="#64748b"/>
      <rect x="11" y="11" width="3" height="2" fill="#ef4444"/>
      <rect x="11" y="13" width="3" height="1" fill="#ffffff"/>
    </svg>`,
  );
}

const ROD_ART = {
  rod_bamboo: makeRodSvg("#c89b54", "#65a30d"),
  rod_bronze: makeRodSvg("#b45309", "#38bdf8"),
  rod_emerald: makeRodSvg("#059669", "#facc15", "#6ee7b7"),
  rod_amethyst: makeRodSvg("#7c3aed", "#f472b6", "#f472b6"),
  rod_dragon: makeRodSvg("#312e81", "#fbbf24", "#fbbf24"),
};

export function rodArtDataUrl(rodId) {
  return ROD_ART[rodId] || ROD_ART.rod_bamboo;
}
