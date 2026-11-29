import * as THREE from "three";
import { FISHING_POS, TERRITORY_LEVEL } from "./layout.js";
import { PIER } from "./terry-outer.js";

const ROD_PALETTES = {
  1: { pole: 0xc89b54, accent: 0x65a30d, sparkle: false },
  2: { pole: 0xb45309, accent: 0x38bdf8, sparkle: false },
  3: { pole: 0x059669, accent: 0xfacc15, sparkle: false },
  4: { pole: 0x7c3aed, accent: 0xf472b6, sparkle: true },
  5: { pole: 0x312e81, accent: 0xfbbf24, sparkle: true },
};

export function createWorldAngler(scene, opts = {}) {
  const onPier = TERRITORY_LEVEL >= 2;
  const baseX = onPier ? FISHING_POS.x - 1.3 : FISHING_POS.x - 1.6;
  const baseY = onPier ? PIER.deck + 0.08 : 0;
  const baseZ = onPier ? FISHING_POS.z + 1.25 : FISHING_POS.z;
  // On pier, face south (+Z) over open ocean; on Lv.1 shore, face west (-X) over ocean.
  const facingYaw = onPier ? 0 : -Math.PI / 2;

  const group = new THREE.Group();
  group.name = "world-fishing-angler";
  group.position.set(baseX, baseY, baseZ);
  group.rotation.y = facingYaw;

  const skinMat = new THREE.MeshLambertMaterial({ color: 0xf3c69f });
  const shirtMat = new THREE.MeshLambertMaterial({ color: 0x3b82f6 });
  const vestMat = new THREE.MeshLambertMaterial({ color: 0x0ea5e9 });
  const pantsMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
  const bootMat = new THREE.MeshLambertMaterial({ color: 0x451a03 });
  const hatMat = new THREE.MeshLambertMaterial({ color: 0xe5c158 });
  const ribbonMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1e293b });

  const bodyRoot = new THREE.Group();
  group.add(bodyRoot);

  // Legs
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 0.2), pantsMat);
  leftLeg.position.set(-0.11, 0.28, 0);
  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.56, 0.2), pantsMat);
  rightLeg.position.set(0.11, 0.28, 0);
  const leftBoot = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.14, 0.24), bootMat);
  leftBoot.position.set(-0.11, 0.07, 0.02);
  const rightBoot = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.14, 0.24), bootMat);
  rightBoot.position.set(0.11, 0.07, 0.02);

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.26), shirtMat);
  torso.position.set(0, 0.87, 0);
  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.44, 0.28), vestMat);
  vest.position.set(0, 0.9, 0);

  // Head + Straw Hat
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.24, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), skinMat);
  head.position.y = 0.2;
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.02), eyeMat);
  eyeL.position.set(-0.09, 0.21, 0.205);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.02), eyeMat);
  eyeR.position.set(0.09, 0.21, 0.205);
  const brim = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.06, 0.68), hatMat);
  brim.position.y = 0.4;
  const crown = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.44), hatMat);
  crown.position.y = 0.52;
  const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.46), ribbonMat);
  ribbon.position.y = 0.45;
  headGroup.add(head, eyeL, eyeR, brim, crown, ribbon);

  // Left arm
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.16), skinMat);
  leftArm.position.set(-0.33, 0.88, 0.04);
  leftArm.rotation.x = -0.15;

  // Right arm pivot + tiered 3D fishing rod
  const armPivot = new THREE.Group();
  armPivot.position.set(0.32, 1.12, 0);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.52, 0.16), skinMat);
  rightArm.position.set(0, -0.22, 0.14);
  rightArm.rotation.x = -0.65;
  armPivot.add(rightArm);

  const poleMat = new THREE.MeshLambertMaterial({ color: ROD_PALETTES[1].pole });
  const accentMat = new THREE.MeshBasicMaterial({ color: ROD_PALETTES[1].accent });
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const bobRedMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const bobWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const rippleMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
  });

  // Rod extends forward along +Z in local angler coordinates
  const rodGroup = new THREE.Group();
  rodGroup.position.set(0, -0.32, 0.34);
  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 2.35), poleMat);
  pole.position.set(0, 0.48, 1.05);
  pole.rotation.x = -0.42;
  const rodAccent = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.16), accentMat);
  rodAccent.position.set(0, 0.96, 2.12);
  rodGroup.add(pole, rodAccent);

  const sparkleCubes = [];
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), accentMat);
    sp.visible = false;
    rodGroup.add(sp);
    sparkleCubes.push(sp);
  }
  armPivot.add(rodGroup);

  bodyRoot.add(leftLeg, rightLeg, leftBoot, rightBoot, torso, vest, headGroup, leftArm, armPivot);

  // Drop line & bobber + ripple in angler local coordinates over the sea
  const lineGroup = new THREE.Group();
  const waterLocalY = -0.34 - baseY;
  const tipLocalZ = 2.46;
  const lineTopY = 1.76;
  const lineH = Math.max(0.5, lineTopY - waterLocalY);
  const lineMesh = new THREE.Mesh(new THREE.BoxGeometry(0.022, lineH, 0.022), lineMat);
  lineMesh.position.set(0.32, waterLocalY + lineH / 2, tipLocalZ);
  lineGroup.add(lineMesh);

  const bobber = new THREE.Group();
  bobber.position.set(0.32, waterLocalY + 0.04, tipLocalZ);
  const bobTop = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.16), bobRedMat);
  bobTop.position.y = 0.045;
  const bobBot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.16), bobWhiteMat);
  bobBot.position.y = -0.045;
  bobber.add(bobTop, bobBot);
  lineGroup.add(bobber);

  const ripple = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.28, 16), rippleMat);
  ripple.rotation.x = -Math.PI / 2;
  ripple.position.set(0.32, waterLocalY + 0.02, tipLocalZ);
  lineGroup.add(ripple);

  group.add(lineGroup);

  // Leaping 3D fish prop shown when reeling a catch!
  const fishProp = new THREE.Group();
  fishProp.visible = false;
  const fishBodyMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b });
  const fishFinMat = new THREE.MeshLambertMaterial({ color: 0xef4444 });
  const fishBody = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.44), fishBodyMat);
  const fishTail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.2), fishFinMat);
  fishTail.position.set(0, 0, 0.28);
  fishProp.add(fishBody, fishTail);
  group.add(fishProp);

  scene.add(group);

  let enabled = opts.enabled !== false;
  let rodTier = Math.max(1, Math.min(5, Number(opts.rodTier) || 1));
  let t = 0;
  let reelTimer = 0;
  let reelStar = false;

  function applyRodTier() {
    const pal = ROD_PALETTES[rodTier] || ROD_PALETTES[1];
    poleMat.color.setHex(pal.pole);
    accentMat.color.setHex(pal.accent);
    lineMat.color.setHex(rodTier >= 4 ? pal.accent : 0xf8fafc);
    for (const sp of sparkleCubes) {
      sp.visible = enabled && pal.sparkle;
    }
  }

  function applyEnabled() {
    lineGroup.visible = enabled;
    rodGroup.visible = true;
    armPivot.rotation.x = enabled ? 0 : 0.42;
    applyRodTier();
  }

  applyEnabled();

  return {
    group,
    setEnabled(next) {
      enabled = Boolean(next);
      if (!enabled) {
        reelTimer = 0;
        fishProp.visible = false;
      }
      applyEnabled();
    },
    setRodTier(nextTier) {
      const n = Math.max(1, Math.min(5, Number(nextTier) || 1));
      if (n !== rodTier) {
        rodTier = n;
        applyRodTier();
      }
    },
    triggerReel(isStarFish = false) {
      reelTimer = 1.35;
      reelStar = Boolean(isStarFish);
      fishBodyMat.color.setHex(reelStar ? 0xfacc15 : 0x38bdf8);
      fishFinMat.color.setHex(reelStar ? 0xef4444 : 0x0284c7);
      fishProp.visible = true;
    },
    update(dt) {
      const safeDt = Math.min(0.05, Number(dt) || 0);
      t += safeDt;

      // Subtle breathing & watchful head look toward the float
      bodyRoot.position.y = Math.sin(t * 2.1) * 0.025;
      headGroup.rotation.y = Math.sin(t * 0.75) * 0.14;
      headGroup.rotation.x = enabled ? 0.12 + Math.sin(t * 1.4) * 0.04 : 0.02;

      if (rodTier >= 4 && enabled) {
        sparkleCubes.forEach((sp, idx) => {
          const ang = t * 3.2 + idx * ((Math.PI * 2) / 3);
          sp.position.set(Math.cos(ang) * 0.18, 0.96 + Math.sin(ang * 1.5) * 0.12, 2.12 + Math.sin(ang) * 0.18);
          sp.rotation.y = ang;
        });
      }

      if (reelTimer > 0) {
        reelTimer = Math.max(0, reelTimer - safeDt);
        const p = 1 - reelTimer / 1.35; // 0 -> 1
        armPivot.rotation.x = -Math.sin(p * Math.PI) * 0.75;
        // Parabolic fish leap from water to basket beside angler
        fishProp.visible = true;
        fishProp.position.set(
          0.32 * (1 - p),
          waterLocalY + 0.1 + Math.sin(p * Math.PI) * 2.1,
          tipLocalZ * (1 - p) + 0.55 * p,
        );
        fishProp.rotation.x = (p - 0.5) * 2.4;
        fishProp.rotation.y = t * 9;
        if (reelTimer === 0) {
          fishProp.visible = false;
        }
        return;
      }

      if (!enabled) {
        armPivot.rotation.x = 0.42 + Math.sin(t * 1.3) * 0.03;
        return;
      }

      armPivot.rotation.x = Math.sin(t * 1.8) * 0.035;
      const bite = Math.sin(t * 0.95) > 0.88 ? Math.sin(t * 18) * 0.08 : 0;
      const bobY = waterLocalY + 0.04 + Math.sin(t * 3.2) * 0.05 + bite;
      bobber.position.y = bobY;
      lineMesh.scale.y = Math.max(0.7, (lineTopY - bobY) / lineH);

      const wave = (t * 0.7) % 1;
      ripple.scale.setScalar(1 + wave * 2.2);
      rippleMat.opacity = (1 - wave) * (bite !== 0 ? 0.85 : 0.42);
    },
    dispose() {
      group.removeFromParent();
      for (const m of [skinMat, shirtMat, vestMat, pantsMat, bootMat, hatMat, ribbonMat, eyeMat, poleMat, accentMat, lineMat, bobRedMat, bobWhiteMat, rippleMat, fishBodyMat, fishFinMat]) {
        m.dispose();
      }
    },
  };
}
