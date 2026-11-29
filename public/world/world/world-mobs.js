import * as THREE from "three";
import { createPrismarineMob } from "../vendor/prismarine-entity/entity-builder.js";
import { TERRITORY_LEVEL } from "./layout.js";

const MOB_SPAWNS = {
  pig: { mode: "patrol", center: [-6.5, -2.5], radius: 2.8, speed: 0.45, scale: 1.0 },
  sheep: { mode: "patrol", center: [-5.5, 7.5], radius: 3.0, speed: 0.4, scale: 1.0 },
  chicken: { mode: "patrol", center: [5.5, -13.5], radius: 2.2, speed: 0.75, scale: 1.0 },
  turtle: { mode: "patrol", center: [-17.5, -1.5], radius: 2.4, speed: 0.25, scale: 0.95 },
  bee: { mode: "fly", center: [-16.0, 6.0, 2.2], radius: 2.6, speed: 1.4, scale: 0.95 },
  fox: { mode: "patrol", center: [-14.0, -14.0], radius: 3.2, speed: 0.8, scale: 0.95 },
  panda: { mode: "patrol", center: [-15.0, 12.0], radius: 2.4, speed: 0.36, scale: 0.95 },
  parrot: { mode: "fly", center: [1.5, -13.5, 4.2], radius: 4.0, speed: 1.15, scale: 1.0 },
  dolphin: { mode: "swim", center: [-26.0, 8.5, -0.5], radius: 4.5, speed: 0.85, scale: 0.95 },
  snow_golem: { mode: "patrol", center: [7.5, -15.5], radius: 1.8, speed: 0.32, scale: 0.95 },
  villager: { mode: "patrol", center: [11.5, 5.2], radius: 1.6, speed: 0.42, scale: 0.95 },
  creeper: { mode: "patrol", center: [16.0, -4.5], radius: 2.6, speed: 0.55, scale: 0.95 },
  iron_golem: { mode: "patrol", center: [0.5, -6.0], radius: 2.8, speed: 0.32, scale: 0.88 },
  enderman: { mode: "patrol", center: [-13.5, -13.5], radius: 2.5, speed: 0.58, scale: 0.88 },
  ender_dragon: { mode: "dragon", center: [41.0, -31.0, 17.5], radius: 14.0, speed: 0.34, scale: 0.42 },
};

function animateMob(entry, t, dt) {
  const { id, spec, entity } = entry;
  const { root, bones, restRotations } = entity;
  const phase = entry.phase;

  if (spec.mode === "dragon") {
    const centerX = TERRITORY_LEVEL >= 7 ? spec.center[0] : 4.0;
    const centerZ = TERRITORY_LEVEL >= 7 ? spec.center[1] : -6.0;
    const angle = t * spec.speed + phase;
    const radius = spec.radius;
    const nx = centerX + Math.cos(angle) * radius;
    const nz = centerZ + Math.sin(angle) * radius;
    const ny = spec.center[2] + Math.sin(t * 1.1 + phase) * 2.2;
    const dx = -Math.sin(angle);
    const dz = Math.cos(angle);
    root.position.set(nx, ny, nz);
    root.rotation.set(0, Math.atan2(dx, dz) + Math.PI, Math.sin(t * 0.9) * 0.14);

    const flap = Math.sin(t * 4.8 + phase) * 0.65;
    if (bones.wing) bones.wing.rotation.z = flap;
    if (bones.wingtip) bones.wingtip.rotation.z = flap * 0.45;
    if (bones.wing1) bones.wing1.rotation.z = -flap;
    if (bones.wingtip1) bones.wingtip1.rotation.z = -flap * 0.45;
    if (bones.neck) bones.neck.rotation.x = Math.sin(t * 2.2) * 0.12;
    if (bones.jaw) bones.jaw.rotation.x = Math.max(0, Math.sin(t * 1.8) * 0.25);
    return;
  }

  if (spec.mode === "fly") {
    const angle = t * spec.speed + phase;
    const nx = spec.center[0] + Math.cos(angle) * spec.radius;
    const nz = spec.center[1] + Math.sin(angle * 1.3) * spec.radius;
    const ny = spec.center[2] + Math.sin(t * 3.1 + phase) * 0.55;
    const vx = -Math.sin(angle) * spec.speed;
    const vz = Math.cos(angle * 1.3) * spec.speed * 1.3;
    root.position.set(nx, ny, nz);
    root.rotation.y = Math.atan2(vx, vz) + Math.PI;
    const wingFlap = Math.sin(t * 16 + phase) * 0.65;
    for (const key of ["rightwing_bone", "wing0"]) {
      if (bones[key]) bones[key].rotation.z = wingFlap;
    }
    for (const key of ["leftwing_bone", "wing1"]) {
      if (bones[key]) bones[key].rotation.z = -wingFlap;
    }
    return;
  }

  if (spec.mode === "swim") {
    const angle = t * spec.speed + phase;
    const nx = spec.center[0] + Math.cos(angle) * spec.radius;
    const nz = spec.center[1] + Math.sin(angle) * spec.radius;
    const arc = Math.sin(t * 2.2 + phase);
    const ny = spec.center[2] + Math.max(-0.45, arc * 1.05);
    const vx = -Math.sin(angle);
    const vz = Math.cos(angle);
    root.position.set(nx, ny, nz);
    root.rotation.y = Math.atan2(vx, vz) + Math.PI;
    root.rotation.x = Math.cos(t * 2.2 + phase) * 0.28;
    if (bones.tail) bones.tail.rotation.x = Math.sin(t * 5.2 + phase) * 0.35;
    if (bones.tail_fin) bones.tail_fin.rotation.x = Math.sin(t * 5.2 + phase - 0.5) * 0.45;
    return;
  }

  // Land patrol
  const angle = t * spec.speed + phase;
  const nx = spec.center[0] + Math.cos(angle) * spec.radius;
  const nz = spec.center[1] + Math.sin(angle * 0.85) * spec.radius;
  const vx = -Math.sin(angle) * spec.speed;
  const vz = Math.cos(angle * 0.85) * spec.speed * 0.85;
  root.position.set(nx, 0, nz);
  root.rotation.y = Math.atan2(vx, vz) + Math.PI;

  const swing = Math.sin(t * 6.5 + phase) * 0.42;
  const setSwing = (name, delta) => {
    const b = bones[name];
    const r = restRotations.get(name);
    if (b && r) b.rotation.x = r.x + delta;
  };
  setSwing("leg0", swing);
  setSwing("leg1", -swing);
  setSwing("leg2", -swing);
  setSwing("leg3", swing);
  setSwing("leftLeg", swing);
  setSwing("rightLeg", -swing);
  setSwing("arm0", -swing * 0.7);
  setSwing("arm1", swing * 0.7);
  setSwing("leftArm", -swing * 0.5);
  setSwing("rightArm", swing * 0.5);

  if (bones.head) {
    const r = restRotations.get("head");
    bones.head.rotation.y = (r?.y ?? 0) + Math.sin(t * 1.7 + phase) * 0.16;
  }
  if (id === "chicken" && bones.wing0 && bones.wing1) {
    bones.wing0.rotation.z = Math.abs(Math.sin(t * 5 + phase)) * 0.22;
    bones.wing1.rotation.z = -Math.abs(Math.sin(t * 5 + phase)) * 0.22;
  }
  void dt;
}

export function createWorldMobsManager(scene, initialPlacedIds = []) {
  const entries = new Map();
  let desiredIds = new Set(initialPlacedIds);
  if (TERRITORY_LEVEL >= 7) desiredIds.add("ender_dragon");
  let syncToken = 0;
  let elapsed = 0;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

  async function reconcile(ids) {
    const myToken = ++syncToken;
    desiredIds = new Set(ids);
    if (TERRITORY_LEVEL >= 7) desiredIds.add("ender_dragon");

    for (const [id, entry] of entries) {
      if (!desiredIds.has(id)) {
        scene.remove(entry.entity.root);
        entry.entity.geometry.dispose();
        entry.entity.material.dispose();
        entry.entity.texture.dispose();
        entries.delete(id);
      }
    }

    let idx = 0;
    for (const id of desiredIds) {
      idx++;
      if (entries.has(id)) continue;
      const spec = MOB_SPAWNS[id];
      if (!spec) continue;
      try {
        const entity = await createPrismarineMob(id);
        if (myToken !== syncToken || !desiredIds.has(id)) {
          entity.geometry.dispose();
          entity.material.dispose();
          entity.texture.dispose();
          continue;
        }
        entity.root.scale.setScalar(spec.scale);
        const item = { id, spec, entity, phase: idx * 1.17 };
        animateMob(item, elapsed, 0);
        scene.add(entity.root);
        entries.set(id, item);
      } catch (err) {
        console.warn("Mob spawn skipped:", id, err);
      }
    }
  }

  void reconcile(desiredIds);

  return {
    sync(ids) {
      return reconcile(ids);
    },
    update(dt) {
      if (reducedMotion.matches) return;
      elapsed += Math.min(dt, 0.05);
      for (const entry of entries.values()) {
        animateMob(entry, elapsed, dt);
      }
    },
    get activeIds() {
      return [...entries.keys()];
    },
  };
}
