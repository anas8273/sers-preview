import * as THREE from "three";

export const PROCEDURAL_MODEL_IDS = [
  "cell-biology",
  "human-heart",
  "solar-system",
  "carbon-molecule",
  "volcano-layers",
  "geometric-solids",
  "electromagnet-circuit",
  "respiratory-lungs",
] as const;

export type ProceduralModelId = (typeof PROCEDURAL_MODEL_IDS)[number];

export interface ProceduralModelPart {
  mesh: THREE.Object3D;
  basePos: THREE.Vector3;
  explodeOffset: THREE.Vector3;
  hotspotId?: string;
}

export interface ProceduralSersModel {
  modelId: string;
  group: THREE.Group;
  parts: ProceduralModelPart[];
  triangleCount: number;
  animate: (elapsedSec: number, deltaSec: number) => void;
  dispose: () => void;
}

interface RegisterPartOptions {
  hotspotId?: string;
  clippable?: boolean;
}

class ModelBuilder {
  readonly group = new THREE.Group();
  readonly parts: ProceduralModelPart[] = [];
  private readonly animators: Array<(elapsedSec: number, deltaSec: number) => void> = [];

  constructor(modelId: string) {
    this.group.name = `sers-model-${modelId}`;
    this.group.userData.modelId = modelId;
    this.group.userData.crossSectionEnabled = false;
  }

  addPart(
    obj: THREE.Object3D,
    explodeOffset: THREE.Vector3,
    options: RegisterPartOptions = {},
  ): THREE.Object3D {
    const clippable = options.clippable ?? true;
    obj.userData.clippable = clippable;
    if (options.hotspotId) {
      obj.userData.hotspotId = options.hotspotId;
    }
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        if (child.userData.clippable === undefined) {
          child.userData.clippable = clippable;
        }
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (mat && mat.userData.originalSide === undefined) {
            mat.userData.originalSide = mat.side;
          }
        }
      }
    });
    this.group.add(obj);
    this.parts.push({
      mesh: obj,
      basePos: obj.position.clone(),
      explodeOffset: explodeOffset.clone(),
      hotspotId: options.hotspotId,
    });
    return obj;
  }

  onAnimate(fn: (elapsedSec: number, deltaSec: number) => void): void {
    this.animators.push(fn);
  }

  finalize(modelId: string): ProceduralSersModel {
    const triangleCount = countGroupTriangles(this.group);
    const animators = this.animators;
    const group = this.group;
    const parts = this.parts;

    return {
      modelId,
      group,
      parts,
      triangleCount,
      animate: (elapsedSec: number, deltaSec: number) => {
        for (let i = 0; i < animators.length; i += 1) {
          animators[i](elapsedSec, deltaSec);
        }
      },
      dispose: () => disposeObject3D(group),
    };
  }
}

export function countGroupTriangles(root: THREE.Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry;
      const instanceCount = obj instanceof THREE.InstancedMesh ? obj.count : 1;
      if (geo.index) {
        total += Math.floor(geo.index.count / 3) * instanceCount;
      } else if (geo.attributes.position) {
        total += Math.floor(geo.attributes.position.count / 3) * instanceCount;
      }
    }
  });
  return total;
}

export function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      if (obj.geometry) {
        geometries.add(obj.geometry);
      }
      if (Array.isArray(obj.material)) {
        for (const mat of obj.material) {
          if (mat) materials.add(mat);
        }
      } else if (obj.material) {
        materials.add(obj.material);
      }
    }
  });

  geometries.forEach((geo) => geo.dispose());
  materials.forEach((mat) => {
    for (const value of Object.values(mat)) {
      if (value instanceof THREE.Texture) {
        value.dispose();
      }
    }
    mat.dispose();
  });

  root.clear();
}

export function applyExplodeFactor(parts: ProceduralModelPart[], factor0to1: number): void {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(factor0to1) ? factor0to1 : 0));
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    part.mesh.position.set(
      part.basePos.x + part.explodeOffset.x * clamped,
      part.basePos.y + part.explodeOffset.y * clamped,
      part.basePos.z + part.explodeOffset.z * clamped,
    );
  }
}

export function applyCrossSection(
  group: THREE.Group,
  enabled: boolean,
  clipPlane: THREE.Plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0.02),
): void {
  group.userData.crossSectionEnabled = enabled;
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData.clippable === false) return;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      if (mat.userData.originalSide === undefined) {
        mat.userData.originalSide = mat.side;
      }
      mat.clippingPlanes = enabled ? [clipPlane] : [];
      mat.clipShadows = enabled;
      mat.side = enabled ? THREE.DoubleSide : (mat.userData.originalSide as THREE.Side);
      mat.needsUpdate = true;
    }
  });
}

function makeStandardMat(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    roughness: 0.45,
    metalness: 0.08,
    ...params,
  });
}

// ---------------------------------------------------------------------------
// 1. Cell Biology (الخلية النباتية والحيوانية)
// ---------------------------------------------------------------------------
function buildCellBiologyModel(): ProceduralSersModel {
  const b = new ModelBuilder("cell-biology");

  // Outer hexagonal plant cell wall (semi-transparent cutaway shell)
  const wallGeo = new THREE.CylinderGeometry(1.55, 1.55, 1.15, 6, 1, false);
  const wallMat = makeStandardMat({
    color: 0x059669,
    transparent: true,
    opacity: 0.34,
    roughness: 0.35,
    depthWrite: false,
  });
  const cellWall = new THREE.Mesh(wallGeo, wallMat);
  cellWall.name = "cell-wall";
  b.addPart(cellWall, new THREE.Vector3(0, -0.55, 0), {
    hotspotId: "cell-wall",
    clippable: true,
  });

  // Inner plasma membrane
  const membraneGeo = new THREE.CylinderGeometry(1.4, 1.4, 1.0, 6, 1, false);
  const membraneMat = makeStandardMat({
    color: 0x34d399,
    transparent: true,
    opacity: 0.28,
    roughness: 0.25,
    depthWrite: false,
  });
  const membrane = new THREE.Mesh(membraneGeo, membraneMat);
  membrane.name = "plasma-membrane";
  b.addPart(membrane, new THREE.Vector3(0, -0.25, 0), {
    hotspotId: "cell-wall",
    clippable: true,
  });

  // Nucleus + Nucleolus + Chromatin ring
  const nucleusGroup = new THREE.Group();
  nucleusGroup.position.set(-0.32, 0.12, 0.08);
  const nucleusMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 20, 16),
    makeStandardMat({ color: 0x6d28d9, roughness: 0.35, transparent: true, opacity: 0.88 }),
  );
  const nucleolusMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 14, 12),
    makeStandardMat({ color: 0x3b0764, emissive: 0x4c1d95, emissiveIntensity: 0.25 }),
  );
  const erRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.54, 0.045, 8, 22, Math.PI * 1.45),
    makeStandardMat({ color: 0x8b5cf6, roughness: 0.4 }),
  );
  erRing.rotation.x = Math.PI * 0.4;
  nucleusGroup.add(nucleusMesh, nucleolusMesh, erRing);
  b.addPart(nucleusGroup, new THREE.Vector3(-0.65, 0.85, 0.35), {
    hotspotId: "cell-nucleus",
    clippable: false,
  });

  // Central Vacuole
  const vacuole = new THREE.Mesh(
    new THREE.SphereGeometry(0.48, 18, 14),
    makeStandardMat({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.62,
      roughness: 0.18,
    }),
  );
  vacuole.scale.set(1.18, 0.72, 0.95);
  vacuole.position.set(0.45, -0.04, -0.2);
  b.addPart(vacuole, new THREE.Vector3(0.75, 0.45, -0.45), {
    clippable: false,
  });

  // Chloroplasts (4 emerald discs with thylakoid stacks)
  const chloroplastPositions: Array<[number, number, number, number]> = [
    [-0.82, 0.05, -0.52, 0.4],
    [0.86, 0.14, 0.48, -0.5],
    [-0.58, -0.22, 0.78, 0.9],
    [0.24, 0.25, 0.82, -0.2],
  ];
  const chloroplastGroup = new THREE.Group();
  const chloroMat = makeStandardMat({ color: 0x16a34a, roughness: 0.35 });
  const thylakoidMat = makeStandardMat({ color: 0x14532d, roughness: 0.5 });
  chloroplastPositions.forEach(([x, y, z, rot]) => {
    const item = new THREE.Group();
    item.position.set(x, y, z);
    item.rotation.y = rot;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.22, 6, 12), chloroMat);
    body.rotation.z = Math.PI / 2;
    body.scale.set(1, 1, 0.62);
    const granum = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 8), thylakoidMat);
    item.add(body, granum);
    chloroplastGroup.add(item);
  });
  b.addPart(chloroplastGroup, new THREE.Vector3(0.85, 0.65, 0.65), {
    hotspotId: "cell-chloroplast",
    clippable: false,
  });

  // Mitochondria (3 warm amber capsules with cristae ridges)
  const mitoPositions: Array<[number, number, number, number]> = [
    [0.72, -0.24, -0.68, 0.6],
    [-0.86, 0.2, 0.32, -0.7],
    [0.12, -0.28, 0.62, 0.3],
  ];
  const mitoGroup = new THREE.Group();
  const mitoMat = makeStandardMat({ color: 0xea580c, roughness: 0.4 });
  const cristaMat = makeStandardMat({ color: 0xfdba74, roughness: 0.5 });
  mitoPositions.forEach(([x, y, z, rot]) => {
    const item = new THREE.Group();
    item.position.set(x, y, z);
    item.rotation.set(0.2, rot, 0.4);
    const shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.2, 6, 12), mitoMat);
    shell.rotation.z = Math.PI / 2;
    const ridge = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 6, 12), cristaMat);
    item.add(shell, ridge);
    mitoGroup.add(item);
  });
  b.addPart(mitoGroup, new THREE.Vector3(-0.75, -0.55, 0.7), {
    hotspotId: "cell-mitochondria",
    clippable: false,
  });

  b.onAnimate((elapsedSec) => {
    nucleusGroup.rotation.y = elapsedSec * 0.28;
    chloroplastGroup.position.y = Math.sin(elapsedSec * 1.4) * 0.03;
  });

  return b.finalize("cell-biology");
}

// ---------------------------------------------------------------------------
// 2. Human Heart (القلب والدورة الدموية)
// ---------------------------------------------------------------------------
function buildHumanHeartModel(): ProceduralSersModel {
  const b = new ModelBuilder("human-heart");

  const arterialRed = makeStandardMat({ color: 0xdc2626, roughness: 0.32, metalness: 0.05 });
  const deepMuscleRed = makeStandardMat({ color: 0x991b1b, roughness: 0.38 });
  const venousBlue = makeStandardMat({ color: 0x2563eb, roughness: 0.35 });
  const pulmonaryTeal = makeStandardMat({ color: 0x1d4ed8, roughness: 0.35 });
  const septumMat = makeStandardMat({ color: 0xfca5a5, roughness: 0.55 });

  // Left Ventricle (thick muscular apex on anatomical left -> +X in viewer)
  const leftVentricle = new THREE.Mesh(new THREE.SphereGeometry(0.68, 22, 18), arterialRed);
  leftVentricle.scale.set(0.88, 1.32, 0.85);
  leftVentricle.position.set(0.26, -0.25, 0.04);
  leftVentricle.rotation.z = 0.26;
  b.addPart(leftVentricle, new THREE.Vector3(0.68, -0.35, 0.25), {
    hotspotId: "heart-left-ventricle",
    clippable: true,
  });

  // Right Ventricle (venous pump -> -X in viewer)
  const rightVentricle = new THREE.Mesh(new THREE.SphereGeometry(0.6, 20, 16), deepMuscleRed);
  rightVentricle.scale.set(0.82, 1.18, 0.8);
  rightVentricle.position.set(-0.3, -0.22, 0.08);
  rightVentricle.rotation.z = -0.22;
  b.addPart(rightVentricle, new THREE.Vector3(-0.68, -0.32, 0.3), {
    hotspotId: "heart-valves",
    clippable: true,
  });

  // Interventricular Septum (interior divider revealed on cross-section)
  const septum = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.05, 1.1, 10), septumMat);
  septum.position.set(-0.02, -0.24, 0.05);
  b.addPart(septum, new THREE.Vector3(0, -0.65, 0), {
    hotspotId: "heart-valves",
    clippable: false,
  });

  // Left & Right Atria
  const leftAtrium = new THREE.Mesh(new THREE.SphereGeometry(0.4, 18, 14), arterialRed);
  leftAtrium.position.set(0.36, 0.44, -0.05);
  b.addPart(leftAtrium, new THREE.Vector3(0.65, 0.52, -0.2), {
    hotspotId: "heart-left-ventricle",
    clippable: true,
  });

  const rightAtrium = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14), venousBlue);
  rightAtrium.position.set(-0.42, 0.42, 0.02);
  b.addPart(rightAtrium, new THREE.Vector3(-0.68, 0.5, 0.15), {
    hotspotId: "heart-right-atrium",
    clippable: true,
  });

  // Aortic Arch + 3 superior branches
  const aortaGroup = new THREE.Group();
  const aortaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.1, 0.35, 0.02),
    new THREE.Vector3(0.14, 0.92, 0.04),
    new THREE.Vector3(-0.1, 1.24, -0.06),
    new THREE.Vector3(-0.32, 0.96, -0.22),
    new THREE.Vector3(-0.24, 0.05, -0.32),
  ]);
  const aortaTube = new THREE.Mesh(new THREE.TubeGeometry(aortaCurve, 26, 0.16, 12, false), arterialRed);
  aortaGroup.add(aortaTube);

  [-0.12, 0.02, 0.15].forEach((offsetX, idx) => {
    const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.052, 0.34, 8), arterialRed);
    branch.position.set(offsetX - 0.04, 1.38 - idx * 0.02, -0.04 - idx * 0.02);
    aortaGroup.add(branch);
  });
  b.addPart(aortaGroup, new THREE.Vector3(0.25, 0.95, -0.2), {
    hotspotId: "heart-aorta",
    clippable: false,
  });

  // Pulmonary Artery + Superior Vena Cava
  const vesselsGroup = new THREE.Group();
  const pulmonaryCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.18, 0.24, 0.22),
    new THREE.Vector3(-0.08, 0.72, 0.24),
    new THREE.Vector3(0.28, 0.86, 0.12),
  ]);
  const pulmonaryTube = new THREE.Mesh(
    new THREE.TubeGeometry(pulmonaryCurve, 18, 0.12, 10, false),
    pulmonaryTeal,
  );
  const venaCava = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.82, 12), venousBlue);
  venaCava.position.set(-0.56, 0.88, -0.04);
  vesselsGroup.add(pulmonaryTube, venaCava);
  b.addPart(vesselsGroup, new THREE.Vector3(-0.65, 0.85, 0.35), {
    hotspotId: "heart-right-atrium",
    clippable: false,
  });

  // Realistic lub-dub cardiac cycle pulse
  b.onAnimate((elapsedSec) => {
    const cycle = elapsedSec % 1.05;
    const lub = Math.exp(-Math.pow((cycle - 0.14) / 0.06, 2)) * 0.055;
    const dub = Math.exp(-Math.pow((cycle - 0.34) / 0.055, 2)) * 0.032;
    const pulse = 1 + lub + dub;
    b.group.scale.set(pulse, 1 + (pulse - 1) * 0.65, pulse);
  });

  return b.finalize("human-heart");
}

// ---------------------------------------------------------------------------
// 3. Solar System (المجموعة الشمسية وحركة الكواكب)
// ---------------------------------------------------------------------------
function buildSolarSystemModel(): ProceduralSersModel {
  const b = new ModelBuilder("solar-system");

  // Glowing Sun + Corona shell
  const sunGroup = new THREE.Group();
  const sunCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.48, 22, 18),
    makeStandardMat({
      color: 0xf59e0b,
      emissive: 0xf97316,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    }),
  );
  const sunCorona = new THREE.Mesh(
    new THREE.SphereGeometry(0.58, 18, 14),
    makeStandardMat({
      color: 0xfde047,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    }),
  );
  sunGroup.add(sunCore, sunCorona);
  b.addPart(sunGroup, new THREE.Vector3(0, 0.65, 0), {
    hotspotId: "solar-sun",
    clippable: false,
  });

  interface PlanetSpec {
    name: string;
    radius: number;
    orbitRadius: number;
    color: number;
    speed: number;
    phase: number;
    hotspotId?: string;
    hasRings?: boolean;
    hasMoon?: boolean;
  }

  const planets: PlanetSpec[] = [
    { name: "mercury", radius: 0.075, orbitRadius: 0.78, color: 0x9ca3af, speed: 1.55, phase: 0.4 },
    { name: "venus", radius: 0.11, orbitRadius: 1.04, color: 0xeab308, speed: 1.15, phase: 1.7 },
    {
      name: "earth",
      radius: 0.135,
      orbitRadius: 1.35,
      color: 0x2563eb,
      speed: 0.85,
      phase: 2.8,
      hotspotId: "solar-earth",
      hasMoon: true,
    },
    { name: "mars", radius: 0.105, orbitRadius: 1.66, color: 0xdc2626, speed: 0.66, phase: 4.1 },
    {
      name: "jupiter",
      radius: 0.24,
      orbitRadius: 2.08,
      color: 0xd97706,
      speed: 0.44,
      phase: 0.9,
      hotspotId: "solar-jupiter",
    },
    {
      name: "saturn",
      radius: 0.2,
      orbitRadius: 2.58,
      color: 0xfcd34d,
      speed: 0.32,
      phase: 5.2,
      hotspotId: "solar-saturn",
      hasRings: true,
    },
    { name: "uranus", radius: 0.15, orbitRadius: 3.0, color: 0x38bdf8, speed: 0.23, phase: 3.4 },
  ];

  const orbitMat = makeStandardMat({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.32,
    roughness: 0.8,
  });

  const pivots: Array<{ pivot: THREE.Group; speed: number; phase: number }> = [];

  planets.forEach((spec, idx) => {
    const orbitContainer = new THREE.Group();

    const ring = new THREE.Mesh(new THREE.TorusGeometry(spec.orbitRadius, 0.008, 6, 48), orbitMat);
    ring.rotation.x = Math.PI / 2;
    orbitContainer.add(ring);

    const pivot = new THREE.Group();
    pivot.rotation.y = spec.phase;
    const planetMesh = new THREE.Mesh(
      new THREE.SphereGeometry(spec.radius, 16, 14),
      makeStandardMat({ color: spec.color, roughness: 0.45 }),
    );
    planetMesh.position.set(spec.orbitRadius, 0, 0);
    pivot.add(planetMesh);

    if (spec.hasMoon) {
      const moon = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 10, 8),
        makeStandardMat({ color: 0xe2e8f0, roughness: 0.7 }),
      );
      moon.position.set(spec.orbitRadius + 0.22, 0.04, 0.08);
      pivot.add(moon);
    }

    if (spec.hasRings) {
      const saturnRing = new THREE.Mesh(
        new THREE.RingGeometry(spec.radius * 1.35, spec.radius * 2.15, 28),
        makeStandardMat({
          color: 0xfde68a,
          transparent: true,
          opacity: 0.78,
          side: THREE.DoubleSide,
          roughness: 0.5,
        }),
      );
      saturnRing.position.copy(planetMesh.position);
      saturnRing.rotation.x = Math.PI / 2.35;
      saturnRing.rotation.y = 0.28;
      pivot.add(saturnRing);
    }

    orbitContainer.add(pivot);
    pivots.push({ pivot, speed: spec.speed, phase: spec.phase });

    // Vertical stagger on explode so students see concentric orbital planes clearly
    const explodeY = (idx - 3) * 0.24;
    b.addPart(orbitContainer, new THREE.Vector3(0, explodeY, 0), {
      hotspotId: spec.hotspotId,
      clippable: true,
    });
  });

  // Scale slightly so all 7 orbits fit cleanly in the default camera frustum
  b.group.scale.setScalar(0.68);

  b.onAnimate((elapsedSec) => {
    sunCore.rotation.y = elapsedSec * 0.22;
    for (let i = 0; i < pivots.length; i += 1) {
      pivots[i].pivot.rotation.y = pivots[i].phase + elapsedSec * pivots[i].speed * 0.55;
    }
  });

  return b.finalize("solar-system");
}

// ---------------------------------------------------------------------------
// 4. Carbon Molecule (ذرة الكربون والروابط التساهمية — CH4)
// ---------------------------------------------------------------------------
function buildCarbonMoleculeModel(): ProceduralSersModel {
  const b = new ModelBuilder("carbon-molecule");

  // Central Carbon Nucleus (6 red protons + 6 silver neutrons)
  const nucleusGroup = new THREE.Group();
  const protonMat = makeStandardMat({ color: 0xdc2626, roughness: 0.3 });
  const neutronMat = makeStandardMat({ color: 0x64748b, roughness: 0.4 });
  const nucleonGeo = new THREE.SphereGeometry(0.145, 12, 10);

  const nucleonOffsets: Array<[number, number, number]> = [
    [0.12, 0.08, 0.08],
    [-0.12, -0.08, 0.08],
    [0.08, -0.12, -0.08],
    [-0.08, 0.12, -0.08],
    [0.16, -0.04, -0.06],
    [-0.16, 0.04, 0.06],
    [0.0, 0.16, 0.06],
    [0.0, -0.16, -0.06],
    [0.06, 0.02, 0.16],
    [-0.06, -0.02, -0.16],
    [-0.1, 0.1, 0.1],
    [0.1, -0.1, 0.1],
  ];

  nucleonOffsets.forEach(([x, y, z], i) => {
    const nucleon = new THREE.Mesh(nucleonGeo, i % 2 === 0 ? protonMat : neutronMat);
    nucleon.position.set(x, y, z);
    nucleusGroup.add(nucleon);
  });
  b.addPart(nucleusGroup, new THREE.Vector3(0, 0, 0), {
    hotspotId: "carbon-core",
    clippable: false,
  });

  // 4 Tetrahedral Covalent Bonds + Hydrogen atoms
  const tetDirs = [
    new THREE.Vector3(1, 1, 1).normalize(),
    new THREE.Vector3(1, -1, -1).normalize(),
    new THREE.Vector3(-1, 1, -1).normalize(),
    new THREE.Vector3(-1, -1, 1).normalize(),
  ];

  const bondMat = makeStandardMat({ color: 0xcbd5e1, metalness: 0.35, roughness: 0.25 });
  const hydrogenMat = makeStandardMat({ color: 0x0ea5e9, roughness: 0.25 });
  const pairMat = makeStandardMat({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.4,
  });

  const bondLength = 1.25;
  tetDirs.forEach((dir, idx) => {
    const armGroup = new THREE.Group();

    const bondCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, bondLength, 12), bondMat);
    bondCyl.position.copy(dir).multiplyScalar(bondLength * 0.5);
    bondCyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    const hydrogen = new THREE.Mesh(new THREE.SphereGeometry(0.28, 18, 14), hydrogenMat);
    hydrogen.position.copy(dir).multiplyScalar(bondLength);

    // Shared electron pair collar
    const pairRing = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.025, 8, 18), pairMat);
    pairRing.position.copy(dir).multiplyScalar(bondLength * 0.56);
    pairRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);

    armGroup.add(bondCyl, hydrogen, pairRing);
    b.addPart(armGroup, dir.clone().multiplyScalar(0.68), {
      hotspotId: idx === 0 ? "carbon-covalent-bond" : idx === 3 ? "carbon-angle" : "carbon-hydrogen",
      clippable: true,
    });
  });

  // Electron orbital shells (K & L)
  const shellGroup = new THREE.Group();
  const shellMat = makeStandardMat({
    color: 0x10b981,
    transparent: true,
    opacity: 0.42,
    roughness: 0.3,
  });
  const electronMat = makeStandardMat({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.65,
  });

  const orbits: THREE.Group[] = [];
  [
    { r: 0.65, rx: 0.45, rz: 0.2 },
    { r: 1.52, rx: 1.05, rz: -0.55 },
    { r: 1.52, rx: -0.75, rz: 0.85 },
  ].forEach((cfg) => {
    const orbitWrap = new THREE.Group();
    orbitWrap.rotation.set(cfg.rx, 0, cfg.rz);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(cfg.r, 0.014, 8, 36), shellMat);
    const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), electronMat);
    e1.position.set(cfg.r, 0, 0);
    const e2 = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), electronMat);
    e2.position.set(-cfg.r, 0, 0);
    orbitWrap.add(ring, e1, e2);
    shellGroup.add(orbitWrap);
    orbits.push(orbitWrap);
  });

  b.addPart(shellGroup, new THREE.Vector3(0, 0.55, 0), {
    hotspotId: "carbon-angle",
    clippable: false,
  });

  b.onAnimate((elapsedSec) => {
    orbits.forEach((orbit, idx) => {
      orbit.rotation.z += 0.008 * (idx + 1) * (idx % 2 === 0 ? 1 : -1);
    });
    nucleusGroup.rotation.y = elapsedSec * 0.4;
  });

  return b.finalize("carbon-molecule");
}

// ---------------------------------------------------------------------------
// 5. Volcano Layers (البركان وطبقات الأرض)
// ---------------------------------------------------------------------------
function buildVolcanoLayersModel(): ProceduralSersModel {
  const b = new ModelBuilder("volcano-layers");

  // Earth Crust & Mantle Base Slabs
  const lowerMantle = new THREE.Mesh(
    new THREE.CylinderGeometry(1.75, 1.85, 0.36, 28),
    makeStandardMat({ color: 0xb91c1c, emissive: 0x7f1d1d, emissiveIntensity: 0.3, roughness: 0.65 }),
  );
  lowerMantle.position.set(0, -0.92, 0);
  b.addPart(lowerMantle, new THREE.Vector3(0, -0.75, 0), {
    hotspotId: "volcano-crust-strata",
    clippable: true,
  });

  const crustLayer = new THREE.Mesh(
    new THREE.CylinderGeometry(1.68, 1.75, 0.32, 28),
    makeStandardMat({ color: 0x78716c, roughness: 0.85 }),
  );
  crustLayer.position.set(0, -0.58, 0);
  b.addPart(crustLayer, new THREE.Vector3(0, -0.35, 0), {
    hotspotId: "volcano-crust-strata",
    clippable: true,
  });

  // Outer Volcanic Stratocone (cutaway clippable!)
  const coneGroup = new THREE.Group();
  const outerCone = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 1.48, 1.48, 28, 3, false),
    makeStandardMat({ color: 0x57534e, roughness: 0.9 }),
  );
  outerCone.position.set(0, 0.3, 0);

  const ashBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 1.12, 0.38, 24),
    makeStandardMat({ color: 0x44403c, roughness: 0.92 }),
  );
  ashBand.position.set(0, 0.14, 0);
  coneGroup.add(outerCone, ashBand);
  b.addPart(coneGroup, new THREE.Vector3(0, 0.25, 0), {
    hotspotId: "volcano-conduit",
    clippable: true,
  });

  // Glowing Internal Magma Chamber + Central Conduit + Side Vent (stays visible in cross-section!)
  const magmaMat = makeStandardMat({
    color: 0xf97316,
    emissive: 0xea580c,
    emissiveIntensity: 0.78,
    roughness: 0.25,
  });
  const magmaGroup = new THREE.Group();
  const magmaChamber = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 16), magmaMat);
  magmaChamber.scale.set(1.35, 0.65, 1.15);
  magmaChamber.position.set(0, -0.52, 0);

  const conduit = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 1.58, 16), magmaMat);
  conduit.position.set(0, 0.28, 0);

  const sideVent = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.72, 10), magmaMat);
  sideVent.position.set(0.35, 0.26, 0.12);
  sideVent.rotation.z = -0.78;
  magmaGroup.add(magmaChamber, conduit, sideVent);
  b.addPart(magmaGroup, new THREE.Vector3(0.55, 0.15, 0.45), {
    hotspotId: "volcano-magma-chamber",
    clippable: false,
  });

  // Crater Lava Pool + Rising Ash/Lava Plume
  const plumeGroup = new THREE.Group();
  const craterPool = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.22, 0.12, 16),
    makeStandardMat({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 0.9 }),
  );
  craterPool.position.set(0, 1.04, 0);
  plumeGroup.add(craterPool);

  const puffMat = makeStandardMat({
    color: 0xd6d3d1,
    transparent: true,
    opacity: 0.68,
    roughness: 0.95,
  });
  const puffs: THREE.Mesh[] = [];
  [
    [0, 1.28, 0, 0.18],
    [0.14, 1.52, -0.06, 0.24],
    [-0.12, 1.72, 0.08, 0.28],
  ].forEach(([x, y, z, r]) => {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), puffMat);
    puff.position.set(x, y, z);
    plumeGroup.add(puff);
    puffs.push(puff);
  });
  b.addPart(plumeGroup, new THREE.Vector3(0, 0.95, 0), {
    hotspotId: "volcano-crater",
    clippable: false,
  });

  b.onAnimate((elapsedSec) => {
    puffs.forEach((puff, idx) => {
      puff.position.y = 1.28 + idx * 0.22 + Math.sin(elapsedSec * 2 + idx) * 0.05;
      const s = 1 + Math.sin(elapsedSec * 1.6 + idx) * 0.08;
      puff.scale.setScalar(s);
    });
  });

  return b.finalize("volcano-layers");
}

// ---------------------------------------------------------------------------
// 6. Geometric Solids (المجسمات الهندسية والفراغية)
// ---------------------------------------------------------------------------
function buildGeometricSolidsModel(): ProceduralSersModel {
  const b = new ModelBuilder("geometric-solids");

  // 3D Coordinate Axes + Base Grid Ring
  const axesGroup = new THREE.Group();
  const makeAxis = (color: number, dir: THREE.Vector3) => {
    const axis = new THREE.Group();
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 2.6, 8),
      makeStandardMat({ color }),
    );
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 10), makeStandardMat({ color }));
    tip.position.set(0, 1.36, 0);
    axis.add(rod, tip);
    axis.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    return axis;
  };
  axesGroup.add(
    makeAxis(0xef4444, new THREE.Vector3(1, 0, 0)),
    makeAxis(0x10b981, new THREE.Vector3(0, 1, 0)),
    makeAxis(0x3b82f6, new THREE.Vector3(0, 0, 1)),
  );
  const baseRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.42, 0.014, 8, 40),
    makeStandardMat({ color: 0x94a3b8, transparent: true, opacity: 0.45 }),
  );
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = -0.58;
  axesGroup.add(baseRing);
  b.addPart(axesGroup, new THREE.Vector3(0, -0.45, 0), { clippable: false });

  // Square Pyramid (Diriyah Gold)
  const pyramidGroup = new THREE.Group();
  pyramidGroup.position.set(-0.72, 0.05, 0.58);
  const pyramidGeo = new THREE.ConeGeometry(0.54, 0.96, 4);
  const pyramidMesh = new THREE.Mesh(
    pyramidGeo,
    makeStandardMat({ color: 0xd97706, roughness: 0.3, metalness: 0.18 }),
  );
  const pyramidWire = new THREE.Mesh(
    new THREE.ConeGeometry(0.555, 0.98, 4),
    new THREE.MeshBasicMaterial({ color: 0xfef3c7, wireframe: true }),
  );
  pyramidGroup.add(pyramidMesh, pyramidWire);
  b.addPart(pyramidGroup, new THREE.Vector3(-0.75, 0.45, 0.55), {
    hotspotId: "geo-pyramid",
    clippable: true,
  });

  // Cube (Emerald)
  const cubeGroup = new THREE.Group();
  cubeGroup.position.set(0.75, -0.02, 0.55);
  const cubeMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.76, 0.76, 0.76),
    makeStandardMat({ color: 0x059669, roughness: 0.32 }),
  );
  const cubeWire = new THREE.Mesh(
    new THREE.BoxGeometry(0.78, 0.78, 0.78),
    new THREE.MeshBasicMaterial({ color: 0xd1fae5, wireframe: true }),
  );
  cubeGroup.add(cubeMesh, cubeWire);
  b.addPart(cubeGroup, new THREE.Vector3(0.78, 0.35, 0.58), {
    hotspotId: "geo-cube",
    clippable: true,
  });

  // Sphere with Equator & Meridian (Royal Blue)
  const sphereGroup = new THREE.Group();
  sphereGroup.position.set(-0.68, 0.06, -0.68);
  const sphereMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 22, 18),
    makeStandardMat({ color: 0x2563eb, roughness: 0.24, metalness: 0.12 }),
  );
  const equator = new THREE.Mesh(
    new THREE.TorusGeometry(0.475, 0.014, 8, 32),
    makeStandardMat({ color: 0xbfdbfe }),
  );
  equator.rotation.x = Math.PI / 2;
  sphereGroup.add(sphereMesh, equator);
  b.addPart(sphereGroup, new THREE.Vector3(-0.72, 0.55, -0.72), {
    hotspotId: "geo-sphere",
    clippable: true,
  });

  // Cylinder (Warm Coral/Violet)
  const cylGroup = new THREE.Group();
  cylGroup.position.set(0.72, 0.04, -0.66);
  const cylMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.38, 0.38, 0.92, 24),
    makeStandardMat({ color: 0x7c3aed, roughness: 0.32 }),
  );
  cylGroup.add(cylMesh);
  b.addPart(cylGroup, new THREE.Vector3(0.76, 0.45, -0.7), {
    hotspotId: "geo-cylinder",
    clippable: true,
  });

  b.onAnimate((elapsedSec) => {
    pyramidGroup.rotation.y = elapsedSec * 0.35;
    cubeGroup.rotation.y = -elapsedSec * 0.3;
    sphereGroup.rotation.y = elapsedSec * 0.45;
  });

  return b.finalize("geometric-solids");
}

// ---------------------------------------------------------------------------
// 7. Electromagnet Circuit (الدائرة الكهربائية والمجال المغناطيسي)
// ---------------------------------------------------------------------------
function buildElectromagnetCircuitModel(): ProceduralSersModel {
  const b = new ModelBuilder("electromagnet-circuit");

  // Central Iron Core
  const ironCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 1.85, 20),
    makeStandardMat({ color: 0x64748b, metalness: 0.72, roughness: 0.28 }),
  );
  ironCore.rotation.z = Math.PI / 2;
  ironCore.position.set(0, 0.36, 0);
  b.addPart(ironCore, new THREE.Vector3(0, 0.75, 0), {
    hotspotId: "em-solenoid",
    clippable: true,
  });

  // Helical Copper Solenoid (10 turns via CatmullRomCurve3)
  const helixPoints: THREE.Vector3[] = [];
  const turns = 10;
  const samples = 90;
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const angle = t * turns * Math.PI * 2;
    const x = -0.72 + t * 1.44;
    const y = 0.36 + Math.cos(angle) * 0.31;
    const z = Math.sin(angle) * 0.31;
    helixPoints.push(new THREE.Vector3(x, y, z));
  }
  const helixCurve = new THREE.CatmullRomCurve3(helixPoints);
  const copperCoil = new THREE.Mesh(
    new THREE.TubeGeometry(helixCurve, 110, 0.036, 8, false),
    makeStandardMat({ color: 0xd97706, metalness: 0.65, roughness: 0.28 }),
  );
  b.addPart(copperCoil, new THREE.Vector3(0, 0.28, 0.55), {
    hotspotId: "em-solenoid",
    clippable: false,
  });

  // Battery Power Cell + Positive/Negative Terminals + Circuit Leads
  const batteryGroup = new THREE.Group();
  batteryGroup.position.set(0, -0.72, 0);
  const cellBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.26, 1.0, 20),
    makeStandardMat({ color: 0x059669, roughness: 0.35 }),
  );
  cellBody.rotation.z = Math.PI / 2;
  const goldBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.268, 0.268, 0.22, 20),
    makeStandardMat({ color: 0xf59e0b, metalness: 0.45, roughness: 0.25 }),
  );
  goldBand.rotation.z = Math.PI / 2;
  goldBand.position.x = 0.34;
  const posCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 0.12, 14),
    makeStandardMat({ color: 0xfbbf24, metalness: 0.65, roughness: 0.2 }),
  );
  posCap.rotation.z = Math.PI / 2;
  posCap.position.x = 0.55;

  // Connecting wires from solenoid to battery
  const wireMat = makeStandardMat({ color: 0xef4444, roughness: 0.5 });
  const wireNegMat = makeStandardMat({ color: 0x1e293b, roughness: 0.5 });
  const rightWire = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.58, 0, 0),
        new THREE.Vector3(1.12, 0, 0),
        new THREE.Vector3(1.12, 1.08, 0),
        new THREE.Vector3(0.72, 1.08, 0.26),
      ]),
      24,
      0.03,
      8,
      false,
    ),
    wireMat,
  );
  const leftWire = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.5, 0, 0),
        new THREE.Vector3(-1.12, 0, 0),
        new THREE.Vector3(-1.12, 1.08, 0),
        new THREE.Vector3(-0.72, 1.08, 0.26),
      ]),
      24,
      0.03,
      8,
      false,
    ),
    wireNegMat,
  );
  batteryGroup.add(cellBody, goldBand, posCap, rightWire, leftWire);
  b.addPart(batteryGroup, new THREE.Vector3(0, -0.68, 0), {
    hotspotId: "em-battery",
    clippable: false,
  });

  // Circuit Switch & Glowing Indicator Lamp
  const switchGroup = new THREE.Group();
  switchGroup.position.set(1.12, -0.35, 0.14);
  const lampBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 0.16, 14),
    makeStandardMat({ color: 0x475569, metalness: 0.55, roughness: 0.35 }),
  );
  const lampGlass = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 14, 12),
    makeStandardMat({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 0.7,
      roughness: 0.2,
    }),
  );
  lampGlass.position.y = 0.18;
  switchGroup.add(lampBase, lampGlass);
  b.addPart(switchGroup, new THREE.Vector3(0.62, -0.45, 0.35), {
    hotspotId: "em-switch",
    clippable: false,
  });

  // Concentric Magnetic Field Loops arching between North & South poles
  const fieldGroup = new THREE.Group();
  fieldGroup.position.set(0, 0.36, 0);
  const fieldMat = makeStandardMat({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.45,
    transparent: true,
    opacity: 0.55,
  });
  const fieldLoops: THREE.Mesh[] = [];
  [0, Math.PI / 3, (2 * Math.PI) / 3].forEach((rotX) => {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(1.08, 0.018, 8, 40), fieldMat);
    loop.scale.set(1.25, 0.72, 1);
    loop.rotation.x = rotX;
    fieldGroup.add(loop);
    fieldLoops.push(loop);
  });
  b.addPart(fieldGroup, new THREE.Vector3(0, 0.35, -0.65), {
    hotspotId: "em-field-lines",
    clippable: false,
  });

  b.onAnimate((elapsedSec) => {
    const pulse = 1 + Math.sin(elapsedSec * 2.4) * 0.04;
    fieldLoops.forEach((loop) => {
      loop.scale.set(1.25 * pulse, 0.72 * pulse, pulse);
    });
  });

  return b.finalize("electromagnet-circuit");
}

// ---------------------------------------------------------------------------
// 8. Respiratory Lungs (الجهاز التنفسي وتبادل الغازات)
// ---------------------------------------------------------------------------
function buildRespiratoryLungsModel(): ProceduralSersModel {
  const b = new ModelBuilder("respiratory-lungs");

  const tracheaMat = makeStandardMat({ color: 0xe2e8f0, roughness: 0.4 });
  const ringMat = makeStandardMat({ color: 0x94a3b8, roughness: 0.45 });
  const lungMat = makeStandardMat({
    color: 0xfb7185,
    transparent: true,
    opacity: 0.76,
    roughness: 0.38,
  });
  const alveoliMat = makeStandardMat({ color: 0xfda4af, roughness: 0.35 });
  const diaphragmMat = makeStandardMat({ color: 0xbe123c, roughness: 0.5 });

  // Trachea + 8 Cartilage Rings
  const tracheaGroup = new THREE.Group();
  const tracheaTube = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.16, 1.15, 16), tracheaMat);
  tracheaTube.position.set(0, 0.88, 0);
  tracheaGroup.add(tracheaTube);

  for (let i = 0; i < 8; i += 1) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.022, 6, 16), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.42 + i * 0.125, 0);
    tracheaGroup.add(ring);
  }
  b.addPart(tracheaGroup, new THREE.Vector3(0, 0.78, 0), {
    hotspotId: "resp-trachea",
    clippable: false,
  });

  // Bronchi + Alveoli Interior Tree (stays intact during cross-section!)
  const bronchiGroup = new THREE.Group();
  const leftBronchus = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.78, 12), tracheaMat);
  leftBronchus.position.set(0.32, 0.18, 0);
  leftBronchus.rotation.z = -0.82;

  const rightBronchus = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.085, 0.78, 12), tracheaMat);
  rightBronchus.position.set(-0.32, 0.18, 0);
  rightBronchus.rotation.z = 0.82;
  bronchiGroup.add(leftBronchus, rightBronchus);

  // Alveoli grape clusters inside both lobes
  const alveoliCoords: Array<[number, number, number]> = [
    [-0.65, -0.05, 0.04],
    [-0.56, -0.35, 0.08],
    [-0.78, -0.28, -0.06],
    [0.65, -0.05, 0.04],
    [0.56, -0.35, 0.08],
    [0.78, -0.28, -0.06],
  ];
  const alveolusGeo = new THREE.SphereGeometry(0.11, 10, 8);
  alveoliCoords.forEach(([x, y, z]) => {
    const sac = new THREE.Mesh(alveolusGeo, alveoliMat);
    sac.position.set(x, y, z);
    bronchiGroup.add(sac);
  });
  b.addPart(bronchiGroup, new THREE.Vector3(0, 0.25, 0.68), {
    hotspotId: "resp-bronchi",
    clippable: false,
  });

  // Right & Left Lung Lobes (semi-transparent clippable shells)
  const lungsGroup = new THREE.Group();
  const rightLung = new THREE.Mesh(new THREE.SphereGeometry(0.56, 20, 16), lungMat);
  rightLung.scale.set(0.84, 1.48, 0.78);
  rightLung.position.set(-0.68, -0.14, 0);
  rightLung.rotation.z = -0.12;

  const leftLung = new THREE.Mesh(new THREE.SphereGeometry(0.52, 20, 16), lungMat);
  leftLung.scale.set(0.8, 1.42, 0.76);
  leftLung.position.set(0.66, -0.14, 0);
  leftLung.rotation.z = 0.12;
  lungsGroup.add(rightLung, leftLung);
  b.addPart(lungsGroup, new THREE.Vector3(0.45, -0.1, -0.45), {
    hotspotId: "resp-alveoli",
    clippable: true,
  });

  // Muscular Diaphragm Dome
  const diaphragm = new THREE.Mesh(
    new THREE.SphereGeometry(1.18, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.34),
    diaphragmMat,
  );
  diaphragm.scale.set(1.08, 0.42, 0.72);
  diaphragm.position.set(0, -1.25, 0);
  b.addPart(diaphragm, new THREE.Vector3(0, -0.78, 0), {
    hotspotId: "resp-diaphragm",
    clippable: true,
  });

  // Gentle breathing cycle (inhalation expands lungs & lowers diaphragm)
  b.onAnimate((elapsedSec) => {
    const breath = Math.sin(elapsedSec * 1.45);
    const scaleXZ = 1 + breath * 0.048;
    const scaleY = 1 + breath * 0.03;
    lungsGroup.scale.set(scaleXZ, scaleY, scaleXZ);
    diaphragm.position.y = -1.25 - breath * 0.06;
  });

  return b.finalize("respiratory-lungs");
}

export function buildProceduralSersModel(modelId: string): ProceduralSersModel {
  switch (modelId) {
    case "cell-biology":
      return buildCellBiologyModel();
    case "human-heart":
      return buildHumanHeartModel();
    case "solar-system":
      return buildSolarSystemModel();
    case "carbon-molecule":
      return buildCarbonMoleculeModel();
    case "volcano-layers":
      return buildVolcanoLayersModel();
    case "geometric-solids":
      return buildGeometricSolidsModel();
    case "electromagnet-circuit":
      return buildElectromagnetCircuitModel();
    case "respiratory-lungs":
      return buildRespiratoryLungsModel();
    default:
      return buildGeometricSolidsModel();
  }
}
