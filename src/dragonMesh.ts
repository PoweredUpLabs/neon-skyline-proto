import * as THREE from 'three';
import { BOOSTER_GIMBAL_MAX_DEG } from './constants';
import type { BoosterKitId, ControlInput, FlightTelemetry } from './types';

const DEG2RAD = Math.PI / 180;
const TRAIL_POINTS = 44;

interface WingRig {
  side: 1 | -1; // +1 = left (+X), -1 = right (-X)
  shoulderPivot: THREE.Group;
  elbowPivot: THREE.Group;
  wingtipMarker: THREE.Object3D;
}

interface WingtipTrail {
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  material: THREE.LineBasicMaterial;
  line: THREE.Line;
  initialized: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Procedural 100% organic D&D fantasy dragon with strictly external, attachable
 * cybertech harness, armor plates, and twin forward-aligned saddle booster pods.
 *
 * Non-negotiable invariant:
 * - Zero bionic/biomechanical body parts on the dragon itself.
 * - External harness/armor/pods are completely hidden when Booster Kit 0 (Pure Organic) is active.
 */
export class DragonMesh {
  public readonly root: THREE.Group;
  public readonly trailsGroup: THREE.Group;

  // Organic articulated rigs
  private readonly organicGroup: THREE.Group;
  private readonly neckSegments: THREE.Group[] = [];
  private readonly headPivot: THREE.Group;
  private readonly tailSegments: THREE.Group[] = [];
  private readonly frontLegPivots: THREE.Group[] = [];
  private readonly hindLegPivots: THREE.Group[] = [];
  private readonly leftWing: WingRig;
  private readonly rightWing: WingRig;

  // External attachable cybertech kit (hidden on Kit 0 Pure Organic)
  private readonly externalKitGroup: THREE.Group;
  private readonly headArmorPlate: THREE.Group;
  private readonly tier1Visuals: THREE.Group;
  private readonly tier2Visuals: THREE.Group;
  private readonly leftPodPivot: THREE.Group;
  private readonly rightPodPivot: THREE.Group;
  private readonly plumeOuterMeshes: THREE.Mesh[] = [];
  private readonly plumeCoreMeshes: THREE.Mesh[] = [];
  private readonly plumeOuterMat: THREE.MeshBasicMaterial;
  private readonly plumeCoreMat: THREE.MeshBasicMaterial;
  private readonly nozzleRingMat: THREE.MeshStandardMaterial;
  private readonly overclockFinMat: THREE.MeshStandardMaterial;

  // World-space wingtip vortex / stall trails
  private readonly leftTrail: WingtipTrail;
  private readonly rightTrail: WingtipTrail;
  private readonly tmpLeftTip = new THREE.Vector3();
  private readonly tmpRightTip = new THREE.Vector3();

  // Smoothed animation state
  private animTime = 0;
  private smoothFlap = 0;
  private smoothOuterLag = 0;
  private smoothSweep = 0;
  private smoothFlare = 0;
  private smoothGroundFold = 1;
  private smoothGimbalPitch = 0;
  private smoothGimbalYaw = 0;
  private currentKitId: BoosterKitId = 1;

  constructor() {
    this.root = new THREE.Group();
    this.trailsGroup = new THREE.Group();

    // --- Organic materials (100% biological scales, leather membranes, bone, amber eyes) ---
    const scaleMat = new THREE.MeshStandardMaterial({
      color: 0x1a3b4c,
      roughness: 0.58,
      metalness: 0.08,
    });
    const darkScaleMat = new THREE.MeshStandardMaterial({
      color: 0x102533,
      roughness: 0.64,
      metalness: 0.06,
    });
    const bellyMat = new THREE.MeshStandardMaterial({
      color: 0x5c4734,
      roughness: 0.72,
      metalness: 0.04,
    });
    const membraneMat = new THREE.MeshStandardMaterial({
      color: 0x6f2238,
      roughness: 0.78,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const hornMat = new THREE.MeshStandardMaterial({
      color: 0xd9cdb8,
      roughness: 0.45,
      metalness: 0.05,
    });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });

    // --- 1. Organic Dragon Body ---
    this.organicGroup = new THREE.Group();
    this.root.add(this.organicGroup);

    // Muscular chest, ribcage, and haunches (aligned along +Z forward, +Y up)
    const chest = new THREE.Mesh(new THREE.SphereGeometry(1.05, 14, 12), scaleMat);
    chest.scale.set(0.92, 0.86, 1.55);
    chest.position.set(0, 1.48, 0.75);
    this.organicGroup.add(chest);

    const midTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.72, 2.3, 12), scaleMat);
    midTorso.rotation.x = Math.PI / 2;
    midTorso.position.set(0, 1.44, -0.55);
    this.organicGroup.add(midTorso);

    const haunches = new THREE.Mesh(new THREE.SphereGeometry(0.78, 12, 10), scaleMat);
    haunches.scale.set(0.95, 0.85, 1.3);
    haunches.position.set(0, 1.38, -1.65);
    this.organicGroup.add(haunches);

    // Ventral armored belly scutes (organic)
    const belly = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.56, 3.3, 10), bellyMat);
    belly.rotation.x = Math.PI / 2;
    belly.scale.set(1.0, 0.52, 1.0);
    belly.position.set(0, 1.02, -0.1);
    this.organicGroup.add(belly);

    // Organic dorsal spine ridge plates along the torso
    for (let i = 0; i < 7; i++) {
      const spine = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.48, 5), darkScaleMat);
      spine.position.set(0, 2.15 - i * 0.03, 1.45 - i * 0.52);
      spine.rotation.x = -0.35;
      this.organicGroup.add(spine);
    }

    // Four prominent quadruped organic legs + sculpted clawed dragon feet
    const legSpecs: Array<{
      x: number;
      y: number;
      z: number;
      scale: number;
      splayX: 1 | -1;
      front: boolean;
    }> = [
      { x: 1.28, y: 1.24, z: 1.25, scale: 0.96, splayX: 1, front: true },
      { x: -1.28, y: 1.24, z: 1.25, scale: 0.96, splayX: -1, front: true },
      { x: 0.88, y: 1.28, z: -1.62, scale: 1.12, splayX: 1, front: false },
      { x: -0.88, y: 1.28, z: -1.62, scale: 1.12, splayX: -1, front: false },
    ];
    for (const spec of legSpecs) {
      const legPivot = new THREE.Group();
      legPivot.position.set(spec.x, spec.y, spec.z);

      // Muscular organic shoulder / haunch bulb
      const jointBulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.36 * spec.scale, 10, 8),
        scaleMat,
      );
      jointBulb.scale.set(0.85, 1.1, 1.22);
      jointBulb.position.set(0, -0.1, 0);
      legPivot.add(jointBulb);

      // Upper limb (humerus / femur)
      const upperLeg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24 * spec.scale, 0.19 * spec.scale, 0.64, 8),
        scaleMat,
      );
      upperLeg.position.set(
        0.06 * spec.splayX,
        -0.38,
        spec.front ? -0.06 : 0.1,
      );
      upperLeg.rotation.z = -0.16 * spec.splayX;
      upperLeg.rotation.x = spec.front ? 0.22 : -0.28;
      legPivot.add(upperLeg);

      // Muscular lower limb / shin down to ankle
      const lowerLeg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18 * spec.scale, 0.15 * spec.scale, 0.66, 8),
        darkScaleMat,
      );
      lowerLeg.position.set(
        0.12 * spec.splayX,
        -0.84,
        spec.front ? 0.04 : -0.02,
      );
      lowerLeg.rotation.z = -0.06 * spec.splayX;
      lowerLeg.rotation.x = spec.front ? -0.22 : 0.24;
      legPivot.add(lowerLeg);

      // Wide sculpted reptilian dragon foot planted cleanly at world y ~ 0 when grounded
      const footGroup = new THREE.Group();
      footGroup.position.set(
        0.14 * spec.splayX,
        -spec.y + 0.09,
        spec.front ? 0.14 : 0.08,
      );

      const footPad = new THREE.Mesh(
        new THREE.BoxGeometry(0.48 * spec.scale, 0.15, 0.54 * spec.scale),
        bellyMat,
      );
      footPad.position.set(0, -0.015, 0.04);
      footGroup.add(footPad);

      const footArch = new THREE.Mesh(
        new THREE.SphereGeometry(0.25 * spec.scale, 8, 6),
        darkScaleMat,
      );
      footArch.scale.set(1.05, 0.55, 1.25);
      footArch.position.set(0, 0.05, 0.02);
      footGroup.add(footArch);

      // Three fanned forward toes + large curved ivory talons
      const toeOffsets = [-0.18, 0, 0.18];
      const toeYaws = [0.28, 0, -0.28];
      for (let t = 0; t < toeOffsets.length; t++) {
        const tx = toeOffsets[t]! * spec.scale;
        const toeWrap = new THREE.Group();
        toeWrap.position.set(tx, -0.01, 0.22 * spec.scale);
        toeWrap.rotation.y = toeYaws[t]!;

        const toeSegment = new THREE.Mesh(
          new THREE.CylinderGeometry(0.075 * spec.scale, 0.065 * spec.scale, 0.24 * spec.scale, 6),
          darkScaleMat,
        );
        toeSegment.rotation.x = Math.PI * 0.45;
        toeSegment.position.set(0, -0.01, 0.11 * spec.scale);
        toeWrap.add(toeSegment);

        const claw = new THREE.Mesh(
          new THREE.ConeGeometry(0.085 * spec.scale, 0.38 * spec.scale, 6),
          hornMat,
        );
        claw.position.set(0, -0.02, 0.33 * spec.scale);
        claw.rotation.x = Math.PI * 0.44;
        toeWrap.add(claw);

        footGroup.add(toeWrap);
      }

      // Opposing rear dewclaw
      const rearClaw = new THREE.Mesh(
        new THREE.ConeGeometry(0.07 * spec.scale, 0.28 * spec.scale, 5),
        hornMat,
      );
      rearClaw.position.set(0, -0.02, -0.3 * spec.scale);
      rearClaw.rotation.x = -Math.PI * 0.38;
      footGroup.add(rearClaw);

      legPivot.add(footGroup);
      this.organicGroup.add(legPivot);
      if (spec.front) {
        this.frontLegPivots.push(legPivot);
      } else {
        this.hindLegPivots.push(legPivot);
      }
    }

    // --- Articulated 3-segment organic neck + horned dragon head ---
    let neckParent: THREE.Object3D = this.organicGroup;
    const neckBaseOffsets: Array<[number, number, number]> = [
      [0, 1.72, 1.82],
      [0, 0.24, 0.82],
      [0, 0.18, 0.78],
    ];
    const neckRadii = [0.54, 0.46, 0.39];
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      const [ox, oy, oz] = neckBaseOffsets[i]!;
      seg.position.set(ox, oy, oz);

      const r = neckRadii[i]!;
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r, 0.92, 10), scaleMat);
      mesh.rotation.x = Math.PI / 2 - 0.22;
      mesh.position.set(0, 0.1, 0.42);
      seg.add(mesh);

      const crest = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 5), darkScaleMat);
      crest.position.set(0, r + 0.14, 0.4);
      crest.rotation.x = -0.45;
      seg.add(crest);

      neckParent.add(seg);
      this.neckSegments.push(seg);
      neckParent = seg;
    }

    // Sculpted horned fantasy dragon head
    this.headPivot = new THREE.Group();
    this.headPivot.position.set(0, 0.12, 0.8);
    neckParent.add(this.headPivot);

    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.52, 0.96), scaleMat);
    skull.position.set(0, 0.08, 0.36);
    this.headPivot.add(skull);

    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.38, 1.15, 6), scaleMat);
    snout.rotation.x = Math.PI / 2;
    snout.scale.set(1.05, 1.0, 0.72);
    snout.position.set(0, 0.02, 1.18);
    this.headPivot.add(snout);

    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.2, 0.95), bellyMat);
    jaw.position.set(0, -0.18, 0.72);
    this.headPivot.add(jaw);

    for (const side of [-1, 1]) {
      // Swept-back curved ivory horns
      const mainHorn = new THREE.Mesh(new THREE.ConeGeometry(0.11, 1.25, 7), hornMat);
      mainHorn.position.set(side * 0.28, 0.44, -0.22);
      mainHorn.rotation.x = -1.18;
      mainHorn.rotation.z = side * -0.28;
      this.headPivot.add(mainHorn);

      const cheekHorn = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.62, 6), hornMat);
      cheekHorn.position.set(side * 0.42, 0.04, -0.05);
      cheekHorn.rotation.x = -1.35;
      cheekHorn.rotation.z = side * -0.55;
      this.headPivot.add(cheekHorn);

      // Golden reptilian eyes
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 8), eyeMat);
      eye.position.set(side * 0.35, 0.16, 0.68);
      this.headPivot.add(eye);
    }

    // --- Articulated 5-segment stabilizing tail with organic rudder fins ---
    let tailParent: THREE.Object3D = this.organicGroup;
    for (let i = 0; i < 5; i++) {
      const seg = new THREE.Group();
      if (i === 0) {
        seg.position.set(0, 1.36, -2.25);
      } else {
        seg.position.set(0, -0.02, -1.15);
      }

      const rFront = Math.max(0.12, 0.56 - i * 0.1);
      const rBack = Math.max(0.07, 0.45 - i * 0.09);
      const len = 1.25;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(rBack, rFront, len, 8), scaleMat);
      body.rotation.x = Math.PI / 2;
      body.position.set(0, 0, -len * 0.5);
      seg.add(body);

      const spine = new THREE.Mesh(
        new THREE.ConeGeometry(0.09, Math.max(0.14, 0.34 - i * 0.04), 4),
        darkScaleMat,
      );
      spine.position.set(0, rFront + 0.08, -len * 0.45);
      spine.rotation.x = -0.4;
      seg.add(spine);

      // Diamond rudder fins on final tail segment
      if (i === 4) {
        const finGeo = new THREE.BufferGeometry();
        const finVerts = new Float32Array([
          // Port fin
          0.0, 0.0, -0.1,
          0.88, 0.04, -0.85,
          0.0, 0.0, -1.65,
          // Starboard fin
          0.0, 0.0, -0.1,
          0.0, 0.0, -1.65,
          -0.88, 0.04, -0.85,
          // Vertical dorsal tail vane
          0.0, 0.0, -0.2,
          0.0, 0.52, -0.95,
          0.0, 0.0, -1.55,
        ]);
        finGeo.setAttribute('position', new THREE.BufferAttribute(finVerts, 3));
        finGeo.computeVertexNormals();
        const tailFin = new THREE.Mesh(finGeo, membraneMat);
        seg.add(tailFin);
      }

      tailParent.add(seg);
      this.tailSegments.push(seg);
      tailParent = seg;
    }

    // --- Two multi-segment muscular organic wings (inner + outer joints + leathery membrane) ---
    this.leftWing = this.createOrganicWing(1, scaleMat, darkScaleMat, membraneMat, hornMat);
    this.rightWing = this.createOrganicWing(-1, scaleMat, darkScaleMat, membraneMat, hornMat);
    this.organicGroup.add(this.leftWing.shoulderPivot);
    this.organicGroup.add(this.rightWing.shoulderPivot);

    // --- 2. External Attachable Cybertech Kit Group (COMPLETELY HIDDEN ON KIT 0) ---
    this.externalKitGroup = new THREE.Group();
    this.root.add(this.externalKitGroup);

    const armorMat = new THREE.MeshStandardMaterial({
      color: 0x263244,
      roughness: 0.34,
      metalness: 0.78,
    });
    const strapMat = new THREE.MeshStandardMaterial({
      color: 0x181c24,
      roughness: 0.8,
      metalness: 0.2,
    });
    const trimCyanMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.5,
      roughness: 0.25,
    });

    // Strapped-on cybertech saddle & rider seat behind the dragon's neck
    const saddleBase = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.28, 1.55), armorMat);
    saddleBase.position.set(0, 2.22, 0.55);
    this.externalKitGroup.add(saddleBase);

    const saddleBackrest = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.45, 0.22), armorMat);
    saddleBackrest.position.set(0, 2.52, -0.1);
    saddleBackrest.rotation.x = -0.25;
    this.externalKitGroup.add(saddleBackrest);

    // External girth harness straps wrapping around torso
    for (const zOff of [0.95, 0.15]) {
      const strap = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.08, 8, 20), strapMat);
      strap.position.set(0, 1.48, zOff);
      this.externalKitGroup.add(strap);
    }

    // External shoulder/chest armor plates
    for (const side of [-1, 1]) {
      const pauldron = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.55, 1.25), armorMat);
      pauldron.position.set(side * 0.96, 1.78, 0.72);
      pauldron.rotation.z = side * -0.35;
      this.externalKitGroup.add(pauldron);
    }

    // External armored head plate (attached to headPivot so it moves with head, hidden on Kit 0)
    this.headArmorPlate = new THREE.Group();
    const browPlate = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.14, 0.78), armorMat);
    browPlate.position.set(0, 0.38, 0.45);
    browPlate.rotation.x = 0.08;
    this.headArmorPlate.add(browPlate);

    const browTrim = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.12), trimCyanMat);
    browTrim.position.set(0, 0.44, 0.12);
    this.headArmorPlate.add(browTrim);
    this.headPivot.add(this.headArmorPlate);

    // Shared dynamic thruster materials
    this.nozzleRingMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.4,
      roughness: 0.25,
      metalness: 0.6,
    });
    this.overclockFinMat = new THREE.MeshStandardMaterial({
      color: 0xff2bd6,
      emissive: 0xf43f5e,
      emissiveIntensity: 1.8,
      roughness: 0.2,
      metalness: 0.5,
    });
    this.plumeOuterMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.plumeCoreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    // Twin forward-aligned saddle booster pods (strictly +Z nose-aligned, +/-15° gimbal trim)
    this.tier1Visuals = new THREE.Group();
    this.tier2Visuals = new THREE.Group();
    this.leftPodPivot = this.createBoosterPod(1, armorMat);
    this.rightPodPivot = this.createBoosterPod(-1, armorMat);
    this.externalKitGroup.add(this.leftPodPivot);
    this.externalKitGroup.add(this.rightPodPivot);
    this.externalKitGroup.add(this.tier1Visuals);
    this.externalKitGroup.add(this.tier2Visuals);

    // Tier 1 vs Tier 2 dorsal pylon accents
    const stockBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.34), armorMat);
    stockBar.position.set(0, 2.08, -0.32);
    this.tier1Visuals.add(stockBar);

    const ocBar = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.18, 0.52), armorMat);
    ocBar.position.set(0, 2.1, -0.35);
    this.tier2Visuals.add(ocBar);

    for (const side of [-1, 1]) {
      const radiatorFin = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.55, 1.35),
        this.overclockFinMat,
      );
      radiatorFin.position.set(side * 1.18, 2.38, -0.45);
      radiatorFin.rotation.z = side * -0.25;
      this.tier2Visuals.add(radiatorFin);
    }

    // --- 3. Wingtip Vortex / Stall Trails ---
    this.leftTrail = this.createWingtipTrail();
    this.rightTrail = this.createWingtipTrail();
    this.trailsGroup.add(this.leftTrail.line);
    this.trailsGroup.add(this.rightTrail.line);
  }

  private createOrganicWing(
    side: 1 | -1,
    scaleMat: THREE.Material,
    darkScaleMat: THREE.Material,
    membraneMat: THREE.Material,
    hornMat: THREE.Material,
  ): WingRig {
    const shoulderPivot = new THREE.Group();
    shoulderPivot.position.set(side * 0.85, 1.75, 0.72);

    // Inner wing arm (humerus + radius)
    const innerSpan = 3.2;
    const innerBone = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, innerSpan, 8), scaleMat);
    innerBone.rotation.z = side * (-Math.PI / 2);
    innerBone.position.set(side * (innerSpan * 0.5), 0, 0.15);
    shoulderPivot.add(innerBone);

    // Inner wing leathery membrane (custom triangle quad from torso flank to elbow)
    const innerGeo = new THREE.BufferGeometry();
    const innerVerts = new Float32Array([
      0, 0, 0.15,
      side * innerSpan, 0, 0.22,
      side * innerSpan * 0.85, -0.05, -2.25,

      0, 0, 0.15,
      side * innerSpan * 0.85, -0.05, -2.25,
      0, -0.1, -2.45,
    ]);
    innerGeo.setAttribute('position', new THREE.BufferAttribute(innerVerts, 3));
    innerGeo.computeVertexNormals();
    shoulderPivot.add(new THREE.Mesh(innerGeo, membraneMat));

    // Elbow joint + wing-thumb claw
    const elbowPivot = new THREE.Group();
    elbowPivot.position.set(side * innerSpan, 0, 0.22);
    shoulderPivot.add(elbowPivot);

    const wingClaw = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.42, 6), hornMat);
    wingClaw.position.set(side * 0.05, 0.08, 0.26);
    wingClaw.rotation.x = Math.PI * 0.4;
    elbowPivot.add(wingClaw);

    // Outer wing leading spar + finger struts
    const outerSpan = 4.1;
    const outerSpar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.15, outerSpan, 7), darkScaleMat);
    outerSpar.rotation.z = side * (-Math.PI / 2);
    outerSpar.position.set(side * (outerSpan * 0.5), 0, -0.15);
    elbowPivot.add(outerSpar);

    // Elongated wing fingers supporting the outer membrane
    const fingerTargets: Array<[number, number]> = [
      [side * outerSpan * 0.72, -1.85],
      [side * outerSpan * 0.38, -2.35],
    ];
    for (const [fx, fz] of fingerTargets) {
      const len = Math.hypot(fx, fz);
      const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, len, 6), darkScaleMat);
      finger.position.set(fx * 0.5, -0.02, fz * 0.5);
      finger.rotation.z = Math.atan2(fx, -fz);
      finger.rotation.x = Math.PI / 2;
      elbowPivot.add(finger);
    }

    // Outer wing leathery membrane (swept bat/dragon profile)
    const outerGeo = new THREE.BufferGeometry();
    const outerVerts = new Float32Array([
      0, 0, 0,
      side * outerSpan, 0, -0.35,
      side * outerSpan * 0.72, -0.04, -1.85,

      0, 0, 0,
      side * outerSpan * 0.72, -0.04, -1.85,
      side * outerSpan * 0.35, -0.05, -2.42,

      0, 0, 0,
      side * outerSpan * 0.35, -0.05, -2.42,
      -side * 0.45, -0.05, -2.45,
    ]);
    outerGeo.setAttribute('position', new THREE.BufferAttribute(outerVerts, 3));
    outerGeo.computeVertexNormals();
    elbowPivot.add(new THREE.Mesh(outerGeo, membraneMat));

    const wingtipMarker = new THREE.Object3D();
    wingtipMarker.position.set(side * outerSpan, 0, -0.35);
    elbowPivot.add(wingtipMarker);

    return { side, shoulderPivot, elbowPivot, wingtipMarker };
  }

  private createBoosterPod(side: 1 | -1, armorMat: THREE.Material): THREE.Group {
    const podPivot = new THREE.Group();
    podPivot.position.set(side * 1.15, 2.02, -0.35);

    // Nacelle housing aligned along +Z forward
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.31, 1.85, 12), armorMat);
    housing.rotation.x = Math.PI / 2;
    podPivot.add(housing);

    // Intake cowling at +Z front
    const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.24, 0.32, 12), armorMat);
    intake.rotation.x = Math.PI / 2;
    intake.position.set(0, 0, 0.98);
    podPivot.add(intake);

    // Glowing vectoring nozzle ring at -Z aft
    const nozzleRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.055, 8, 16),
      this.nozzleRingMat,
    );
    nozzleRing.position.set(0, 0, -0.96);
    podPivot.add(nozzleRing);

    // Outer & inner additive emissive thruster plumes (pointing -Z)
    const outerPlume = new THREE.Mesh(new THREE.ConeGeometry(0.27, 2.4, 12), this.plumeOuterMat);
    outerPlume.rotation.x = -Math.PI / 2;
    outerPlume.position.set(0, 0, -2.15);
    podPivot.add(outerPlume);
    this.plumeOuterMeshes.push(outerPlume);

    const corePlume = new THREE.Mesh(new THREE.ConeGeometry(0.14, 1.6, 10), this.plumeCoreMat);
    corePlume.rotation.x = -Math.PI / 2;
    corePlume.position.set(0, 0, -1.75);
    podPivot.add(corePlume);
    this.plumeCoreMeshes.push(corePlume);

    return podPivot;
  }

  private createWingtipTrail(): WingtipTrail {
    const positions = new Float32Array(TRAIL_POINTS * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    return { geometry, positions, material, line, initialized: false };
  }

  public resetTrails(): void {
    this.leftTrail.initialized = false;
    this.rightTrail.initialized = false;
    this.leftTrail.material.opacity = 0;
    this.rightTrail.material.opacity = 0;
  }

  public update(
    telemetry: FlightTelemetry,
    input: ControlInput,
    stallStage: 0 | 1 | 2,
    dt: number,
  ): void {
    const safeDt = Math.max(1 / 240, Math.min(dt, 0.1));
    this.animTime += safeDt;

    // Sync world transform from quaternion rigid-body solver
    this.root.position.copy(telemetry.position);
    this.root.quaternion.copy(telemetry.orientation);

    // --- 1. External Booster Kit visibility & Tier 1 vs Tier 2 visuals ---
    const kitId = telemetry.boosterKitId;
    const showExternalKit = kitId !== 0;
    this.externalKitGroup.visible = showExternalKit;
    this.headArmorPlate.visible = showExternalKit;

    if (showExternalKit) {
      if (kitId !== this.currentKitId) {
        this.currentKitId = kitId;
      }
      this.tier1Visuals.visible = kitId === 1;
      this.tier2Visuals.visible = kitId === 2;

      // Subtle +/- 15 deg gimbal trim on forward-aligned booster pods
      const maxGimbalRad = BOOSTER_GIMBAL_MAX_DEG * DEG2RAD;
      const targetGimbalPitch = clamp(input.pitch * maxGimbalRad * 0.65, -maxGimbalRad, maxGimbalRad);
      const targetGimbalYaw = clamp(input.yaw * maxGimbalRad * 0.65, -maxGimbalRad, maxGimbalRad);
      const gimbalLerp = 1 - Math.exp(-12 * safeDt);
      this.smoothGimbalPitch = lerp(this.smoothGimbalPitch, targetGimbalPitch, gimbalLerp);
      this.smoothGimbalYaw = lerp(this.smoothGimbalYaw, targetGimbalYaw, gimbalLerp);
      this.leftPodPivot.rotation.set(this.smoothGimbalPitch, this.smoothGimbalYaw, 0);
      this.rightPodPivot.rotation.set(this.smoothGimbalPitch, this.smoothGimbalYaw, 0);

      // Thruster plumes & heat-reactive nozzle glow
      const throttle = clamp(telemetry.boosterThrottle, 0, 1);
      const heat = clamp(telemetry.boosterHeat, 0, 1);
      const flicker = 0.92 + Math.sin(this.animTime * 48) * 0.08;
      const plumeLength = (0.35 + throttle * 1.45) * (kitId === 2 ? 1.28 : 0.95) * flicker;
      const plumeRadius = (0.7 + throttle * 0.45) * (kitId === 2 ? 1.18 : 0.95);

      for (const mesh of this.plumeOuterMeshes) {
        mesh.visible = throttle > 0.02;
        mesh.scale.set(plumeRadius, plumeLength, plumeRadius);
        mesh.position.z = -0.98 - 1.18 * plumeLength;
      }
      for (const mesh of this.plumeCoreMeshes) {
        mesh.visible = throttle > 0.02;
        mesh.scale.set(plumeRadius * 0.85, plumeLength * 0.85, plumeRadius * 0.85);
        mesh.position.z = -0.96 - 0.78 * plumeLength;
      }

      if (kitId === 2) {
        // Tier 2 Overclocked: intense magenta-violet outer plume + white-gold core
        this.plumeOuterMat.color.setHex(heat > 0.75 ? 0xff4d6d : 0xff2bd6);
        this.plumeCoreMat.color.setHex(0xfef08a);
        this.overclockFinMat.emissiveIntensity = 1.4 + heat * 2.2 + throttle * 1.2;
      } else {
        // Tier 1 Stock: crisp cyan-blue outer plume + ice-white core
        this.plumeOuterMat.color.setHex(heat > 0.75 ? 0x60a5fa : 0x38bdf8);
        this.plumeCoreMat.color.setHex(0xe0f2fe);
      }

      this.plumeOuterMat.opacity = throttle > 0.02 ? clamp(throttle * 0.85, 0, 0.92) : 0;
      this.plumeCoreMat.opacity = throttle > 0.02 ? clamp(throttle * 0.95, 0, 0.98) : 0;

      if (telemetry.boosterOverheated) {
        const alarmPulse = 1.8 + Math.sin(this.animTime * 16) * 1.2;
        this.nozzleRingMat.color.setHex(0xff3b5c);
        this.nozzleRingMat.emissive.setHex(0xff1e42);
        this.nozzleRingMat.emissiveIntensity = alarmPulse;
      } else {
        const ringHex = kitId === 2 ? 0xff4dff : 0x38bdf8;
        this.nozzleRingMat.color.setHex(ringHex);
        this.nozzleRingMat.emissive.setHex(ringHex);
        this.nozzleRingMat.emissiveIntensity = 0.9 + throttle * 1.8 + heat * 1.1;
      }
    }

    // --- 2. Articulated Wing Animation from Telemetry ---
    const isGrounded = telemetry.flightState === 'Grounded';
    const isFlapping =
      telemetry.flightState === 'FlappingAscent' ||
      telemetry.flightState === 'PostStallHover' ||
      (telemetry.flightState === 'AfterburnerBoost' && input.flap);
    const isHover = telemetry.flightState === 'PostStallHover';

    const stateLerp = 1 - Math.exp(-10 * safeDt);
    this.smoothGroundFold = lerp(this.smoothGroundFold, isGrounded ? 1 : 0, stateLerp);
    const speedSweep =
      !isGrounded && !isFlapping ? clamp((telemetry.iasKts - 115) / 145, 0, 0.36) : 0;
    this.smoothSweep = lerp(
      this.smoothSweep,
      Math.max(telemetry.wingSweep, speedSweep),
      stateLerp,
    );
    this.smoothFlare = lerp(this.smoothFlare, telemetry.wingFlare, stateLerp);

    let targetFlap = 0;
    let targetOuterLag = 0;
    if (isFlapping || telemetry.flapPhase > 0.001) {
      const phaseRad = telemetry.flapPhase * Math.PI * 2;
      const amp = isHover ? 0.84 : 0.76;
      targetFlap = Math.sin(phaseRad) * amp;
      // Outer wing lags behind inner wing for organic avian/draconic whip
      targetOuterLag = Math.sin(phaseRad - 0.85) * amp * 0.85;
    } else if (!isGrounded) {
      // Crisp fixed-wing soaring dihedral + ultra-subtle aero flex
      targetFlap = 0.08 + Math.sin(this.animTime * 2.0) * 0.008;
      targetOuterLag = -0.04 + Math.sin(this.animTime * 2.0 - 0.5) * 0.006;
    }

    const flapLerp = 1 - Math.exp(-18 * safeDt);
    this.smoothFlap = lerp(this.smoothFlap, targetFlap, flapLerp);
    this.smoothOuterLag = lerp(this.smoothOuterLag, targetOuterLag, flapLerp);

    // Subtle organic stall buffet flutter on wings
    const buffetAmp = stallStage === 2 ? 0.11 : stallStage === 1 ? 0.04 : 0;
    const leftBuffet = buffetAmp * Math.sin(this.animTime * 34 + 0.4);
    const rightBuffet = buffetAmp * Math.sin(this.animTime * 37 + 1.9);
    const aileronDeflect =
      !isGrounded && !isFlapping ? clamp(input.roll, -1, 1) * 0.14 : 0;

    this.applyWingPose(this.leftWing, leftBuffet, aileronDeflect);
    this.applyWingPose(this.rightWing, rightBuffet, aileronDeflect);

    // --- 3. Neck, Head, Tail & Legs Secondary Organic Motion ---
    const yawTurn = clamp(input.yaw * 0.25 + input.roll * 0.18, -0.35, 0.35);
    const pitchLook = clamp(-input.pitch * 0.16, -0.22, 0.22);
    for (let i = 0; i < this.neckSegments.length; i++) {
      const seg = this.neckSegments[i]!;
      seg.rotation.y = yawTurn * (0.35 + i * 0.18);
      seg.rotation.x = pitchLook * 0.35 + (isGrounded ? -0.06 : 0.04);
    }
    this.headPivot.rotation.y = yawTurn * 0.35;
    this.headPivot.rotation.x = pitchLook * 0.4;

    const tailSwayBase =
      -yawTurn * 0.45 + Math.sin(this.animTime * (isFlapping ? 6.5 : 2.1)) * (isGrounded ? 0.03 : 0.06);
    for (let i = 0; i < this.tailSegments.length; i++) {
      const seg = this.tailSegments[i]!;
      const weight = 0.35 + i * 0.18;
      seg.rotation.y = tailSwayBase * weight;
      seg.rotation.x = (isFlapping ? -this.smoothFlap * 0.12 : 0.02) * weight;
    }

    // All 4 quadruped legs stand upright on pad when Grounded, trail organically in glide/flap, tuck sleeker on sweep
    const flapRecoil = isFlapping ? -this.smoothFlap * 0.14 : 0;
    const frontLegPose = lerp(
      -0.45 - 0.37 * this.smoothSweep + flapRecoil,
      0.0,
      this.smoothGroundFold,
    );
    const hindLegPose = lerp(
      -0.62 - 0.2 * this.smoothSweep + flapRecoil * 1.1,
      0.0,
      this.smoothGroundFold,
    );
    for (const leg of this.frontLegPivots) {
      leg.rotation.x = frontLegPose;
    }
    for (const leg of this.hindLegPivots) {
      leg.rotation.x = hindLegPose;
    }

    // --- 4. World-Space Wingtip Vortex & Stall Trails ---
    this.root.updateMatrixWorld(true);
    this.leftWing.wingtipMarker.getWorldPosition(this.tmpLeftTip);
    this.rightWing.wingtipMarker.getWorldPosition(this.tmpRightTip);

    const vortexIntensity = clamp((telemetry.iasKts - 115) / 130, 0, 1) * 0.45;
    const gIntensity = clamp((telemetry.gLoad - 1.6) / 2.2, 0, 1) * 0.5;
    const stallIntensity = stallStage === 2 ? 0.65 : stallStage === 1 ? 0.3 : 0;
    const trailOpacity = isGrounded ? 0 : clamp(Math.max(vortexIntensity, gIntensity, stallIntensity), 0, 0.72);
    const trailColor = stallStage >= 1 ? 0xfbbf24 : kitId === 2 && telemetry.boosterThrottle > 0.2 ? 0xf0abfc : 0x7dd3fc;

    this.updateTrail(this.leftTrail, this.tmpLeftTip, trailOpacity, trailColor);
    this.updateTrail(this.rightTrail, this.tmpRightTip, trailOpacity, trailColor);
  }

  private applyWingPose(wing: WingRig, buffet: number, aileron = 0): void {
    const s = wing.side;
    const fold = this.smoothGroundFold;

    // Sweep back on F / high speed, or fold neatly when Grounded
    const sweepYaw = this.smoothSweep * 0.68 + fold * 0.92;
    // Flare forward & pitch downward as organic air-brake on Ctrl/X
    const flarePitch = this.smoothFlare * 0.62;
    const flareSweepForward = this.smoothFlare * 0.24;

    // Inner wing shoulder rotation
    const innerRoll =
      (this.smoothFlap * (1 - fold) + fold * -0.45 + buffet) * s +
      aileron * (1 - fold);
    const innerYaw = (-sweepYaw + flareSweepForward) * s;
    wing.shoulderPivot.rotation.set(flarePitch, innerYaw, innerRoll);

    // Outer wing elbow whip + fold
    const outerRoll =
      (this.smoothOuterLag * (1 - fold) + fold * -0.85 + buffet * 1.4) * s +
      aileron * 0.6 * (1 - fold);
    const outerYaw = (-this.smoothSweep * 0.32 - fold * 0.55) * s;
    wing.elbowPivot.rotation.set(flarePitch * 0.35, outerYaw, outerRoll);
  }

  private updateTrail(
    trail: WingtipTrail,
    tipWorld: THREE.Vector3,
    opacity: number,
    colorHex: number,
  ): void {
    const arr = trail.positions;
    if (!trail.initialized) {
      for (let i = 0; i < TRAIL_POINTS; i++) {
        arr[i * 3] = tipWorld.x;
        arr[i * 3 + 1] = tipWorld.y;
        arr[i * 3 + 2] = tipWorld.z;
      }
      trail.initialized = true;
    } else {
      // Shift points backward along the ring buffer
      for (let i = TRAIL_POINTS - 1; i > 0; i--) {
        arr[i * 3] = arr[(i - 1) * 3]!;
        arr[i * 3 + 1] = arr[(i - 1) * 3 + 1]!;
        arr[i * 3 + 2] = arr[(i - 1) * 3 + 2]!;
      }
      arr[0] = tipWorld.x;
      arr[1] = tipWorld.y;
      arr[2] = tipWorld.z;
    }

    const posAttr = trail.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    trail.material.color.setHex(colorHex);
    trail.material.opacity = opacity;
    trail.line.visible = opacity > 0.02;
  }
}
