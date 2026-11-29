import * as THREE from "three";

const entitiesUrl = new URL("./entities-subset.json", import.meta.url);
let entitiesPromise = null;

export async function loadEntityCatalog() {
  if (!entitiesPromise) {
    entitiesPromise = fetch(entitiesUrl.href, { cache: "force-cache" }).then((r) => {
      if (!r.ok) throw new Error("entity_catalog_unavailable");
      return r.json();
    });
  }
  return entitiesPromise;
}

// Ported from PrismarineJS/prismarine-viewer viewer/lib/entity/Entity.js (MIT)
const elemFaces = {
  up: {
    dir: [0, 1, 0],
    u0: [0, 0, 1],
    v0: [0, 0, 0],
    u1: [1, 0, 1],
    v1: [0, 0, 1],
    corners: [
      [0, 1, 1, 0, 0],
      [1, 1, 1, 1, 0],
      [0, 1, 0, 0, 1],
      [1, 1, 0, 1, 1],
    ],
  },
  down: {
    dir: [0, -1, 0],
    u0: [1, 0, 1],
    v0: [0, 0, 0],
    u1: [2, 0, 1],
    v1: [0, 0, 1],
    corners: [
      [1, 0, 1, 1, 0],
      [0, 0, 1, 0, 0],
      [1, 0, 0, 1, 1],
      [0, 0, 0, 0, 1],
    ],
  },
  east: {
    dir: [1, 0, 0],
    u0: [1, 0, 1],
    v0: [0, 0, 1],
    u1: [1, 0, 2],
    v1: [0, 1, 1],
    corners: [
      [1, 1, 1, 1, 0],
      [1, 0, 1, 1, 1],
      [1, 1, 0, 0, 0],
      [1, 0, 0, 0, 1],
    ],
  },
  west: {
    dir: [-1, 0, 0],
    u0: [0, 0, 0],
    v0: [0, 0, 1],
    u1: [0, 0, 1],
    v1: [0, 1, 1],
    corners: [
      [0, 1, 0, 1, 0],
      [0, 0, 0, 1, 1],
      [0, 1, 1, 0, 0],
      [0, 0, 1, 0, 1],
    ],
  },
  north: {
    dir: [0, 0, -1],
    u0: [0, 0, 1],
    v0: [0, 0, 1],
    u1: [1, 0, 1],
    v1: [0, 1, 1],
    corners: [
      [1, 0, 0, 1, 1],
      [0, 0, 0, 0, 1],
      [1, 1, 0, 1, 0],
      [0, 1, 0, 0, 0],
    ],
  },
  south: {
    dir: [0, 0, 1],
    u0: [1, 0, 2],
    v0: [0, 0, 1],
    u1: [2, 0, 2],
    v1: [0, 1, 1],
    corners: [
      [0, 0, 1, 1, 1],
      [1, 0, 1, 0, 1],
      [0, 1, 1, 1, 0],
      [1, 1, 1, 0, 0],
    ],
  },
};

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function addCube(attr, boneId, bone, cube, texWidth, texHeight) {
  if (!Array.isArray(cube.uv) || !Array.isArray(cube.size) || !Array.isArray(cube.origin)) return;
  const cubeRotation = new THREE.Euler(0, 0, 0);
  if (cube.rotation) {
    cubeRotation.x = (-cube.rotation[0] * Math.PI) / 180;
    cubeRotation.y = (-cube.rotation[1] * Math.PI) / 180;
    cubeRotation.z = (-cube.rotation[2] * Math.PI) / 180;
  }
  const inflate = cube.inflate ? cube.inflate : 0;
  for (const { dir, corners, u0, v0, u1, v1 } of Object.values(elemFaces)) {
    const ndx = Math.floor(attr.positions.length / 3);
    for (const pos of corners) {
      const u = (cube.uv[0] + dot(pos[3] ? u1 : u0, cube.size)) / texWidth;
      const v = (cube.uv[1] + dot(pos[4] ? v1 : v0, cube.size)) / texHeight;
      let vecPos = new THREE.Vector3(
        cube.origin[0] + pos[0] * cube.size[0] + (pos[0] ? inflate : -inflate),
        cube.origin[1] + pos[1] * cube.size[1] + (pos[1] ? inflate : -inflate),
        cube.origin[2] + pos[2] * cube.size[2] + (pos[2] ? inflate : -inflate),
      );
      vecPos.applyEuler(cubeRotation);
      vecPos.sub(bone.position);
      vecPos.applyEuler(bone.rotation);
      vecPos.add(bone.position);
      attr.positions.push(vecPos.x, vecPos.y, vecPos.z);
      attr.normals.push(...dir);
      attr.uvs.push(u, v);
      attr.skinIndices.push(boneId, 0, 0, 0);
      attr.skinWeights.push(1, 0, 0, 0);
    }
    attr.indices.push(ndx, ndx + 1, ndx + 2, ndx + 2, ndx + 1, ndx + 3);
  }
}

const MOB_STYLES = {
  pig: { body: "#f4a4b4", head: "#f7b3c0", leg: "#e58da0", nose: "#e96c87", eye: "#1b1b1b", whiteEye: "#ffffff" },
  sheep: { body: "#f4f1ea", head: "#e6cbb3", leg: "#d7b497", eye: "#1b1b1b", whiteEye: "#ffffff" },
  chicken: { body: "#f5f5f5", head: "#ffffff", wing: "#e8e8ea", leg: "#e89a2c", beak: "#f2aa24", comb: "#d63636", eye: "#111111" },
  turtle: { body: "#3c8d40", head: "#59b35d", leg: "#4da351", eggbelly: "#d7c98e", eye: "#1b1b1b", whiteEye: "#ffffff" },
  bee: { body: "#f5c227", stripe: "#34261c", wing: "#d9efff", leg: "#34261c", stinger: "#2a1e16", eye: "#1f2937" },
  fox: { body: "#e36c24", head: "#ea772e", leg: "#2c221e", tail: "#f28e3d", tip: "#f8f6f0", eye: "#111111", whiteEye: "#ffffff" },
  panda: { body: "#f5f5f2", head: "#ffffff", leg: "#232326", patch: "#232326", nose: "#1b1b1e", eye: "#101012" },
  parrot: { body: "#d93030", head: "#e33b3b", wing: "#2e6ce6", tail: "#2e6ce6", feather: "#f2c230", beak1: "#3a3a3e", beak2: "#242428", leg: "#6d747d", eye: "#111111", whiteEye: "#ffffff" },
  dolphin: { body: "#749eb8", head: "#7ea8c2", belly: "#d8e6ef", fin: "#5e89a3", nose: "#6892ac", eye: "#111111", whiteEye: "#ffffff" },
  snow_golem: { body: "#eef6fa", head: "#e37e22", arm: "#6a4728", hat: "#c96618", eye: "#231914" },
  villager: { body: "#8c613b", head: "#d9a982", arms: "#7a5332", leg: "#5c422c", nose: "#c9926b", eye: "#2d6e32", whiteEye: "#ffffff" },
  creeper: { body: "#4aa844", head: "#55bc4d", leg: "#3a8c35", spot: "#378532", eye: "#101810" },
  iron_golem: { body: "#d4d0c8", head: "#dedad2", arm: "#c7c3bb", leg: "#bdb9b1", vine: "#5c8c42", eye: "#b83b3b", nose: "#b5afa5" },
  enderman: { body: "#1d1b24", head: "#201d28", leg: "#16141c", arm: "#181620", eye: "#d96bff", glow: "#f3c7ff" },
  ender_dragon: { body: "#221e2b", head: "#2b2538", wing: "#16131d", spine: "#7e57c2", jaw: "#332c42", leg: "#1b1722", eye: "#e26cff" },
};

function paintCubeUV(ctx, boneName, cube, palette, mobId) {
  if (!Array.isArray(cube.uv) || !Array.isArray(cube.size)) return;
  const [u, v] = cube.uv;
  const [w, h, d] = cube.size.map((n) => Math.max(1, Math.round(n)));
  const b = boneName.toLowerCase();

  let fill = palette.body || "#888888";
  if (b.includes("head")) fill = palette.head || fill;
  else if (b.includes("wing")) fill = palette.wing || palette.body;
  else if (b.includes("leg") || b.includes("foot")) fill = palette.leg || palette.body;
  else if (b.includes("arm")) fill = palette.arm || palette.arms || palette.body;
  else if (b.includes("tail")) fill = palette.tail || palette.body;
  else if (b.includes("fin")) fill = palette.fin || palette.body;
  else if (b.includes("beak")) fill = palette[b] || palette.beak || fill;
  else if (b.includes("nose")) fill = palette.nose || fill;
  else if (b.includes("comb")) fill = palette.comb || fill;
  else if (b.includes("eggbelly")) fill = palette.eggbelly || fill;
  else if (b.includes("jaw")) fill = palette.jaw || fill;
  else if (b.includes("stinger")) fill = palette.stinger || fill;
  else if (b.includes("feather")) fill = palette.feather || fill;

  const boxW = Math.max(2, 2 * d + 2 * w);
  const boxH = Math.max(2, d + h);
  ctx.fillStyle = fill;
  ctx.fillRect(u, v, boxW, boxH);

  // Subtle pixel variation on every block face
  for (let py = 0; py < boxH; py++) {
    for (let px = 0; px < boxW; px++) {
      if ((px * 7 + py * 13) % 11 === 0) {
        ctx.fillStyle = "rgba(0,0,0,0.08)";
        ctx.fillRect(u + px, v + py, 1, 1);
      } else if ((px * 5 + py * 9) % 17 === 0) {
        ctx.fillStyle = "rgba(255,255,255,0.07)";
        ctx.fillRect(u + px, v + py, 1, 1);
      }
    }
  }

  // Mob-specific patterns (stripes, belly, crest, patches)
  const fu = u + d;
  const fv = v + d;

  if (mobId === "bee" && b === "body") {
    ctx.fillStyle = palette.stripe;
    for (let x = 0; x < boxW; x++) {
      if (x % 4 === 1 || x % 4 === 2) {
        ctx.fillRect(u + x, v, 1, boxH);
      }
    }
    ctx.fillStyle = "#d9c255";
    ctx.fillRect(fu + 1, fv + 2, 2, 2);
    ctx.fillRect(fu + Math.max(2, w - 3), fv + 2, 2, 2);
  }

  if (mobId === "panda" && b === "body") {
    ctx.fillStyle = palette.patch;
    ctx.fillRect(u, fv, boxW, Math.max(2, Math.floor(h * 0.28)));
  }

  if (mobId === "fox" && b === "tail") {
    ctx.fillStyle = palette.tip;
    ctx.fillRect(fu, fv + Math.max(0, h - 3), w, Math.min(3, h));
  }

  if (mobId === "iron_golem" && b === "body") {
    ctx.fillStyle = palette.vine;
    ctx.fillRect(fu + 1, fv + 1, Math.max(2, Math.floor(w * 0.28)), Math.max(2, Math.floor(h * 0.6)));
  }

  if (mobId === "ender_dragon" && (b === "neck" || b === "body")) {
    ctx.fillStyle = palette.spine;
    ctx.fillRect(u + d, v, Math.max(2, Math.floor(w * 0.35)), Math.max(2, d));
  }

  // Paint cute pixel eyes/mouth on the front face (north face: [u+d, v+d, w, h])
  if (b === "head") {
    const eyeY = fv + Math.max(1, Math.floor(h * 0.38));
    const leftX = fu + Math.max(0, Math.floor(w * 0.16));
    const rightX = fu + Math.min(w - 2, Math.ceil(w * 0.64));
    const ew = w >= 10 ? 2 : 1;
    const eh = h >= 8 ? 2 : 1;

    if (mobId === "panda") {
      ctx.fillStyle = palette.patch;
      ctx.fillRect(Math.max(fu, leftX - 1), Math.max(fv, eyeY - 1), ew + 2, eh + 2);
      ctx.fillRect(Math.max(fu, rightX - 1), Math.max(fv, eyeY - 1), ew + 2, eh + 2);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(leftX, eyeY, 1, 1);
      ctx.fillRect(rightX, eyeY, 1, 1);
      ctx.fillStyle = palette.nose;
      ctx.fillRect(fu + Math.floor(w / 2) - 1, eyeY + 2, 3, 2);
    } else if (mobId === "creeper") {
      ctx.fillStyle = palette.eye;
      ctx.fillRect(fu + 1, fv + 2, 2, 2);
      ctx.fillRect(fu + w - 3, fv + 2, 2, 2);
      ctx.fillRect(fu + 3, fv + 4, 2, 2);
      ctx.fillRect(fu + 2, fv + 5, 4, 2);
      ctx.fillRect(fu + 2, fv + 7, 1, 1);
      ctx.fillRect(fu + 5, fv + 7, 1, 1);
    } else if (mobId === "enderman") {
      ctx.fillStyle = palette.eye;
      ctx.fillRect(fu + 1, eyeY, 2, 1);
      ctx.fillRect(fu + w - 3, eyeY, 2, 1);
      ctx.fillStyle = palette.glow;
      ctx.fillRect(fu + 1, eyeY, 1, 1);
      ctx.fillRect(fu + w - 3, eyeY, 1, 1);
    } else if (mobId === "ender_dragon") {
      ctx.fillStyle = palette.eye;
      ctx.fillRect(fu + 1, eyeY, 2, 2);
      ctx.fillRect(fu + w - 3, eyeY, 2, 2);
      ctx.fillStyle = "#f9d5ff";
      ctx.fillRect(fu + 1, eyeY, 1, 1);
      ctx.fillRect(fu + w - 2, eyeY, 1, 1);
    } else {
      if (palette.whiteEye && w >= 6) {
        ctx.fillStyle = palette.whiteEye;
        ctx.fillRect(leftX, eyeY, Math.min(2, w), eh);
        ctx.fillRect(Math.max(fu, rightX - 1), eyeY, Math.min(2, w), eh);
      }
      ctx.fillStyle = palette.eye || "#111111";
      ctx.fillRect(leftX, eyeY, ew, eh);
      ctx.fillRect(rightX, eyeY, ew, eh);
      if (mobId === "pig") {
        ctx.fillStyle = palette.nose;
        ctx.fillRect(fu + 2, eyeY + 2, 4, 2);
      }
      if (mobId === "snow_golem") {
        ctx.fillStyle = "#1f120b";
        for (let mx = 2; mx < w - 2; mx += 2) {
          ctx.fillRect(fu + mx, eyeY + 3, 1, 1);
        }
      }
    }
  }
}

function buildMobTexture(mobId, jsonModel, texWidth, texHeight) {
  const canvas = document.createElement("canvas");
  canvas.width = texWidth;
  canvas.height = texHeight;
  const ctx = canvas.getContext("2d");
  const palette = MOB_STYLES[mobId] || { body: "#8c96a0" };

  ctx.fillStyle = palette.body;
  ctx.fillRect(0, 0, texWidth, texHeight);

  for (const bone of jsonModel.bones || []) {
    for (const cube of bone.cubes || []) {
      paintCubeUV(ctx, bone.name || "", cube, palette, mobId);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

export async function createPrismarineMob(mobId) {
  const catalog = await loadEntityCatalog();
  const entry = catalog[mobId];
  const jsonModel = entry?.geometry?.default || Object.values(entry?.geometry || {})[0];
  if (!jsonModel || !Array.isArray(jsonModel.bones)) {
    throw new Error(`Unknown entity model: ${mobId}`);
  }

  const texWidth = Number(jsonModel.texturewidth) || 64;
  const texHeight = Number(jsonModel.textureheight) || 64;
  const texture = buildMobTexture(mobId, jsonModel, texWidth, texHeight);

  const bones = {};
  const geoData = {
    positions: [],
    normals: [],
    uvs: [],
    indices: [],
    skinIndices: [],
    skinWeights: [],
  };

  let i = 0;
  for (const jsonBone of jsonModel.bones) {
    const bone = new THREE.Bone();
    bone.name = jsonBone.name;
    if (jsonBone.pivot) {
      bone.position.set(jsonBone.pivot[0], jsonBone.pivot[1], jsonBone.pivot[2]);
    }
    const rot = jsonBone.bind_pose_rotation || jsonBone.rotation;
    if (rot) {
      bone.rotation.set((-rot[0] * Math.PI) / 180, (-rot[1] * Math.PI) / 180, (-rot[2] * Math.PI) / 180);
    }
    bones[jsonBone.name] = bone;

    if (Array.isArray(jsonBone.cubes)) {
      for (const cube of jsonBone.cubes) {
        addCube(geoData, i, bone, cube, texWidth, texHeight);
      }
    }
    i++;
  }

  const bonesByName = new Map(jsonModel.bones.map((jb) => [jb.name.toLowerCase(), jb]));
  const rootBones = [];
  for (const jsonBone of jsonModel.bones) {
    const parent = jsonBone.parent ? bonesByName.get(jsonBone.parent.toLowerCase()) : undefined;
    if (parent) {
      const bone = bones[jsonBone.name];
      if (parent.pivot) {
        bone.position.sub(new THREE.Vector3(parent.pivot[0], parent.pivot[1], parent.pivot[2]));
      }
      bones[parent.name].add(bone);
    } else {
      rootBones.push(bones[jsonBone.name]);
    }
  }

  const skeleton = new THREE.Skeleton(Object.values(bones));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(geoData.positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(geoData.normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(geoData.uvs, 2));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(geoData.skinIndices, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(geoData.skinWeights, 4));
  geometry.setIndex(geoData.indices);
  geometry.computeBoundingSphere();

  // Three.js r152+ enables skinning automatically on SkinnedMesh without material.skinning flag.
  const material = new THREE.MeshLambertMaterial({
    map: texture,
    transparent: true,
    alphaTest: 0.1,
  });

  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.add(...rootBones);
  mesh.bind(skeleton);
  mesh.scale.set(-1 / 16, 1 / 16, 1 / 16);

  const root = new THREE.Group();
  root.name = `mob-${mobId}`;
  root.add(mesh);

  const restRotations = new Map();
  for (const [name, bone] of Object.entries(bones)) {
    restRotations.set(name, bone.rotation.clone());
  }

  return { id: mobId, root, mesh, bones, restRotations, texture, geometry, material };
}
