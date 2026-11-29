import * as THREE from "three";
import { BoxBatch } from "@engine/world/blocks.js";
import { buildTufts } from "@engine/world/landscape.js";
import { buildIsland, inRect } from "@engine/world/terrain.js";
import { rng } from "@engine/world/textures.js";
import { boot } from "./island-data.js";
import {
  BADGE_WALL_POS,
  COURT,
  DECOR,
  DRAGON_SANCTUARY,
  FISHING_POS,
  FOUNTAIN_POS,
  GARDEN_POS,
  HOME_GATE_POS,
  HOUSE,
  HOUSE_COLOR,
  HOUSE_STYLE,
  ISLAND,
  MOBS_POS,
  POOL,
  POOL_LADDER,
  POOL_LAMPS,
  RIM,
  STUDIO_POS,
  TERRAIN,
  TERRITORY_LEVEL,
  TERRITORY_TABLE_POS,
  TREES,
} from "./layout.js";
import { buildOuter, PIER } from "./terry-outer.js";
import { buildMountain } from "./terry-mountain.js";
import { createCar } from "./terry-car.js";
import { buildFloorPlants } from "./terry-plants.js";
import { buildBasketballCourt, drawCourtMap } from "./terry-court.js";
import { buildPoolBasin, buildPoolFurnishings, definePoolBlocks } from "./terry-pool.js";
import { createWorldMobsManager } from "./world-mobs.js";
import { createWorldAngler } from "./world-angler.js";

const ACCENT_HEX = {
  blue: 3900118,
  red: 13191754,
  green: 5023308,
  yellow: 15381256,
  purple: 9133302,
  white: 15263456,
};

const POOL_APRON = POOL ? { x0: POOL.x0 - 1, x1: POOL.x1 + 1, z0: POOL.z0 - 1, z1: POOL.z1 + 1 } : null;
const POOL_DECK = POOL ? { x0: POOL.x0, x1: POOL.x1, z0: 21, z1: POOL.z0 - 1 } : null;

function surfaceAt(x, z, edgeDist) {
  if (inRect(HOUSE, x, z)) return "house_floor";
  if (POOL_APRON && inRect(POOL_APRON, x, z)) return "travertine";
  if (POOL_DECK && inRect(POOL_DECK, x, z)) return "deck";
  if (edgeDist < 2) return "sand";
  if (
    (Math.abs(x - 0.5) <= 1.2 && z >= -16 && z <= 18) ||
    (Math.abs(z - 2.5) <= 1.2 && x >= -12 && x <= 12) ||
    (Math.abs(z - -9.5) <= 1.2 && x >= -14 && x <= 14) ||
    (z >= 5 && z <= 7 && x >= -20 && x <= 0)
  ) {
    return "pavers";
  }
  if (Math.hypot(x - 0.5, z - 1.5) <= 2.8) return "travertine";
  if (TERRITORY_LEVEL >= 2 && z >= 1 && z <= 3 && x >= -30 && x <= -12) return "pavers";
  if (TERRITORY_LEVEL >= 3 && x >= -13 && x <= -11 && z >= 7 && z <= 22) return "pavers";
  if (
    TERRITORY_LEVEL >= 4 &&
    ((z >= 1 && z <= 3 && x >= 12 && x <= 21) ||
      (x >= 21 && x <= 32 && z >= -19 && z <= -12) ||
      (x >= 24 && x <= 27 && z >= -12 && z <= -4))
  ) {
    return "pavers";
  }
  if (
    TERRITORY_LEVEL >= 5 &&
    ((x >= 7 && x <= 9 && z >= -29 && z <= -9) || (x >= 4 && x <= 9 && z >= -30 && z <= -27))
  ) {
    return "pavers";
  }
  if (TERRITORY_LEVEL >= 6 && x >= 18 && x <= 33 && z >= 19 && z <= 25) return "travertine";
  if (TERRITORY_LEVEL >= 7 && DRAGON_SANCTUARY && x >= 34 && x <= 48 && z >= -38 && z <= -24) {
    return "deepslate";
  }
  if (TERRAIN === "snow") return "snow_top";
  if (TERRAIN === "desert") return "sand";
  return "grass";
}

function fillGroundStrip(grid, x0, x1, z0, z1, tile = "pavers") {
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      if (!grid.get(x, -1, z)) {
        grid.set(x, -1, z, tile);
        grid.set(x, -2, z, "dirt");
        grid.set(x, -3, z, "stone");
        grid.set(x, -4, z, "stone");
      }
    }
  }
}

function buildIslandTrees(grid, layer, coords, foliageResolver) {
  const batch = new BoxBatch(layer);
  const rand = rng(716);
  const treeBounds = [];
  const tops = [];
  const isDesert = TERRAIN === "desert";

  for (let idx = 0; idx < coords.length; idx++) {
    let [tx, tz] = coords[idx];
    let guard = 0;
    while (!grid.get(tx, -1, tz) && guard++ < 32) {
      tx += Math.sign(-tx);
      tz += Math.sign(-tz);
    }
    if (!grid.get(tx, -1, tz)) continue;
    const cx = tx + 0.5;
    const cz = tz + 0.5;
    const trunkH = isDesert ? 5.2 + rand() * 1.4 : 4.2 + rand() * 1.2;
    const crownW = isDesert ? 3.8 + rand() * 0.6 : 4.7 + rand();
    const foliageMat = typeof foliageResolver === "function" ? foliageResolver(idx) : foliageResolver;
    batch.box(cx, 0, cz, 0.8, trunkH + 0.35, 0.8, { tex: isDesert ? "palm" : "log", top: "log_top" });
    const crowns = isDesert
      ? [
          [cx, trunkH - 0.1, cz, crownW, 0.9, crownW * 0.9],
          [cx, trunkH + 0.75, cz, crownW * 0.62, 0.85, crownW * 0.62],
        ]
      : [
          [cx, trunkH - 0.25, cz, crownW, 1.8, crownW * 0.91],
          [cx + 0.4, trunkH + 1.2, cz - 0.25, crownW * 0.76, 1.65, crownW * 0.82],
          [cx - 0.22, trunkH + 2.6, cz + 0.22, crownW * 0.46, 1.05, crownW * 0.5],
        ];
    for (const [bx, by, bz, bw, bh, bd] of crowns) {
      batch.box(bx, by, bz, bw, bh, bd, foliageMat);
      grid.fill(
        Math.floor(bx - bw / 2),
        Math.floor(by),
        Math.floor(bz - bd / 2),
        Math.ceil(bx + bw / 2),
        Math.round(by + bh),
        Math.ceil(bz + bd / 2),
        "hedge",
        "forestCollision",
      );
      tops.push({
        x0: Math.floor(bx - bw / 2),
        x1: Math.ceil(bx + bw / 2),
        z0: Math.floor(bz - bd / 2),
        z1: Math.ceil(bz + bd / 2),
        y: Math.round(by + bh),
        site: "tree",
      });
    }
    for (let y = 0; y < Math.ceil(trunkH); y++) {
      grid.set(tx, y, tz, "log", "forestCollision");
    }
    treeBounds.push({ x: cx, z: cz, height: trunkH + 3.6 });
  }
  return { batch, treeBounds, tops };
}

function defineHouseBlocks(grid, accentHex) {
  grid.define("house_floor", { tex: { all: "greige_floor" }, merge: true });
  grid.define("snow_top", { tex: { top: "white", side: "dirt", bottom: "dirt" }, tint: 15922939 });
  const inside = (x, y, z) =>
    x >= HOUSE.x0 && x < HOUSE.x1 && z >= HOUSE.z0 && z < HOUSE.z1 && y >= 0 && y < HOUSE.height;

  if (HOUSE_STYLE === "cottage") {
    grid.define("house_wall", {
      tex: (face, x, y, z) => (inside(x + face.n[0], y, z + face.n[2]) ? "wood_panel" : "white_brick"),
      merge: true,
    });
    grid.define("house_roof", {
      tex: { top: "roof", side: "roof", bottom: "wood_panel" },
      tint: accentHex,
      merge: true,
    });
  } else if (HOUSE_STYLE === "castle") {
    grid.define("house_wall", {
      tex: (face, x, y, z) => {
        const corner = (x === HOUSE.x0 - 1 || x === HOUSE.x1) && (z === HOUSE.z0 - 1 || z === HOUSE.z1);
        return inside(x + face.n[0], y, z + face.n[2]) ? "wood_panel" : corner ? "deepslate" : "stone";
      },
      merge: true,
    });
    grid.define("house_roof", {
      tex: { top: "deepslate", side: "deepslate", bottom: "stone" },
      tint: accentHex,
      merge: true,
    });
  } else {
    grid.define("house_wall", {
      tex: (face, x, y, z) => (inside(x + face.n[0], y, z + face.n[2]) ? "wood_panel" : "log"),
      merge: true,
    });
    grid.define("house_roof", {
      tex: { top: "wood_floor", side: "wood_floor", bottom: "wood_panel" },
      tint: accentHex,
      merge: true,
    });
  }
}

function buildHouseShell(grid) {
  const { x0, x1, z0, z1, height } = HOUSE;
  const winY = (y) => y >= 1 && y <= 2;
  for (let y = 0; y < height; y++) {
    for (let x = x0 - 1; x <= x1; x++) {
      const winN = winY(y) && (x === -1 || x === 1 || x === 2);
      grid.set(x, y, z0 - 1, winN ? "glass" : "house_wall", "wallN");
      const door = (x === 0 || x === 1) && y < 3;
      const winS = winY(y) && (x === -3 || x === 3);
      grid.set(x, y, z1, door ? null : winS ? "glass" : "house_wall", "wallS");
    }
    for (let z = z0; z < z1; z++) {
      const winSide = winY(y) && z >= -21 && z <= -19;
      grid.set(x0 - 1, y, z, winSide ? "glass" : "house_wall", "wallW");
      grid.set(x1, y, z, winSide ? "glass" : "house_wall", "wallE");
    }
  }
  for (let x = x0 - 1; x <= x1; x++) {
    for (let z = z0 - 1; z <= z1; z++) {
      const edge = x === x0 - 1 || x === x1 || z === z0 - 1 || z === z1;
      const crenel = HOUSE_STYLE === "castle" && edge && (x + z) % 2 === 0;
      grid.set(x, height, z, "house_roof", "roof");
      if (crenel) grid.set(x, height + 1, z, "house_wall", "roof");
    }
  }
}

function build({ grid, layer, materials, stage }) {
  const accentHex = ACCENT_HEX[HOUSE_COLOR] || ACCENT_HEX.blue;
  defineHouseBlocks(grid, accentHex);
  if (POOL) definePoolBlocks(grid);

  buildIsland(grid, ISLAND, { surfaceAt, corner: 6, wobble: 0.4 });
  if (TERRITORY_LEVEL >= 2) fillGroundStrip(grid, -30, -27, 0, 4, "pavers");
  if (POOL) {
    fillGroundStrip(grid, POOL.x0 - 1, POOL.x1, POOL.z0 - 1, POOL.z1, "travertine");
    fillGroundStrip(grid, POOL.x0, POOL.x1 - 1, 20, POOL.z0 - 1, "deck");
    buildPoolBasin(grid, POOL);
  }
  if (TERRITORY_LEVEL >= 4) fillGroundStrip(grid, 20, 34, -19, 10, "pavers");
  if (TERRITORY_LEVEL >= 5) fillGroundStrip(grid, 4, 9, -30, -26, "pavers");
  if (TERRITORY_LEVEL >= 7 && DRAGON_SANCTUARY) {
    fillGroundStrip(grid, 34, 48, -38, -24, "deepslate");
    fillGroundStrip(grid, 26, 34, -30, -24, "pavers");
  }
  buildHouseShell(grid);

  const forest = buildIslandTrees(grid, layer, TREES, (idx) =>
    TERRAIN === "sakura"
      ? { tex: "foliage", tint: [16037576, 16239320, 15638198][idx % 3] }
      : TERRAIN === "snow"
        ? { tex: "foliage", tint: [15331829, 14674415, 15923194][idx % 3] }
        : TERRAIN === "desert"
          ? { tex: "leaves_olive", tint: [10401904, 9283679, 11585661][idx % 3] }
          : { tex: "hedge", tint: [9284241, 11058584, 10401691][idx % 3] },
  );

  const batch = new BoxBatch(layer);
  const obstacles = [];
  const hotspots = [];
  const planes = [];
  const bakes = [];
  const sites = [];

  const addHotspot = (id, x, y, z, w, h, d) => {
    hotspots.push({
      id,
      box: new THREE.Box3(
        new THREE.Vector3(x - w / 2, y, z - d / 2),
        new THREE.Vector3(x + w / 2, y + h, z + d / 2),
      ),
    });
  };
  const addObstacle = (x, z, w, d, level = 0) => {
    obstacles.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, level });
  };

  const mat = {
    oak: { tex: "wood_panel" },
    floor: { tex: "wood_floor" },
    log: { tex: "log", top: "log_top" },
    stone: { tex: "stone" },
    slate: { tex: "deepslate" },
    steel: { tex: "steel" },
    books: { tex: "bookshelf", top: "wood_panel" },
    terracotta: { tex: "terracotta" },
    gold: { tex: "paint", tint: 16237873 },
    emerald: { tex: "paint", tint: 3966247 },
    sea: { tex: "paint", tint: 5223392 },
    accent: { tex: "paint", tint: accentHex },
    linen: { tex: "linen" },
    ember: { tex: "paint", tint: 16747563, emissive: 1 },
    lantern: { tex: "paint", tint: 16769154, emissive: 1 },
    crystal: { tex: "paint", tint: 12746239, emissive: 1.5 },
    marble: { tex: "travertine" },
    slateFrame: { tex: "paint", tint: 4540754 },
  };

  // House interior furnishings
  batch.box(0.5, 0, -20, 4.2, 0.04, 3.2, mat.accent);
  batch.box(-2.5, 0, -22.2, 2.2, 0.42, 1.4, mat.oak);
  batch.box(-3.2, 0.42, -22.2, 0.55, 0.16, 1.2, mat.linen);
  batch.box(-2.2, 0.42, -22.2, 1.45, 0.14, 1.25, mat.accent);
  addObstacle(-2.5, -22.2, 2.3, 1.5);
  batch.box(2.7, 0, -23.4, 2.2, 2.2, 0.7, mat.books);
  addObstacle(2.7, -23.4, 2.3, 0.85);
  batch.box(2.3, 0.7, -18.8, 1.5, 0.1, 1.1, mat.floor);
  for (const dx of [-0.6, 0.6]) batch.box(2.3 + dx, 0, -18.8, 0.14, 0.7, 0.9, mat.slate);
  batch.box(2.3, 0, -17.85, 0.55, 0.45, 0.55, mat.oak);
  batch.box(2.3, 0, -19.75, 0.55, 0.45, 0.55, mat.oak);
  addObstacle(2.3, -18.8, 1.7, 2.4);
  batch.box(-3.1, 0, -17.6, 0.25, 1.5, 0.25, mat.log);
  batch.box(-3.1, 1.5, -17.6, 0.48, 0.42, 0.48, mat.lantern);
  addObstacle(-3.1, -17.6, 0.6, 0.6);
  bakes.push({ id: "house-lamp", position: [-3.1, 2.2, -17.6], power: 3, radius: 11 });
  bakes.push({ id: "house-fill", position: [0.5, 3.6, -20], power: 1.8, radius: 10 });
  batch.box(0.5, 0, -15.3, 2.6, 0.18, 1.2, mat.marble);

  // Tasks Camp
  batch.box(-11, 0, 2.5, 1.8, 0.2, 1.8, mat.slate);
  batch.box(-11, 0.2, 2.5, 0.85, 0.25, 0.85, mat.log);
  batch.box(-11, 0.42, 2.5, 0.5, 0.42, 0.5, mat.ember);
  batch.box(-12.9, 0, 2.5, 1.1, 0.95, 1.1, mat.oak);
  batch.box(-12.9, 0.95, 2.5, 1.16, 0.12, 1.16, mat.terracotta);
  batch.box(-9, 0, 2.2, 0.4, 0.45, 1.8, mat.log);
  addObstacle(-11, 2.5, 2.1, 2.1);
  addObstacle(-12.9, 2.5, 1.3, 1.3);
  addObstacle(-9, 2.2, 0.6, 2);
  addHotspot("tasks", -11, 0, 2.5, 4.4, 2.4, 4.4);

  // Star Chest
  batch.box(0.5, 0, 1.5, 2.6, 0.35, 2.6, mat.marble);
  batch.box(0.5, 0.35, 1.5, 1.5, 1.05, 1.15, mat.oak);
  batch.box(0.5, 1.15, 1.5, 1.56, 0.16, 1.22, mat.slate);
  batch.box(0.5, 0.85, 2.1, 0.28, 0.38, 0.12, mat.gold);
  addObstacle(0.5, 1.5, 2.8, 2.8);
  addHotspot("jar", 0.5, 0, 1.5, 3.6, 2.4, 3.6);

  // Rewards Exchange
  batch.box(12, 0, 2.5, 3.2, 1.05, 1.4, mat.oak);
  batch.box(12, 1.05, 2.5, 3.35, 0.15, 1.55, mat.floor);
  for (const x of [10.55, 13.45]) {
    batch.box(x, 0, 1.9, 0.25, 3, 0.25, mat.log);
    batch.box(x, 0, 3.1, 0.25, 3, 0.25, mat.log);
  }
  batch.box(12, 3, 2.5, 3.6, 0.45, 2.3, mat.terracotta);
  batch.box(12, 2.7, 3.45, 0.45, 0.45, 0.45, mat.lantern);
  addObstacle(12, 2.5, 3.4, 1.8);
  addHotspot("rewards", 12, 0, 2.5, 4.4, 3, 3.6);

  // Territory Sandtable
  const tx = TERRITORY_TABLE_POS.x;
  const tz = TERRITORY_TABLE_POS.z;
  batch.box(tx, 0, tz, 4.4, 0.22, 3.8, mat.marble);
  for (const dx of [-1.45, 1.45]) {
    for (const dz of [-1.15, 1.15]) {
      batch.box(tx + dx, 0.22, tz + dz, 0.24, 0.72, 0.24, mat.log);
    }
  }
  batch.box(tx, 0.94, tz, 3.4, 0.18, 2.8, mat.oak);
  batch.box(tx, 1.12, tz, 3, 0.08, 2.4, mat.sea);
  const mapW = 1.05 + Math.min(6, TERRITORY_LEVEL) * 0.25;
  const mapD = 0.85 + Math.min(6, TERRITORY_LEVEL) * 0.2;
  batch.box(tx, 1.2, tz, mapW, 0.16, mapD, mat.emerald);
  batch.box(tx, 1.36, tz - 0.15, 0.48, 0.36, 0.42, mat.accent);
  batch.box(tx + 0.18, 1.72, tz - 0.15, 0.07, 0.65, 0.07, mat.gold);
  batch.box(tx + 0.34, 2.12, tz - 0.15, 0.36, 0.24, 0.06, mat.gold);
  if (TERRITORY_LEVEL >= 2) batch.box(tx - 1.05, 1.2, tz + 0.1, 0.42, 0.14, 0.18, mat.floor);
  if (TERRITORY_LEVEL >= 3) batch.box(tx - 0.35, 1.21, tz + 0.62, 0.45, 0.16, 0.25, mat.sea);
  if (TERRITORY_LEVEL >= 4) batch.box(tx + 0.9, 1.2, tz + 0.05, 0.45, 0.16, 0.48, mat.terracotta);
  if (TERRITORY_LEVEL >= 5) batch.box(tx + 0.1, 1.36, tz - 0.75, 0.78, 0.56, 0.52, mat.stone);
  if (TERRITORY_LEVEL >= 6) batch.box(tx + 0.92, 1.26, tz + 0.68, 0.32, 0.34, 0.32, mat.gold);
  if (TERRITORY_LEVEL >= 7) batch.box(tx + 0.92, 1.36, tz - 0.68, 0.36, 0.42, 0.36, mat.crystal);
  batch.box(tx + 1.85, 0.22, tz + 1.45, 0.2, 2.3, 0.2, mat.slate);
  batch.box(tx + 1.85, 2.52, tz + 1.45, 0.42, 0.42, 0.42, mat.lantern);
  bakes.push({ id: "territory-table-lamp", position: [tx + 1.85, 2.6, tz + 1.45], power: 1.4, radius: 7 });
  addObstacle(tx, tz, 4.5, 3.9);
  addHotspot("tower", tx, 0, tz, 5.2, 3.4, 4.6);

  // Star Sea Fishing Stall (at pier or west shore)
  const fx = FISHING_POS.x;
  const fz = FISHING_POS.z;
  const fBaseY = TERRITORY_LEVEL >= 2 ? PIER.deck + 0.08 : 0;
  batch.box(fx, fBaseY, fz - 1.25, 1.6, 0.85, 0.7, mat.oak);
  batch.box(fx + 0.55, fBaseY + 0.85, fz - 1.25, 0.14, 1.5, 0.14, mat.log);
  batch.box(fx - 0.35, fBaseY + 0.85, fz - 1.25, 0.42, 0.42, 0.42, mat.sea);
  batch.box(fx + 0.55, fBaseY + 2.35, fz - 1.25, 0.36, 0.36, 0.36, mat.lantern);
  if (TERRITORY_LEVEL < 2) {
    addObstacle(fx, fz - 1.25, 1.8, 0.9);
  }
  addHotspot("fishing", fx, fBaseY, fz, 3.8, 2.8, 3.8);

  // World Characters Summon Pedestal
  const mx = MOBS_POS.x;
  const mz = MOBS_POS.z;
  batch.box(mx, 0, mz, 2.4, 0.24, 2.4, mat.marble);
  batch.box(mx, 0.24, mz, 1.3, 1.05, 1.3, mat.slate);
  batch.box(mx, 1.29, mz, 0.52, 0.52, 0.52, mat.crystal);
  batch.box(mx - 0.95, 0.24, mz + 0.85, 0.22, 1.8, 0.22, mat.log);
  batch.box(mx - 0.95, 2.04, mz + 0.85, 0.4, 0.4, 0.4, mat.lantern);
  addObstacle(mx, mz, 2.6, 2.6);
  addHotspot("mobs", mx, 0, mz, 3.8, 2.8, 3.8);

  // Badge Wall
  batch.box(BADGE_WALL_POS.x, 0, BADGE_WALL_POS.z, 5.6, 0.5, 1.1, mat.slate);
  batch.box(BADGE_WALL_POS.x, 0.5, BADGE_WALL_POS.z, 5.2, 3, 0.6, mat.oak);
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 5; col++) {
      batch.box(BADGE_WALL_POS.x - 1.9 + col * 0.95, 2.4 - row, BADGE_WALL_POS.z + 0.33, 0.65, 0.65, 0.12, mat.slateFrame);
    }
  }
  addObstacle(BADGE_WALL_POS.x, BADGE_WALL_POS.z, 5.8, 1.3);
  addHotspot("badges", BADGE_WALL_POS.x, 0, BADGE_WALL_POS.z, 6, 3.5, 2.8);

  // Garden Arch
  batch.box(GARDEN_POS.x, 0, GARDEN_POS.z, 2.2, 0.25, 3.4, mat.marble);
  batch.box(GARDEN_POS.x, 0.25, GARDEN_POS.z - 1.3, 0.35, 3.2, 0.35, mat.log);
  batch.box(GARDEN_POS.x, 0.25, GARDEN_POS.z + 1.3, 0.35, 3.2, 0.35, mat.log);
  batch.box(GARDEN_POS.x, 3.25, GARDEN_POS.z, 0.45, 0.35, 3.4, mat.oak);
  batch.box(GARDEN_POS.x, 2.8, GARDEN_POS.z, 0.45, 0.45, 0.45, mat.lantern);
  batch.box(GARDEN_POS.x + 0.4, 0.25, GARDEN_POS.z, 0.6, 0.45, 1.8, mat.floor);
  addObstacle(GARDEN_POS.x, GARDEN_POS.z, 2.4, 3.6);
  addHotspot("garden", GARDEN_POS.x, 0, GARDEN_POS.z, 3.6, 3.4, 4.4);

  // Studio Workbench
  batch.box(STUDIO_POS.x, 0, STUDIO_POS.z, 2.2, 0.2, 2.2, mat.marble);
  batch.box(STUDIO_POS.x, 0.2, STUDIO_POS.z, 1.4, 0.95, 1.1, mat.oak);
  batch.box(STUDIO_POS.x, 1.15, STUDIO_POS.z, 1.5, 0.14, 1.2, mat.accent);
  batch.box(STUDIO_POS.x + 0.4, 1.29, STUDIO_POS.z - 0.25, 0.36, 0.28, 0.36, mat.gold);
  addObstacle(STUDIO_POS.x, STUDIO_POS.z, 2.4, 2.4);
  addHotspot("studio", STUDIO_POS.x, 0, STUDIO_POS.z, 3.8, 2.6, 3.8);

  // Home Portal Gate
  batch.box(HOME_GATE_POS.x - 1.6, 0, HOME_GATE_POS.z, 0.6, 3.8, 0.6, mat.log);
  batch.box(HOME_GATE_POS.x + 1.6, 0, HOME_GATE_POS.z, 0.6, 3.8, 0.6, mat.log);
  batch.box(HOME_GATE_POS.x, 3.6, HOME_GATE_POS.z, 4, 0.6, 0.8, mat.oak);
  batch.box(HOME_GATE_POS.x, 0, HOME_GATE_POS.z, 2.4, 3.2, 0.28, mat.emerald);
  batch.box(HOME_GATE_POS.x, 1.55, HOME_GATE_POS.z - 0.18, 0.24, 0.35, 0.1, mat.gold);
  addObstacle(HOME_GATE_POS.x, HOME_GATE_POS.z, 4, 1);
  addHotspot("home", HOME_GATE_POS.x, 0, HOME_GATE_POS.z, 4, 3.8, 2.8);

  buildFloorPlants(batch, addObstacle);

  if (DECOR.includes("lanterns")) {
    for (const [lx, lz] of [[-1.5, 7.5], [2.5, 7.5], [-1.5, -3], [2.5, -3], [-1.5, -13.5], [2.5, -13.5]]) {
      batch.box(lx, 0, lz, 0.25, 2.6, 0.25, mat.slate);
      batch.box(lx, 2.6, lz, 0.45, 0.45, 0.45, mat.lantern);
      addObstacle(lx, lz, 0.5, 0.5);
    }
  }
  if (DECOR.includes("fountain")) {
    batch.box(FOUNTAIN_POS.x, 0, FOUNTAIN_POS.z, 3.4, 0.55, 3.4, mat.marble);
    batch.box(FOUNTAIN_POS.x, 0.45, FOUNTAIN_POS.z, 2.5, 0.25, 2.5, { tex: "water" });
    batch.box(FOUNTAIN_POS.x, 0.55, FOUNTAIN_POS.z, 0.75, 1.65, 0.75, mat.marble);
    batch.box(FOUNTAIN_POS.x, 2.1, FOUNTAIN_POS.z, 1.2, 0.22, 1.2, mat.accent);
    addObstacle(FOUNTAIN_POS.x, FOUNTAIN_POS.z, 3.6, 3.6);
  }
  if (DECOR.includes("rainbow")) {
    [15680580, 16347926, 16436245, 2278750, 440020, 3900150, 11032055].forEach((tint, idx) => {
      const span = 8.4 - idx * 0.45;
      const topY = 7.4 - idx * 0.34;
      batch.box(0.5, topY, -4.5, span, 0.32, 0.55, { tex: "paint", tint }, { shadow: false });
      batch.box(0.5 - span / 2, 0, -4.5, 0.35, topY, 0.55, { tex: "paint", tint }, { shadow: false });
      batch.box(0.5 + span / 2, 0, -4.5, 0.35, topY, 0.55, { tex: "paint", tint }, { shadow: false });
    });
  }
  if (DECOR.includes("banner")) {
    batch.box(0.5, HOUSE.height + 1, -20, 0.25, 3.8, 0.25, mat.gold);
    batch.box(1.5, HOUSE.height + 3.4, -20, 1.9, 1.1, 0.14, mat.accent);
    batch.box(1.5, HOUSE.height + 3.7, -20, 0.55, 0.55, 0.18, mat.gold);
  }

  let outer = null;
  if (TERRITORY_LEVEL >= 2) {
    outer = buildOuter(layer, materials);
    stage.scene.add(outer.group);
    sites.push(outer);
  }

  if (POOL && POOL_LADDER && POOL_LAMPS) {
    buildPoolFurnishings(batch, addObstacle, bakes, POOL, POOL_LADDER, POOL_LAMPS);
  }

  if (COURT && RIM) {
    buildBasketballCourt(batch, planes, addObstacle, COURT, RIM);
    planes.push(createCar(batch, 26, -15.5));
    addObstacle(26, -15.5, 5.1, 2.5);
    for (const px of [22.2, 29.8]) {
      for (const pz of [-18.2, -12.8]) {
        batch.box(px, 0, pz, 0.28, 3.4, 0.28, mat.steel);
        addObstacle(px, pz, 0.4, 0.4);
      }
    }
    batch.box(26, 3.4, -15.5, 8.2, 0.22, 6.2, mat.oak);
    batch.box(26, 3.62, -15.5, 8.4, 0.12, 6.4, mat.accent);
    batch.box(26, 3.36, -15.5, 5.2, 0.04, 0.18, mat.lantern);
    bakes.push({ id: "carport-lamp", position: [26, 3.2, -15.5], power: 1.8, radius: 9, direction: [0, -1, 0] });
  }

  let mountain = null;
  if (TERRITORY_LEVEL >= 5) {
    mountain = buildMountain(layer, materials);
    stage.scene.add(mountain.group);
    sites.push(mountain);
  }

  if (TERRITORY_LEVEL >= 6) {
    batch.box(29, 0, 22, 6.2, 0.32, 6.2, mat.marble);
    for (const dx of [-2.4, 2.4]) {
      for (const dz of [-2.4, 2.4]) {
        batch.box(29 + dx, 0.32, 22 + dz, 0.36, 3.6, 0.36, mat.log);
        addObstacle(29 + dx, 22 + dz, 0.5, 0.5);
      }
    }
    batch.box(29, 3.9, 22, 6.4, 0.36, 6.4, mat.oak);
    batch.box(29, 4.26, 22, 4.6, 0.46, 4.6, mat.accent);
    batch.box(29, 4.72, 22, 0.22, 2.8, 0.22, mat.gold);
    batch.box(29 + 0.85, 6.6, 22, 1.6, 0.9, 0.12, mat.accent);
    batch.box(29 + 0.85, 6.85, 22, 0.45, 0.45, 0.16, mat.gold);
    batch.box(29, 3.6, 22, 0.42, 0.34, 0.42, mat.lantern);
    batch.box(29 + 1.6, 0.32, 22, 0.75, 0.5, 2.6, mat.floor);
    addObstacle(29 + 1.6, 22, 0.9, 2.8);
    bakes.push({ id: "pavilion-lamp", position: [29, 3.5, 22], power: 1.8, radius: 9 });
  }

  // Lv.7 Ender Dragon Obsidian Sanctuary (196㎡ at x=34..48, z=-38..-24)
  if (TERRITORY_LEVEL >= 7 && DRAGON_SANCTUARY) {
    const sx = DRAGON_SANCTUARY.x;
    const sz = DRAGON_SANCTUARY.z;
    batch.box(sx, 0, sz, 11, 0.35, 11, mat.slate);
    batch.box(sx, 0.35, sz, 5, 0.4, 5, mat.stone);
    batch.box(sx, 0.75, sz, 1.6, 1.4, 1.6, mat.slate);
    batch.box(sx, 2.15, sz, 0.85, 0.85, 0.85, mat.crystal);
    addObstacle(sx, sz, 2.0, 2.0);
    for (const [px, pz, h] of [
      [sx - 4.8, sz - 4.8, 6.5],
      [sx + 4.8, sz - 4.8, 8.0],
      [sx - 4.8, sz + 4.8, 7.2],
      [sx + 4.8, sz + 4.8, 6.0],
    ]) {
      batch.box(px, 0.35, pz, 1.4, h, 1.4, mat.slate);
      batch.box(px, 0.35 + h, pz, 0.72, 0.72, 0.72, mat.crystal);
      addObstacle(px, pz, 1.6, 1.6);
      bakes.push({ id: `dragon-crystal-${px}-${pz}`, position: [px, 1.2 + h, pz], power: 2.0, radius: 10 });
    }
  }

  const tufts = [];
  const tuftTiles =
    TERRAIN === "sakura"
      ? ["flower_red", "flower_white", "flower_violet", "tall_grass"]
      : TERRAIN === "desert"
        ? ["tall_grass"]
        : ["tall_grass", "flower_red", "flower_white", "flower_violet"];
  for (let idx = 0; idx < 48; idx++) {
    const ang = (idx / 48) * Math.PI * 2;
    const rad = 6.5 + (idx % 6) * 2.9;
    const gx = Math.round((0.5 + Math.cos(ang) * rad) * 2) / 2;
    const gz = Math.round((-2 + Math.sin(ang) * rad) * 2) / 2;
    if (
      (gx >= HOUSE.x0 - 2 && gx <= HOUSE.x1 + 2 && gz >= HOUSE.z0 - 2 && gz <= HOUSE.z1 + 2) ||
      (Math.abs(gx - 0.5) < 2 && Math.abs(gz - 1.5) < 3) ||
      (Math.abs(gx - 0.5) < 2 && Math.abs(gz - -8.5) < 2.5)
    ) {
      continue;
    }
    tufts.push({
      x: gx,
      z: gz,
      tile: tuftTiles[idx % tuftTiles.length],
      tint: TERRAIN === "sakura" ? 16502760 : TERRAIN === "snow" ? 14742270 : 16777215,
    });
  }
  planes.push(buildTufts(layer, materials, tufts, "meadow-tufts"));

  function drawMap(ctx, toX, toZ, scale) {
    if (TERRITORY_LEVEL >= 2) {
      ctx.fillStyle = "#bd956a";
      ctx.fillRect(toX(PIER.x - PIER.length), toZ(PIER.z - PIER.width / 2), PIER.length * scale, PIER.width * scale);
    }
    if (COURT && RIM) {
      drawCourtMap(ctx, toX, toZ, scale, COURT, RIM);
      ctx.fillStyle = "#bd956a";
      ctx.fillRect(toX(22), toZ(-18.5), 8 * scale, 6 * scale);
    }
    if (TERRITORY_LEVEL >= 6) {
      ctx.fillStyle = "#ddd4c3";
      ctx.fillRect(toX(26), toZ(19), 6 * scale, 6 * scale);
    }
    if (TERRITORY_LEVEL >= 7 && DRAGON_SANCTUARY) {
      ctx.fillStyle = "#2b2538";
      ctx.fillRect(toX(34), toZ(-38), 14 * scale, 14 * scale);
      ctx.fillStyle = "#c084fc";
      ctx.fillRect(toX(DRAGON_SANCTUARY.x - 1), toZ(DRAGON_SANCTUARY.z - 1), 2 * scale, 2 * scale);
    }
  }

  return {
    batches: { static: batch },
    planes,
    obstacles,
    hotspots,
    lights: [],
    bakes,
    forest,
    sites,
    named: { outer, mountain, mobs: null, drawMap },
  };
}

function setup({ stage, world }) {
  const placedIds = Array.isArray(boot.summary?.characters?.placedIds)
    ? boot.summary.characters.placedIds
    : [];
  const mobs = createWorldMobsManager(stage.scene, placedIds);
  const angler = createWorldAngler(stage.scene, {
    enabled: boot.summary?.fishing?.autoFishingEnabled !== false,
    rodTier: boot.summary?.fishing?.currentRod?.tier ?? 1,
  });
  world.mobs = mobs;
  world.angler = angler;
  return {
    update(dt) {
      world.outer?.update(dt, stage.camera);
      mobs.update(dt);
      angler.update(dt);
    },
  };
}

export { build, setup };
