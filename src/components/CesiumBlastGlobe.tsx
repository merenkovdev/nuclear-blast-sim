import React, { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import * as THREE from 'three';
import {
  Building2,
  Compass,
  Crosshair,
  Eye,
  Globe2,
  Layers,
  Mountain,
  Orbit,
  RotateCcw,
} from 'lucide-react';
import {
  BasemapStyle,
  BlastEffects,
  LayerVisibility,
  LngLat,
  MapInteractionMode,
  SimulationParams,
  TimeSnapshot,
} from '../types/simulation';
import {
  createFalloutPlumeRing,
  destinationPoint,
  formatDistanceKm,
} from '../physics/nuclearModel';
import { useLanguage } from '../i18n/LanguageContext';

interface CesiumBlastGlobeProps {
  params: SimulationParams;
  effects: BlastEffects;
  snapshot: TimeSnapshot;
  layers: LayerVisibility;
  compareEffects: BlastEffects | null;
  compareLabel: string | null;
  observerPoint: LngLat | null;
  observerDistanceKm: number | null;
  interactionMode: MapInteractionMode;
  basemap: BasemapStyle;
  cameraPresetTrigger: number;
  onChangeInteractionMode: (mode: MapInteractionMode) => void;
  onChangeBasemap: (style: BasemapStyle) => void;
  onEpicenterChange: (coords: LngLat) => void;
  onObserverChange: (coords: LngLat) => void;
}

const CARTO_API_KEY = import.meta.env.VITE_CARTO_API_KEY?.trim() ?? '';
const CARTO_KEY_QS = CARTO_API_KEY ? `?key=${encodeURIComponent(CARTO_API_KEY)}` : '';
const CESIUM_ION_TOKEN = import.meta.env.VITE_CESIUM_ION_TOKEN?.trim() ?? '';

function buildBuildingStyle(basemap: BasemapStyle): Cesium.Cesium3DTileStyle {
  if (basemap === 'dark') {
    return new Cesium.Cesium3DTileStyle({
      color: {
        conditions: [
          ['${feature["cesium#estimatedHeight"]} >= 70', 'color("#64748b", 0.96)'],
          ['${feature["cesium#estimatedHeight"]} >= 30', 'color("#475569", 0.96)'],
          ['${feature["cesium#estimatedHeight"]} >= 12', 'color("#334155", 0.95)'],
          ['true', 'color("#263244", 0.94)'],
        ],
      },
    });
  }
  return new Cesium.Cesium3DTileStyle({
    color: {
      conditions: [
        ['${feature["cesium#estimatedHeight"]} >= 70', 'color("#f1f5f9", 0.94)'],
        ['${feature["cesium#estimatedHeight"]} >= 30', 'color("#e2e8f0", 0.92)'],
        ['${feature["cesium#estimatedHeight"]} >= 12', 'color("#cbd5e1", 0.90)'],
        ['true', 'color("#b8c4d4", 0.88)'],
      ],
    },
  });
}

function buildGeodesicRingPositions(
  center: LngLat,
  radiusKm: number,
  segments = 96
): Cesium.Cartesian3[] {
  const pts: Cesium.Cartesian3[] = [];
  for (let i = 0; i <= segments; i++) {
    const az = (i / segments) * 360;
    const [lng, lat] = destinationPoint(center, radiusKm, az);
    pts.push(Cesium.Cartesian3.fromDegrees(lng, lat));
  }
  return pts;
}

function computeLocalSunLight(center: LngLat): Cesium.DirectionalLight {
  const origin = Cesium.Cartesian3.fromDegrees(center.lng, center.lat, 0);
  const enu = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
  // Light emitted FROM upper SE afternoon sky toward ground
  const dirEcef = Cesium.Matrix4.multiplyByPointAsVector(
    enu,
    new Cesium.Cartesian3(-0.52, 0.42, -0.74),
    new Cesium.Cartesian3()
  );
  Cesium.Cartesian3.normalize(dirEcef, dirEcef);
  return new Cesium.DirectionalLight({
    direction: dirEcef,
    color: Cesium.Color.fromCssColorString('#fff6ea'),
    intensity: 1.75,
  });
}

function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function gyroid3(x: number, y: number, z: number): number {
  return (
    Math.sin(x) * Math.cos(y) +
    Math.sin(y) * Math.cos(z) +
    Math.sin(z) * Math.cos(x)
  );
}

function fbm3(x: number, y: number, z: number): number {
  let v = 0;
  let a = 0.5;
  let px = x;
  let py = y;
  let pz = z;
  for (let i = 0; i < 3; i++) {
    v += a * gyroid3(px, py, pz);
    px = px * 2.04 + 1.73;
    py = py * 2.04 - 1.29;
    pz = pz * 2.04 + 0.91;
    a *= 0.48;
  }
  return v;
}

interface LobeSpec {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

function makeGeometryAttributes(
  positions: Float64Array,
  normals: Float32Array,
  sts: Float32Array
): Cesium.GeometryAttributes {
  const attrs = new Cesium.GeometryAttributes();
  attrs.position = new Cesium.GeometryAttribute({
    componentDatatype: Cesium.ComponentDatatype.DOUBLE,
    componentsPerAttribute: 3,
    values: positions,
  });
  attrs.normal = new Cesium.GeometryAttribute({
    componentDatatype: Cesium.ComponentDatatype.FLOAT,
    componentsPerAttribute: 3,
    values: normals,
  });
  attrs.st = new Cesium.GeometryAttribute({
    componentDatatype: Cesium.ComponentDatatype.FLOAT,
    componentsPerAttribute: 2,
    values: sts,
  });
  return attrs;
}

/**
 * Unit flat disk in ENU XY plane (radius = 1, z = 0) with st.x = radial distance [0..1].
 * Renders soft radial ground shadow, fireball ground illumination, and scorched crater at 60 FPS.
 */
function buildUnitDiskGeometry(segments = 48): Cesium.Geometry {
  const totalVerts = segments * 3;
  const positions = new Float64Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const sts = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalVerts);

  let vi = 0;
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const pts: Array<[number, number, number]> = [
      [0, 0, 0],
      [Math.cos(a0), Math.sin(a0), 1],
      [Math.cos(a1), Math.sin(a1), 1],
    ];
    for (const [x, y, r] of pts) {
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = 0;
      normals[vi * 3] = 0;
      normals[vi * 3 + 1] = 0;
      normals[vi * 3 + 2] = 1;
      sts[vi * 2] = r;
      sts[vi * 2 + 1] = i / segments;
      indices[vi] = vi;
      vi++;
    }
  }

  return new Cesium.Geometry({
    attributes: makeGeometryAttributes(positions, normals, sts),
    indices,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: new Cesium.BoundingSphere(Cesium.Cartesian3.ZERO, 1.1),
  });
}

function createShadowDiskMaterial(): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: `CloudShadowMat_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: { uOpacity: 0.4 },
      source: /* glsl */ `
        uniform float uOpacity;
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          float r = materialInput.st.x;
          float falloff = exp(-r * r * 2.5) * (1.0 - smoothstep(0.68, 1.0, r));
          m.diffuse = vec3(0.0);
          m.emission = vec3(0.01, 0.015, 0.03);
          m.alpha = clamp(falloff * uOpacity, 0.0, 0.72);
          return m;
        }
      `,
    },
  });
}

function createGlowDiskMaterial(): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: `FireballGlowDiskMat_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: { uOpacity: 0.5 },
      source: /* glsl */ `
        uniform float uOpacity;
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          float r = materialInput.st.x;
          float falloff = exp(-r * r * 3.1) * (1.0 - smoothstep(0.62, 1.0, r));
          vec3 col = mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.96, 0.78), exp(-r * r * 6.5));
          m.diffuse = vec3(0.0);
          m.emission = col * 1.15;
          m.alpha = clamp(falloff * uOpacity, 0.0, 0.78);
          return m;
        }
      `,
    },
  });
}

function createCraterDiskMaterial(): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: `CraterDiskMat_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: { uOpacity: 0.85, uGlow: 0.0 },
      source: /* glsl */ `
        uniform float uOpacity;
        uniform float uGlow;
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          float r = materialInput.st.x;
          float core = 1.0 - smoothstep(0.45, 0.96, r);
          float rim = exp(-pow((r - 0.68) * 7.5, 2.0));
          vec3 darkScorch = vec3(0.06, 0.04, 0.035);
          vec3 hotRim = vec3(1.0, 0.45, 0.08) * uGlow * (0.45 + 0.95 * rim);
          m.diffuse = vec3(0.0);
          m.emission = darkScorch + hotRim;
          m.alpha = clamp((core * 0.92 + rim * 0.35) * uOpacity, 0.0, 0.94);
          return m;
        }
      `,
    },
  });
}

/**
 * Builds ONE merged, FBM-displaced, 1:1 normalized Cesium.Geometry in ENU (+Z = UP)
 * from multiple billowing cauliflower lobes so an entire multi-lobe cloud renders in 1 draw call
 * and updates via a single fast Primitive.modelMatrix every frame!
 */
function buildMergedCloudGeometry(
  lobes: LobeSpec[],
  displaceAmp: number,
  noiseFreq: number,
  normalizeUnitCap: boolean,
  detail = 2
): Cesium.Geometry {
  const unitGeo = new THREE.IcosahedronGeometry(1, detail);
  const nonIndexed = unitGeo.index ? unitGeo.toNonIndexed() : unitGeo;
  const srcPos = nonIndexed.getAttribute('position');
  const srcNorm = nonIndexed.getAttribute('normal');
  const vertsPerLobe = srcPos.count;
  const totalVerts = vertsPerLobe * lobes.length;

  const positions = new Float64Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const sts = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalVerts);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  let vIdx = 0;
  for (const lobe of lobes) {
    for (let i = 0; i < vertsPerLobe; i++) {
      const lx = srcPos.getX(i);
      const ly = srcPos.getY(i);
      const lz = srcPos.getZ(i);
      const nx = srcNorm.getX(i);
      const ny = srcNorm.getY(i);
      const nz = srcNorm.getZ(i);

      let wx = lobe.x + lx * lobe.rx;
      let wy = lobe.y + ly * lobe.ry;
      let wz = lobe.z + lz * lobe.rz;

      const nVal = fbm3(wx * noiseFreq, wy * noiseFreq, wz * noiseFreq);
      const d = nVal * displaceAmp;
      wx += nx * lobe.rx * d;
      wy += ny * lobe.ry * d;
      wz += nz * lobe.rz * d;

      // Perturb normal slightly for rich cauliflower folds
      const pnx = nx / Math.max(0.05, lobe.rx);
      const pny = ny / Math.max(0.05, lobe.ry);
      const pnz = nz / Math.max(0.05, lobe.rz);
      const nLen = Math.hypot(pnx, pny, pnz) || 1;

      positions[vIdx * 3] = wx;
      positions[vIdx * 3 + 1] = wy;
      positions[vIdx * 3 + 2] = wz;

      normals[vIdx * 3] = pnx / nLen;
      normals[vIdx * 3 + 1] = pny / nLen;
      normals[vIdx * 3 + 2] = pnz / nLen;

      sts[vIdx * 2] = Math.min(1, Math.max(0, nVal * 0.5 + 0.5));
      sts[vIdx * 2 + 1] = wz;
      indices[vIdx] = vIdx;

      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;

      vIdx++;
    }
  }

  unitGeo.dispose();
  if (nonIndexed !== unitGeo) nonIndexed.dispose();

  // Normalize strictly to radius 1.0 in XY and [0..1] in Z for 1:1 physical accuracy
  if (normalizeUnitCap) {
    const meanRadius = ((maxX - minX) + (maxY - minY)) * 0.25 || 1;
    const zSpan = Math.max(0.05, maxZ - minZ);
    for (let i = 0; i < totalVerts; i++) {
      positions[i * 3] /= meanRadius;
      positions[i * 3 + 1] /= meanRadius;
      const nz = (positions[i * 3 + 2] - minZ) / zSpan;
      positions[i * 3 + 2] = nz;
      sts[i * 2 + 1] = nz;
    }
  } else {
    const zSpan = Math.max(0.05, maxZ - minZ);
    for (let i = 0; i < totalVerts; i++) {
      sts[i * 2 + 1] = Math.min(1, Math.max(0, (positions[i * 3 + 2] - minZ) / zSpan));
    }
  }

  return new Cesium.Geometry({
    attributes: makeGeometryAttributes(positions, normals, sts),
    indices,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: new Cesium.BoundingSphere(new Cesium.Cartesian3(0, 0, 0.5), 1.8),
  });
}

function buildStemGeometry(): Cesium.Geometry {
  const stemPoints: THREE.Vector2[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const bottomFlare = Math.exp(-t * 8.5) * 1.1;
    const midCollar = Math.sin(t * Math.PI * 5) * 0.055;
    const upperSwell = Math.sin(Math.pow(t, 2.2) * Math.PI) * 0.15;
    const topRound = t > 0.88 ? Math.cos(((t - 0.88) / 0.12) * Math.PI * 0.5) : 1.0;
    const r = Math.max(0.02, (0.72 + bottomFlare + upperSwell + midCollar) * topRound);
    stemPoints.push(new THREE.Vector2(r, t));
  }
  const lathe = new THREE.LatheGeometry(stemPoints, 32);
  // Rotate Three.js Y-up lathe to Cesium ENU Z-up
  lathe.rotateX(Math.PI / 2);
  const nonIdx = lathe.index ? lathe.toNonIndexed() : lathe;
  const pAttr = nonIdx.getAttribute('position');
  const nAttr = nonIdx.getAttribute('normal');
  const count = pAttr.count;

  const positions = new Float64Array(count * 3);
  const normals = new Float32Array(count * 3);
  const sts = new Float32Array(count * 2);
  const indices = new Uint32Array(count);

  for (let i = 0; i < count; i++) {
    const x = pAttr.getX(i);
    const y = pAttr.getY(i);
    const z = pAttr.getZ(i);
    const nx = nAttr.getX(i);
    const ny = nAttr.getY(i);
    const nz = nAttr.getZ(i);

    const nVal = fbm3(x * 2.5, y * 2.5, z * 4.5);
    positions[i * 3] = x + nx * nVal * 0.09;
    positions[i * 3 + 1] = y + ny * nVal * 0.09;
    positions[i * 3 + 2] = z;

    normals[i * 3] = nx;
    normals[i * 3 + 1] = ny;
    normals[i * 3 + 2] = nz;

    sts[i * 2] = Math.min(1, Math.max(0, nVal * 0.5 + 0.5));
    sts[i * 2 + 1] = Math.min(1, Math.max(0, z));
    indices[i] = i;
  }

  lathe.dispose();
  if (nonIdx !== lathe) nonIdx.dispose();

  return new Cesium.Geometry({
    attributes: makeGeometryAttributes(positions, normals, sts),
    indices,
    primitiveType: Cesium.PrimitiveType.TRIANGLES,
    boundingSphere: new Cesium.BoundingSphere(new Cesium.Cartesian3(0, 0, 0.5), 2.0),
  });
}

function createCloudMaterial(opacity = 0.94, underglow = 0.5): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: `NuclearCloudMat_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: {
        uOpacity: opacity,
        uUnderglow: underglow,
      },
      source: /* glsl */ `
        uniform float uOpacity;
        uniform float uUnderglow;
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          float billow = materialInput.st.x;
          float h = materialInput.st.y;
          vec3 N = normalize(materialInput.normalEC);
          vec3 V = normalize(materialInput.positionToEyeEC);

          // Consistent high-altitude sunlit sculpting (immune to Arctic polar night)
          vec3 keyLight = normalize(vec3(0.42, 0.66, 0.62));
          float ndl = dot(N, keyLight) * 0.5 + 0.5;
          float sunWrap = smoothstep(0.14, 0.92, ndl * 0.68 + billow * 0.24 + h * 0.24);
          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.3) * (0.3 + 0.7 * h);

          // Unified sunlit cloud palette (#525b6b -> #ece5db)
          vec3 shadowCol = mix(vec3(0.24, 0.29, 0.37), vec3(0.36, 0.41, 0.49), h);
          vec3 litCol = mix(vec3(0.84, 0.80, 0.75), vec3(0.97, 0.94, 0.90), h * 0.62);
          vec3 smoke = mix(shadowCol, litCol, sunWrap) + vec3(0.98, 0.95, 0.89) * rim * 0.18;

          float underside = clamp(1.0 - h * 1.15, 0.0, 1.0);
          float crevice = 1.0 - smoothstep(0.22, 0.82, billow);
          float glow = uUnderglow * (0.24 + 0.92 * underside * (0.42 + 0.58 * crevice));
          vec3 hotCol = mix(vec3(1.0, 0.46, 0.09), vec3(1.0, 0.86, 0.44), clamp(glow, 0.0, 1.0));

          m.diffuse = vec3(0.0);
          m.emission = smoke + hotCol * glow * 1.1;
          m.specular = 0.0;
          m.alpha = clamp(uOpacity, 0.0, 1.0);
          return m;
        }
      `,
    },
  });
}

function createFireballMaterial(): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: `FireballMat_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: { uGlow: 1.0 },
      source: /* glsl */ `
        uniform float uGlow;
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          float n = materialInput.st.x;
          vec3 N = normalize(materialInput.normalEC);
          vec3 V = normalize(materialInput.positionToEyeEC);
          float fres = pow(1.0 - max(dot(N, V), 0.0), 1.6);

          float heat = clamp(uGlow * 1.15 + (n - 0.5) * 0.45 - fres * 0.5, 0.0, 1.0);
          vec3 col = mix(vec3(0.85, 0.18, 0.04), vec3(1.0, 0.62, 0.12), smoothstep(0.05, 0.55, heat));
          col = mix(col, vec3(1.0, 0.99, 0.92), smoothstep(0.5, 0.95, heat));

          m.diffuse = vec3(0.0);
          m.emission = col * 1.25;
          m.alpha = clamp(uGlow * 1.18 * (1.0 - fres * 0.25), 0.0, 0.96);
          return m;
        }
      `,
    },
  });
}

function createShockMaterial(): Cesium.Material {
  return new Cesium.Material({
    fabric: {
      type: `ShockMat_${Math.random().toString(36).slice(2, 8)}`,
      uniforms: { uOpacity: 0.6 },
      source: /* glsl */ `
        uniform float uOpacity;
        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          vec3 N = normalize(materialInput.normalEC);
          vec3 V = normalize(materialInput.positionToEyeEC);
          float rim = pow(1.0 - abs(dot(N, V)), 2.2);
          float alpha = (rim * 0.78 + 0.06) * uOpacity;
          m.diffuse = vec3(0.0);
          m.emission = mix(vec3(0.72, 0.92, 1.0), vec3(1.0, 0.96, 0.85), rim);
          m.alpha = clamp(alpha, 0.0, 0.82);
          return m;
        }
      `,
    },
  });
}

function buildLocalEnuMatrix(
  enu: Cesium.Matrix4,
  tx: number,
  ty: number,
  tz: number,
  sx: number,
  sy: number,
  sz: number,
  out: Cesium.Matrix4
): Cesium.Matrix4 {
  const local = Cesium.Matrix4.fromTranslationQuaternionRotationScale(
    new Cesium.Cartesian3(tx, ty, tz),
    Cesium.Quaternion.IDENTITY,
    new Cesium.Cartesian3(sx, sy, sz)
  );
  return Cesium.Matrix4.multiply(enu, local, out);
}

export const CesiumBlastGlobe: React.FC<CesiumBlastGlobeProps> = ({
  params,
  effects,
  snapshot,
  layers,
  compareEffects,
  compareLabel,
  observerPoint,
  observerDistanceKm,
  interactionMode,
  basemap,
  cameraPresetTrigger,
  onChangeInteractionMode,
  onChangeBasemap,
  onEpicenterChange,
  onObserverChange,
}) => {
  const { lang, t } = useLanguage();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const imageryRefs = useRef<{
    satellite?: Cesium.ImageryLayer;
    satLabels?: Cesium.ImageryLayer;
    dark?: Cesium.ImageryLayer;
    topo?: Cesium.ImageryLayer;
  }>({});

  const modeRef = useRef(interactionMode);
  modeRef.current = interactionMode;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const onEpicenterRef = useRef(onEpicenterChange);
  onEpicenterRef.current = onEpicenterChange;
  const onObserverRef = useRef(onObserverChange);
  onObserverRef.current = onObserverChange;

  const ellipsoidTerrainRef = useRef<Cesium.EllipsoidTerrainProvider | null>(null);
  const worldTerrainRef = useRef<Cesium.TerrainProvider | null>(null);
  const osmBuildingsRef = useRef<Cesium.Cesium3DTileset | null>(null);

  const [groundElevM, setGroundElevM] = useState<number>(0);
  const [ionStatus, setIonStatus] = useState<{
    terrainReady: boolean;
    buildingsReady: boolean;
    error: string | null;
  }>({
    terrainReady: false,
    buildingsReady: false,
    error: null,
  });

  // Refs to fast-updating 3D Cesium Primitives (1 draw call each, 0.005 ms matrix updates, zero flicker!)
  const primsRef = useRef<{
    cap?: Cesium.Primitive;
    capMat?: Cesium.Material;
    stem?: Cesium.Primitive;
    stemMat?: Cesium.Material;
    surge?: Cesium.Primitive;
    surgeMat?: Cesium.Material;
    fireball?: Cesium.Primitive;
    fireballMat?: Cesium.Material;
    shockSphere?: Cesium.Primitive;
    shockMat?: Cesium.Material;
    compare?: Cesium.Primitive;
    beaconSphere?: Cesium.Primitive;
    shadowDisk?: Cesium.Primitive;
    shadowMat?: Cesium.Material;
    glowDisk?: Cesium.Primitive;
    glowMat?: Cesium.Material;
    craterDisk?: Cesium.Primitive;
    craterMat?: Cesium.Material;
    hobLine?: Cesium.Polyline;
    shockRingLine?: Cesium.Polyline;
  }>({});

  // DataSource for static blast zones, fallout & callouts (rebuilt only on parameter changes)
  const zonesDsRef = useRef<Cesium.CustomDataSource | null>(null);

  // Initialize Cesium Viewer once
  useEffect(() => {
    const container = containerRef.current;
    if (!container || viewerRef.current) return;

    let cancelled = false;
    Cesium.Ion.defaultAccessToken = CESIUM_ION_TOKEN;
    const hiddenCredit = document.createElement('div');
    hiddenCredit.style.display = 'none';

    const ellipsoidTerrain = new Cesium.EllipsoidTerrainProvider();
    ellipsoidTerrainRef.current = ellipsoidTerrain;

    const viewer = new Cesium.Viewer(container, {
      baseLayer: false,
      terrainProvider: ellipsoidTerrain,
      scene3DOnly: true,
      creditContainer: hiddenCredit,
      animation: false,
      timeline: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      baseLayerPicker: false,
      fullscreenButton: false,
      selectionIndicator: false,
      infoBox: false,
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
      msaaSamples: 4,
    });

    const scene = viewer.scene;
    scene.globe.enableLighting = false; // Keep polar latitudes & orbit view vivid (no pitch-black polar night)
    scene.globe.depthTestAgainstTerrain = false; // Enabled once Cesium World Terrain mounts
    scene.globe.showGroundAtmosphere = true;
    scene.globe.baseColor = Cesium.Color.fromCssColorString('#070b14');
    scene.backgroundColor = Cesium.Color.fromCssColorString('#03050b');
    scene.light = computeLocalSunLight(params.epicenter);
    // Keep outer space deep documentary black (prevent solar lens-flare / sunBloom wash when zooming out)
    if (scene.sun) {
      scene.sun.show = false;
    }
    scene.sunBloom = false;
    if (scene.moon) {
      scene.moon.show = false;
    }
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.show = true;
      scene.skyAtmosphere.brightnessShift = -0.05;
    }
    scene.fog.enabled = true;
    scene.fog.density = 0.00004;

    // Load Cesium Ion World Terrain (3D relief) & Cesium OSM Buildings (global 3D Tiles)
    if (CESIUM_ION_TOKEN) {
      Cesium.createWorldTerrainAsync({
        requestVertexNormals: true,
        requestWaterMask: true,
      })
        .then((terrain) => {
          if (cancelled || viewer.isDestroyed()) return;
          worldTerrainRef.current = terrain;
          if (layersRef.current.terrain3d) {
            viewer.terrainProvider = terrain;
            scene.globe.depthTestAgainstTerrain = true;
          }
          setIonStatus((prev) => ({ ...prev, terrainReady: true }));
          scene.requestRender();
        })
        .catch((err) => {
          if (cancelled) return;
          console.warn('Cesium World Terrain unavailable:', err);
          setIonStatus((prev) => ({ ...prev, error: 'ion-terrain-error' }));
        });

      Cesium.createOsmBuildingsAsync({
        showOutline: false,
        style: buildBuildingStyle(basemapRef.current),
      })
        .then((tileset) => {
          if (cancelled || viewer.isDestroyed()) return;
          tileset.maximumScreenSpaceError = 12;
          tileset.show = layersRef.current.buildings3d;
          scene.primitives.add(tileset);
          osmBuildingsRef.current = tileset;
          setIonStatus((prev) => ({ ...prev, buildingsReady: true }));
          scene.requestRender();
        })
        .catch((err) => {
          if (cancelled) return;
          console.warn('Cesium OSM Buildings unavailable:', err);
        });
    }

    // Add 3 token-free basemap imagery layers
    const satLayer = viewer.imageryLayers.addImageryProvider(
      new Cesium.UrlTemplateImageryProvider({
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        maximumLevel: 18,
      })
    );
    const satLabelsLayer = viewer.imageryLayers.addImageryProvider(
      new Cesium.UrlTemplateImageryProvider({
        url: `https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}@2x.png${CARTO_KEY_QS}`,
        subdomains: ['a', 'b', 'c', 'd'],
        maximumLevel: 18,
      })
    );
    const darkLayer = viewer.imageryLayers.addImageryProvider(
      new Cesium.UrlTemplateImageryProvider({
        url: `https://{s}.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png${CARTO_KEY_QS}`,
        subdomains: ['a', 'b', 'c', 'd'],
        maximumLevel: 18,
      })
    );
    const topoLayer = viewer.imageryLayers.addImageryProvider(
      new Cesium.UrlTemplateImageryProvider({
        url: `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png${CARTO_KEY_QS}`,
        subdomains: ['a', 'b', 'c', 'd'],
        maximumLevel: 18,
      })
    );

    satLayer.show = basemap === 'satellite';
    satLabelsLayer.show = basemap === 'satellite';
    darkLayer.show = basemap === 'dark';
    topoLayer.show = basemap === 'topo';

    imageryRefs.current = {
      satellite: satLayer,
      satLabels: satLabelsLayer,
      dark: darkLayer,
      topo: topoLayer,
    };

    // Static Blast Zones DataSource
    const zonesDs = new Cesium.CustomDataSource('blast-zones');
    viewer.dataSources.add(zonesDs);
    zonesDsRef.current = zonesDs;

    // Synchronous PolylineCollection for zero-flicker 60 FPS HOB line & geodesic planetary shockwave ring
    const dynLines = scene.primitives.add(new Cesium.PolylineCollection());
    const hobLine = dynLines.add({
      show: false,
      width: 2,
      positions: [Cesium.Cartesian3.UNIT_X, Cesium.Cartesian3.UNIT_Y],
      material: Cesium.Material.fromType('Color', {
        color: Cesium.Color.fromCssColorString('#fbbf24').withAlpha(0.88),
      }),
    });
    const shockRingLine = dynLines.add({
      show: false,
      width: 3,
      positions: [Cesium.Cartesian3.UNIT_X, Cesium.Cartesian3.UNIT_Y],
      material: Cesium.Material.fromType('Color', {
        color: Cesium.Color.fromCssColorString('#e0f2fe').withAlpha(0.9),
      }),
    });

    // Build calibrated 1:1 3D Primitives (1 draw call per cloud part!)
    const capLobes: LobeSpec[] = [
      { x: 0, y: 0, z: 0.46, rx: 0.68, ry: 0.68, rz: 0.34 },
      { x: 0, y: 0, z: 0.72, rx: 0.46, ry: 0.46, rz: 0.28 },
    ];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + (seeded(i * 3) - 0.5) * 0.16;
      const r = 0.56 + (seeded(i * 7 + 1) - 0.5) * 0.12;
      const w = 0.34 + seeded(i * 13 + 3) * 0.12;
      capLobes.push({
        x: Math.cos(a) * r,
        y: Math.sin(a) * r,
        z: 0.27 + (seeded(i * 11 + 2) - 0.5) * 0.08,
        rx: w,
        ry: w,
        rz: 0.26 + seeded(i * 17 + 4) * 0.09,
      });
    }
    for (let i = 0; i < 10; i++) {
      const a = ((i + 0.5) / 10) * Math.PI * 2 + (seeded(i * 23) - 0.5) * 0.18;
      const r = 0.62 + (seeded(i * 29 + 5) - 0.5) * 0.14;
      const w = 0.38 + seeded(i * 37 + 7) * 0.12;
      capLobes.push({
        x: Math.cos(a) * r,
        y: Math.sin(a) * r,
        z: 0.52 + (seeded(i * 31 + 6) - 0.5) * 0.08,
        rx: w,
        ry: w,
        rz: 0.23 + seeded(i * 41 + 8) * 0.08,
      });
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      capLobes.push({
        x: Math.cos(a) * 0.28,
        y: Math.sin(a) * 0.28,
        z: 0.68 + seeded(i * 53) * 0.06,
        rx: 0.36,
        ry: 0.36,
        rz: 0.25,
      });
    }

    const capMat = createCloudMaterial(0.95, 0.5);
    const capPrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildMergedCloudGeometry(capLobes, 0.14, 2.8, true, 2),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: capMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const stemMat = createCloudMaterial(0.92, 0.35);
    const stemPrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildStemGeometry(),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: stemMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const surgeLobes: LobeSpec[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + seeded(i * 79) * 0.18;
      const dist = 0.82 + (seeded(i * 83) - 0.5) * 0.12;
      const w = 0.32 + seeded(i * 89) * 0.1;
      surgeLobes.push({
        x: Math.cos(a) * dist,
        y: Math.sin(a) * dist,
        z: 0.38,
        rx: w,
        ry: w,
        rz: 0.55,
      });
    }
    const surgeMat = createCloudMaterial(0.75, 0.2);
    const surgePrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildMergedCloudGeometry(surgeLobes, 0.15, 3.2, true, 2),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: surgeMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const fbMat = createFireballMaterial();
    const fbPrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildMergedCloudGeometry(
            [{ x: 0, y: 0, z: 0, rx: 1, ry: 1, rz: 1 }],
            0.05,
            3.6,
            false,
            3
          ),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: fbMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const shockMat = createShockMaterial();
    const shockPrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildMergedCloudGeometry(
            [{ x: 0, y: 0, z: 0, rx: 1, ry: 1, rz: 1 }],
            0.0,
            1.0,
            false,
            3
          ),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: shockMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const cmpPrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildMergedCloudGeometry(
            [
              { x: 0, y: 0, z: 0.72, rx: 1.0, ry: 1.0, rz: 0.28 },
              { x: 0, y: 0, z: 0.35, rx: 0.22, ry: 0.22, rz: 0.38 },
            ],
            0.04,
            2.2,
            true,
            2
          ),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: Cesium.Material.fromType('Color', {
            color: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.28),
          }),
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const beaconPrim = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildMergedCloudGeometry(
            [{ x: 0, y: 0, z: 0, rx: 1, ry: 1, rz: 1 }],
            0.0,
            1.0,
            false,
            2
          ),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: Cesium.Material.fromType('Color', {
            color: Cesium.Color.fromCssColorString('#fef08a').withAlpha(0.95),
          }),
          translucent: true,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const shadowMat = createShadowDiskMaterial();
    const shadowDisk = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildUnitDiskGeometry(48),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: shadowMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const glowMat = createGlowDiskMaterial();
    const glowDisk = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildUnitDiskGeometry(48),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: glowMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    const craterMat = createCraterDiskMaterial();
    const craterDisk = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: buildUnitDiskGeometry(48),
        }),
        appearance: new Cesium.MaterialAppearance({
          material: craterMat,
          translucent: true,
          closed: false,
        }),
        asynchronous: false,
        compressVertices: false,
        cull: false,
        show: false,
      })
    );

    primsRef.current = {
      cap: capPrim,
      capMat,
      stem: stemPrim,
      stemMat,
      surge: surgePrim,
      surgeMat,
      fireball: fbPrim,
      fireballMat: fbMat,
      shockSphere: shockPrim,
      shockMat,
      compare: cmpPrim,
      beaconSphere: beaconPrim,
      shadowDisk,
      shadowMat,
      glowDisk,
      glowMat,
      craterDisk,
      craterMat,
      hobLine,
      shockRingLine,
    };

    // Click handler for Inspector / Move Epicenter on 3D Terrain & Globe
    const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      let cartesian: Cesium.Cartesian3 | undefined;
      if (layersRef.current.terrain3d && worldTerrainRef.current) {
        const ray = viewer.camera.getPickRay(movement.position);
        if (ray) {
          cartesian = scene.globe.pick(ray, scene);
        }
      }
      if (!cartesian) {
        cartesian = viewer.camera.pickEllipsoid(movement.position, scene.globe.ellipsoid);
      }
      if (!cartesian) return;
      const carto = Cesium.Cartographic.fromCartesian(cartesian);
      const coords: LngLat = {
        lng: Cesium.Math.toDegrees(carto.longitude),
        lat: Cesium.Math.toDegrees(carto.latitude),
      };
      if (modeRef.current === 'move-epicenter') {
        onEpicenterRef.current(coords);
      } else {
        onObserverRef.current(coords);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // Initial dramatic 3D camera framing on the curved planet
    const initCenter = Cesium.Cartesian3.fromDegrees(params.epicenter.lng, params.epicenter.lat, 0);
    const initRange = Math.max(
      effects.lightBlastRadiusKm * 1000 * 3.1,
      effects.cloud.topKm * 1000 * 3.2,
      14000
    );
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(initCenter, 100), {
      offset: new Cesium.HeadingPitchRange(
        Cesium.Math.toRadians(-18),
        Cesium.Math.toRadians(-27),
        initRange
      ),
      duration: 0,
    });

    viewerRef.current = viewer;

    const resizeObs = new ResizeObserver(() => {
      if (!viewer.isDestroyed()) {
        viewer.resize();
        viewer.scene.requestRender();
      }
    });
    resizeObs.observe(container);

    return () => {
      cancelled = true;
      resizeObs.disconnect();
      handler.destroy();
      viewer.destroy();
      viewerRef.current = null;
      zonesDsRef.current = null;
      worldTerrainRef.current = null;
      ellipsoidTerrainRef.current = null;
      osmBuildingsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle Basemap Imagery Layers & Match 3D Buildings Palette
  useEffect(() => {
    const im = imageryRefs.current;
    if (im.satellite) im.satellite.show = basemap === 'satellite';
    if (im.satLabels) im.satLabels.show = basemap === 'satellite';
    if (im.dark) im.dark.show = basemap === 'dark';
    if (im.topo) im.topo.show = basemap === 'topo';
    if (osmBuildingsRef.current) {
      osmBuildingsRef.current.style = buildBuildingStyle(basemap);
    }
    viewerRef.current?.scene.requestRender();
  }, [basemap]);

  // Toggle Cesium World Terrain (3D Relief) & OSM Buildings (3D Tiles)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    const useWorld = layers.terrain3d && worldTerrainRef.current;
    if (useWorld) {
      if (viewer.terrainProvider !== worldTerrainRef.current) {
        viewer.terrainProvider = worldTerrainRef.current!;
      }
      viewer.scene.globe.depthTestAgainstTerrain = true;
    } else if (ellipsoidTerrainRef.current) {
      if (viewer.terrainProvider !== ellipsoidTerrainRef.current) {
        viewer.terrainProvider = ellipsoidTerrainRef.current;
      }
      viewer.scene.globe.depthTestAgainstTerrain = false;
    }

    if (osmBuildingsRef.current) {
      osmBuildingsRef.current.show = layers.buildings3d;
    }

    viewer.scene.requestRender();
  }, [layers.terrain3d, layers.buildings3d, ionStatus.terrainReady, ionStatus.buildingsReady]);

  // Update Local Afternoon Sun Light (for vivid 3D Buildings) & Sample Real Terrain Elevation at Epicenter
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    viewer.scene.light = computeLocalSunLight(params.epicenter);
    viewer.scene.requestRender();

    if (!layers.terrain3d || !worldTerrainRef.current) {
      setGroundElevM(0);
      return;
    }

    let active = true;
    const samplePos = [Cesium.Cartographic.fromDegrees(params.epicenter.lng, params.epicenter.lat)];
    Cesium.sampleTerrainMostDetailed(worldTerrainRef.current, samplePos)
      .then((updated) => {
        if (!active) return;
        const h = updated[0]?.height;
        setGroundElevM(Number.isFinite(h) ? Math.max(0, Math.round(h)) : 0);
      })
      .catch(() => {
        if (active) setGroundElevM(0);
      });

    return () => {
      active = false;
    };
  }, [params.epicenter, layers.terrain3d, ionStatus.terrainReady]);

  // Rebuild Static Terrain-Draped Blast Zones, Fallout, Compare Rings, Altitude Ruler & Observer Pin
  useEffect(() => {
    const viewer = viewerRef.current;
    const ds = zonesDsRef.current;
    if (!viewer || !ds) return;

    ds.entities.removeAll();
    const epiPos = Cesium.Cartesian3.fromDegrees(params.epicenter.lng, params.epicenter.lat, groundElevM);
    const epiGroundPos = Cesium.Cartesian3.fromDegrees(params.epicenter.lng, params.epicenter.lat, 0);

    // 1. Geodesic Blast Zones Draped Smoothly onto 3D World Terrain (or Ellipsoid)
    const orderedZones = [...effects.zones].sort((a, b) => b.radiusKm - a.radiusKm);
    for (const z of orderedZones) {
      if (!layers[z.id]) continue;
      const rM = Math.max(25, z.radiusKm * 1000);
      const col = Cesium.Color.fromCssColorString(z.color);
      // Terrain-draped fill (no height -> GroundPrimitive classifies terrain seamlessly!)
      ds.entities.add({
        position: epiGroundPos,
        ellipse: {
          semiMajorAxis: rM,
          semiMinorAxis: rM,
          material: col.withAlpha(z.fillOpacity),
          outline: false,
          classificationType: Cesium.ClassificationType.TERRAIN,
        },
      });
      // Crisp terrain-hugging outline ring
      ds.entities.add({
        polyline: {
          positions: buildGeodesicRingPositions(params.epicenter, Math.max(0.025, z.radiusKm), 96),
          width: z.id === 'fireball' ? 2.2 : 1.6,
          material: col.withAlpha(0.92),
          clampToGround: true,
        },
      });
    }

    // 2. Fallout Plumes Draped onto 3D Terrain
    if (layers.fallout && effects.falloutZones.length > 0) {
      const reversed = [...effects.falloutZones].reverse();
      reversed.forEach((fz, i) => {
        const ring = createFalloutPlumeRing(
          params.epicenter,
          fz.downwindLengthKm,
          fz.maxWidthKm,
          params.windDirectionDeg,
          effects.fireballRadiusKm,
          Math.max(0.35, snapshot.falloutProgress)
        );
        const flat: number[] = [];
        for (const [lng, lat] of ring) flat.push(lng, lat);
        const positions = Cesium.Cartesian3.fromDegreesArray(flat);
        const col = Cesium.Color.fromCssColorString(fz.color);
        ds.entities.add({
          polygon: {
            hierarchy: positions,
            material: col.withAlpha(0.16 + i * 0.09),
            outline: false,
            classificationType: Cesium.ClassificationType.TERRAIN,
          },
        });
        ds.entities.add({
          polyline: {
            positions: [...positions, positions[0]],
            width: 1.5,
            material: col.withAlpha(0.85),
            clampToGround: true,
          },
        });
      });
    }

    // 3. Comparison Rings (A vs B) Draped onto 3D Terrain
    if (compareEffects) {
      for (const id of ['lightBlast', 'moderateBlast', 'fireball'] as const) {
        const z = compareEffects.zones.find((item) => item.id === id);
        if (!z) continue;
        ds.entities.add({
          polyline: {
            positions: buildGeodesicRingPositions(params.epicenter, Math.max(0.025, z.radiusKm), 96),
            width: id === 'moderateBlast' ? 2.4 : 1.5,
            material: new Cesium.PolylineDashMaterialProperty({
              color: Cesium.Color.fromCssColorString('#38bdf8').withAlpha(0.92),
            }),
            clampToGround: true,
          },
        });
      }
    }

    // 4. Vertical 3D Altitude Scale & Crisp Callouts (anchored to real groundElevM)
    if (layers.altitudeScale && layers.cloud3d) {
      const topM = effects.cloud.topKm * 1000;
      const offsetKm = Math.max(effects.cloud.capRadiusKm * 1.18, effects.fireballRadiusKm * 1.8, 3);
      const [rulerLng, rulerLat] = destinationPoint(params.epicenter, offsetKm, 90);
      const maxH = Math.max(topM * 1.05, effects.effectiveHobM * 1.25, 12000);

      ds.entities.add({
        polyline: {
          positions: [
            Cesium.Cartesian3.fromDegrees(rulerLng, rulerLat, groundElevM),
            Cesium.Cartesian3.fromDegrees(rulerLng, rulerLat, groundElevM + maxH),
          ],
          width: 1.5,
          material: Cesium.Color.fromCssColorString('#94a3b8').withAlpha(0.65),
        },
      });

      const marks: Array<{ h: number; label: string; color: string; leader?: boolean }> = [
        {
          h: 8849,
          label: t('Mt. Everest · 8.85 km', 'Эверест · 8,85 км'),
          color: '#34d399',
        },
        {
          h: 11000,
          label: t('Airliner · 11 km', 'Авиалайнер · 11 км'),
          color: '#7dd3fc',
        },
        {
          h: topM,
          label: t(
            `Cloud Top · ${effects.cloud.topKm.toFixed(1)} km`,
            `Пик облака · ${effects.cloud.topKm.toFixed(1)} км`
          ),
          color: '#fbbf24',
          leader: true,
        },
      ];
      if (effects.effectiveHobM >= 150) {
        marks.push({
          h: effects.effectiveHobM,
          label: t(
            `Burst Alt · ${(effects.effectiveHobM / 1000).toFixed(1)} km`,
            `Подрыв · ${(effects.effectiveHobM / 1000).toFixed(1)} км`
          ),
          color: '#fef08a',
          leader: true,
        });
      }

      for (const mk of marks) {
        if (mk.h > maxH * 1.02) continue;
        const absH = groundElevM + mk.h;
        const markPos = Cesium.Cartesian3.fromDegrees(rulerLng, rulerLat, absH);
        if (mk.leader) {
          ds.entities.add({
            polyline: {
              positions: [
                Cesium.Cartesian3.fromDegrees(params.epicenter.lng, params.epicenter.lat, absH),
                markPos,
              ],
              width: 1.2,
              material: new Cesium.PolylineDashMaterialProperty({
                color: Cesium.Color.fromCssColorString(mk.color).withAlpha(0.75),
              }),
            },
          });
        }
        ds.entities.add({
          position: markPos,
          point: {
            pixelSize: 6,
            color: Cesium.Color.fromCssColorString(mk.color),
          },
          label: {
            text: mk.label,
            font: '600 11px JetBrains Mono, monospace',
            fillColor: Cesium.Color.fromCssColorString(mk.color),
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString('#070b14').withAlpha(0.78),
            backgroundPadding: new Cesium.Cartesian2(6, 3),
            horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
            pixelOffset: new Cesium.Cartesian2(8, 0),
          },
        });
      }
    }

    // 5. Epicenter Pin (Clamped to 3D Terrain)
    ds.entities.add({
      position: epiPos,
      point: {
        pixelSize: 10,
        color: Cesium.Color.fromCssColorString('#fef08a'),
        outlineColor: Cesium.Color.fromCssColorString('#f59e0b'),
        outlineWidth: 2,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

    // 6. Observer Pin & Terrain-Draped Geodesic Measurement Line
    if (observerPoint) {
      const obsPos = Cesium.Cartesian3.fromDegrees(observerPoint.lng, observerPoint.lat, 0);
      ds.entities.add({
        polyline: {
          positions: [epiGroundPos, obsPos],
          width: 2.2,
          material: new Cesium.PolylineDashMaterialProperty({
            color: Cesium.Color.fromCssColorString('#22d3ee').withAlpha(0.92),
          }),
          clampToGround: true,
        },
      });
      ds.entities.add({
        position: obsPos,
        point: {
          pixelSize: 9,
          color: Cesium.Color.fromCssColorString('#22d3ee'),
          outlineColor: Cesium.Color.fromCssColorString('#08101c'),
          outlineWidth: 2,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text:
            observerDistanceKm !== null
              ? `${t('Observer', 'Наблюдатель')} · ${formatDistanceKm(observerDistanceKm, lang)}`
              : t('Observer', 'Наблюдатель'),
          font: '600 11px JetBrains Mono, monospace',
          fillColor: Cesium.Color.fromCssColorString('#67e8f9'),
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('#080e1a').withAlpha(0.86),
          backgroundPadding: new Cesium.Cartesian2(6, 3),
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -12),
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }

    viewer.scene.requestRender();
  }, [
    params.epicenter,
    params.windDirectionDeg,
    effects,
    layers,
    compareEffects,
    observerPoint,
    observerDistanceKm,
    groundElevM,
    lang,
    t,
    // Re-scale fallout slowly when falloutProgress crosses 5% buckets
    Math.round(snapshot.falloutProgress * 20),
  ]);

  // Fast 60 FPS Synchronous Update of 3D Primitives, Soft Ground Disks & Geodesic Planetary Wave (Zero Flicker!)
  useEffect(() => {
    const viewer = viewerRef.current;
    const p = primsRef.current;
    if (
      !viewer ||
      !p.cap ||
      !p.stem ||
      !p.surge ||
      !p.fireball ||
      !p.shockSphere ||
      !p.compare ||
      !p.beaconSphere ||
      !p.shadowDisk ||
      !p.shadowMat ||
      !p.glowDisk ||
      !p.glowMat ||
      !p.craterDisk ||
      !p.craterMat ||
      !p.hobLine ||
      !p.shockRingLine
    ) {
      return;
    }

    const epiCartesian = Cesium.Cartesian3.fromDegrees(
      params.epicenter.lng,
      params.epicenter.lat,
      groundElevM
    );
    const enu = Cesium.Transforms.eastNorthUpToFixedFrame(epiCartesian);
    const hobM = effects.effectiveHobM;
    const s = snapshot.surfaceContactFactor;

    // 1. Pre-detonation HOB Beacon Sphere + Vertical Line
    const showBeacon =
      layers.cloud3d && (snapshot.timeSec <= 0 || (hobM > 0 && snapshot.timeSec < 18));
    p.beaconSphere.show = showBeacon;
    if (showBeacon) {
      const mR = Math.max(120, effects.fireballRadiusKm * 1000 * 0.08);
      buildLocalEnuMatrix(enu, 0, 0, Math.max(60, hobM), mR, mR, mR, p.beaconSphere.modelMatrix);
    }

    // 2. Fireball 3D Sphere
    const showFb =
      layers.cloud3d && snapshot.fireballGlow > 0.02 && snapshot.fireballRadiusKm > 0;
    p.fireball.show = showFb;
    if (showFb && p.fireballMat) {
      const rM = Math.max(50, snapshot.fireballRadiusKm * 1000);
      const isSurf = s > 0.55;
      const altM = isSurf
        ? Math.max(0, snapshot.fireballCenterAltKm * 1000)
        : Math.max(rM * 0.45, snapshot.fireballCenterAltKm * 1000);
      buildLocalEnuMatrix(
        enu,
        0,
        0,
        altM,
        rM,
        rM,
        isSurf ? rM * 0.85 : rM,
        p.fireball.modelMatrix
      );
      p.fireballMat.uniforms.uGlow = snapshot.fireballGlow;
    }

    // 3. Shockwave 3D Sphere
    const showShock =
      layers.shockwave3d && snapshot.shockwaveVisible && snapshot.shockwaveOpacity > 0.02;
    p.shockSphere.show = showShock;
    if (showShock && p.shockMat) {
      const rM = snapshot.shockwaveRadiusKm * 1000;
      const vertRM = Math.min(rM, 26000 + rM * 0.22);
      buildLocalEnuMatrix(
        enu,
        0,
        0,
        snapshot.shockCenterAltKm * 1000,
        rM,
        rM,
        vertRM,
        p.shockSphere.modelMatrix
      );
      p.shockMat.uniforms.uOpacity = snapshot.shockwaveOpacity * 0.7;
    }

    // 4. Calibrated 1:1 3D Volumetric Cloud (Cap + Stem + Surface Base Surge)
    const showCloud = layers.cloud3d && snapshot.cloudProgress > 0.015;
    p.cap.show = showCloud;
    p.stem.show = showCloud && snapshot.stemConnectProgress > 0.04;
    p.surge.show =
      showCloud && snapshot.baseSurgeOpacity > 0.03 && snapshot.baseSurgeRadiusKm > 0;

    let capRadiusM = 0;
    let capCenterZ = 0;
    if (showCloud && p.capMat && p.stemMat && p.surgeMat) {
      const topM = Math.max(250, snapshot.cloudTopKm * 1000);
      capRadiusM = Math.max(140, snapshot.cloudCapRadiusKm * 1000);
      const stemRadiusM = Math.max(60, snapshot.cloudStemRadiusKm * 1000);
      const rawCapH = Math.max(140, (snapshot.cloudTopKm - snapshot.cloudBaseKm) * 1000);
      const capHeightM = Math.min(rawCapH, capRadiusM * 1.05, topM * 0.72);
      const baseM = Math.max(40, topM - capHeightM);
      capCenterZ = baseM + capHeightM * 0.45;

      const fadeIn = Math.min(1, snapshot.cloudProgress * 6.5);
      buildLocalEnuMatrix(enu, 0, 0, baseM, capRadiusM, capRadiusM, capHeightM, p.cap.modelMatrix);
      p.capMat.uniforms.uOpacity = fadeIn * 0.96;
      p.capMat.uniforms.uUnderglow = snapshot.cloudUnderglow;

      if (p.stem.show) {
        const stemTopM = baseM + capHeightM * 0.42;
        const stemH = s > 0.5 ? stemTopM : Math.max(100, stemTopM * snapshot.stemConnectProgress);
        buildLocalEnuMatrix(enu, 0, 0, 0, stemRadiusM, stemRadiusM, stemH, p.stem.modelMatrix);
        p.stemMat.uniforms.uOpacity =
          s > 0.5 ? fadeIn * 0.94 : fadeIn * (0.42 + snapshot.stemConnectProgress * 0.5);
        p.stemMat.uniforms.uUnderglow = snapshot.cloudUnderglow * (0.45 + 0.55 * s);
      }

      if (p.surge.show) {
        const surgeRM = snapshot.baseSurgeRadiusKm * 1000;
        const surgeH = Math.max(110, Math.min(surgeRM * 0.16, baseM * 0.32, capRadiusM * 0.26));
        buildLocalEnuMatrix(enu, 0, 0, 0, surgeRM, surgeRM, surgeH, p.surge.modelMatrix);
        p.surgeMat.uniforms.uOpacity = snapshot.baseSurgeOpacity * 0.78;
        p.surgeMat.uniforms.uUnderglow = snapshot.cloudUnderglow * 0.45;
      }
    }

    // 5. Comparison Ghost Cloud (West of primary cloud on the globe)
    const showCmp = Boolean(compareEffects && layers.cloud3d && snapshot.timeSec > 0);
    p.compare.show = showCmp;
    if (showCmp && compareEffects) {
      const cTopM = compareEffects.cloud.topKm * 1000;
      const cCapRM = compareEffects.cloud.capRadiusKm * 1000;
      const shiftWest = -(effects.cloud.capRadiusKm * 1000 + cCapRM) * 0.96 - 1500;
      buildLocalEnuMatrix(enu, shiftWest, 0, 0, cCapRM, cCapRM, cTopM, p.compare.modelMatrix);
    }

    // 6. Zero-Flicker 60 FPS Dynamic Overlays (HOB Line, Soft Radial Shadow, Warm Glow, Scorched Crater, Geodesic Planetary Wave)

    // HOB vertical line before & early detonation (anchored to real groundElevM)
    const showHobLine = showBeacon && hobM > 0;
    p.hobLine.show = showHobLine;
    if (showHobLine) {
      p.hobLine.positions = [
        epiCartesian,
        Cesium.Cartesian3.fromDegrees(params.epicenter.lng, params.epicenter.lat, groundElevM + hobM),
      ];
    }

    // Soft Directional Ground Shadow under cloud on curved Earth
    const showShadow = showCloud && capRadiusM > 50;
    p.shadowDisk.show = showShadow;
    if (showShadow) {
      const shadowShiftM = Math.min(capRadiusM * 0.65, capCenterZ * 0.34);
      const sx = -shadowShiftM * 0.82; // cast NW from SE sun
      const sy = shadowShiftM * 0.57;
      const shR = capRadiusM * 1.48;
      buildLocalEnuMatrix(enu, sx, sy, 22, shR, shR, 1, p.shadowDisk.modelMatrix);
      p.shadowMat.uniforms.uOpacity =
        Math.min(1, snapshot.cloudProgress * 6) * (1 - snapshot.fireballGlow * 0.55) * 0.56;
    }

    // Soft Warm Fireball & Detonation Flash Ground Illumination Pool (strictly localized on Earth around epicenter!)
    const initialBurstFlash =
      snapshot.timeSec > 0 && snapshot.timeSec < 1.2
        ? Math.exp(-snapshot.timeSec / 0.28)
        : 0;
    const glowI =
      snapshot.timeSec > 0
        ? Math.min(0.92, initialBurstFlash * 0.85 + snapshot.flashIntensity * 0.38 + snapshot.fireballGlow * 0.46)
        : 0;
    const showGlow = layers.cloud3d && glowI > 0.03;
    p.glowDisk.show = showGlow;
    if (showGlow) {
      const flashSpread = 1 + initialBurstFlash * 1.8;
      const glowR = Math.min(
        140000,
        Math.max(
          effects.thermalRadiusKm * 1000 * 0.5 * initialBurstFlash,
          snapshot.fireballRadiusKm * 1000 * 3.4,
          hobM * 2.2,
          650
        ) * flashSpread
      );
      buildLocalEnuMatrix(enu, 0, 0, 28, glowR, glowR, 1, p.glowDisk.modelMatrix);
      p.glowMat.uniforms.uOpacity = glowI * 0.82;
    }

    // Scorched Surface Crater with glowing rim
    const showCrater =
      layers.cloud3d && snapshot.craterOpacity > 0.05 && snapshot.craterRadiusKm > 0;
    p.craterDisk.show = showCrater;
    if (showCrater) {
      const crM = snapshot.craterRadiusKm * 1000 * 1.15;
      buildLocalEnuMatrix(enu, 0, 0, 32, crM, crM, 1, p.craterDisk.modelMatrix);
      p.craterMat.uniforms.uOpacity = snapshot.craterOpacity;
      p.craterMat.uniforms.uGlow = snapshot.fireballGlow;
    }

    // Ground Mach Ring + True Curved-Planet Atmospheric Wave (sweeps around the globe for >= 10 Mt!)
    let showShockRing = false;
    if (layers.shockwave3d && snapshot.timeSec > 0) {
      const isGlobalWave =
        effects.yieldKt >= 10000 && snapshot.shockwaveRadiusKm > effects.lightBlastRadiusKm * 1.25;
      const groundRKm = isGlobalWave
        ? Math.min(19800, snapshot.shockwaveRadiusKm)
        : snapshot.groundMachRingRadiusKm;
      const ringAlpha = isGlobalWave
        ? Math.max(0.2, 0.78 * (1 - groundRKm / 22500))
        : snapshot.shockwaveOpacity * 0.94;

      if (groundRKm > 0.05 && ringAlpha > 0.02) {
        showShockRing = true;
        const segs = 128;
        const elevM = isGlobalWave
          ? Math.min(9800, groundRKm * 1.6)
          : groundElevM + (layers.terrain3d ? Math.max(95, Math.min(460, groundRKm * 24)) : 45);
        const pts: Cesium.Cartesian3[] = [];
        for (let i = 0; i <= segs; i++) {
          const az = (i / segs) * 360;
          const [lng, lat] = destinationPoint(params.epicenter, groundRKm, az);
          pts.push(Cesium.Cartesian3.fromDegrees(lng, lat, elevM));
        }
        p.shockRingLine.positions = pts;
        p.shockRingLine.width = isGlobalWave ? 2.5 : 3;
        p.shockRingLine.material.uniforms.color = Cesium.Color.fromCssColorString(
          isGlobalWave ? '#7dd3fc' : '#e0f2fe'
        ).withAlpha(ringAlpha);
      }
    }
    p.shockRingLine.show = showShockRing;

    viewer.scene.requestRender();
  }, [params.epicenter, effects, snapshot, layers, compareEffects, groundElevM]);

  // Fly camera when preset or location changes explicitly
  const flyToView = (mode: 'oblique' | 'closeup' | 'horizon' | 'orbit' | 'top') => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const center = Cesium.Cartesian3.fromDegrees(
      params.epicenter.lng,
      params.epicenter.lat,
      groundElevM
    );
    const baseSpan = Math.max(
      effects.lightBlastRadiusKm * 1000 * 2.9,
      effects.cloud.topKm * 1000 * 3.1,
      12000
    );

    let pitchDeg = -27;
    let rangeM = baseSpan;
    let headingDeg = -18;

    if (mode === 'closeup') {
      pitchDeg = -28;
      rangeM = Math.max(2200, Math.min(5500, effects.heavyBlastRadiusKm * 1000 * 2.2));
      headingDeg = -25;
    } else if (mode === 'horizon') {
      pitchDeg = -10;
      rangeM = Math.max(effects.cloud.topKm * 1000 * 2.5, effects.cloud.capRadiusKm * 1000 * 2.8, 12000);
      headingDeg = -8;
    } else if (mode === 'orbit') {
      pitchDeg = -46;
      rangeM = Math.max(950000, effects.cloud.topKm * 1000 * 18);
      headingDeg = -22;
    } else if (mode === 'top') {
      pitchDeg = -89;
      rangeM = baseSpan * 1.15;
      headingDeg = 0;
    }

    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 100), {
      offset: new Cesium.HeadingPitchRange(
        Cesium.Math.toRadians(headingDeg),
        Cesium.Math.toRadians(pitchDeg),
        rangeM
      ),
      duration: 1.15,
    });
  };

  useEffect(() => {
    if (cameraPresetTrigger === 0) return;
    flyToView('oblique');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraPresetTrigger]);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#03050b]">
      <div
        ref={containerRef}
        className={`w-full h-full ${
          interactionMode === 'move-epicenter' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Top-center Planetary Globe Toolbar (container-aware so sidebars never squish it) */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-[#0b101b]/92 border border-slate-700/50 backdrop-blur-sm shadow-2xl max-w-[calc(100%-20px)] overflow-x-auto whitespace-nowrap no-scrollbar">
        <button
          onClick={() => onChangeInteractionMode('inspect')}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
            interactionMode === 'inspect'
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
              : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
          }`}
          title={t(
            'Click the globe to place an observer point',
            'Клик по глобусу ставит точку наблюдателя'
          )}
        >
          <Eye className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[500px]:inline">{t('Inspector', 'Инспектор')}</span>
        </button>

        <button
          onClick={() => onChangeInteractionMode('move-epicenter')}
          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium shrink-0 transition-colors cursor-pointer ${
            interactionMode === 'move-epicenter'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
              : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
          }`}
          title={t(
            'Click the globe to relocate ground zero',
            'Клик по глобусу переносит эпицентр'
          )}
        >
          <Crosshair className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[500px]:inline">{t('Ground Zero', 'Эпицентр')}</span>
        </button>

        <div className="w-px h-4 bg-slate-700/60 mx-0.5 shrink-0" />

        <button
          onClick={() => flyToView('oblique')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
          title={t('Standard 3D perspective', 'Классический 3D-вид')}
        >
          <Compass className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[660px]:inline">3D</span>
        </button>

        <button
          onClick={() => flyToView('closeup')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 text-emerald-300 hover:text-emerald-200 hover:bg-emerald-500/15 transition-colors cursor-pointer"
          title={t(
            'Fly close to ground zero (3D terrain & 3D buildings)',
            'Подлететь к эпицентру вблизи (3D-рельеф и 3D-здания)'
          )}
        >
          <Building2 className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[780px]:inline">{t('Close-Up', 'Вблизи')}</span>
        </button>

        <button
          onClick={() => flyToView('horizon')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 text-slate-300 hover:text-amber-300 hover:bg-slate-800/70 transition-colors cursor-pointer"
          title={t(
            'Low angle across Earth’s curved horizon',
            'Низкий угол над изогнутым горизонтом Земли'
          )}
        >
          <Mountain className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[720px]:inline">{t('Horizon', 'Горизонт')}</span>
        </button>

        <button
          onClick={() => flyToView('orbit')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium shrink-0 text-sky-300 hover:text-sky-200 hover:bg-sky-500/15 transition-colors cursor-pointer"
          title={t(
            'Orbital view of Earth, atmosphere, and global pressure wave',
            'Вид с орбиты на планету, атмосферу и глобальную ударную волну'
          )}
        >
          <Orbit className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden @[580px]:inline">{t('Orbit', 'Орбита')}</span>
        </button>

        <button
          onClick={() => flyToView('top')}
          className="p-1.5 rounded-lg shrink-0 text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
          title={t('Top-down view (2D)', 'Вид сверху (2D)')}
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-4 bg-slate-700/60 mx-0.5 shrink-0" />

        {/* Basemap switch */}
        <div className="flex items-center gap-0.5 bg-slate-900/70 rounded-lg p-0.5 shrink-0">
          {(
            [
              ['satellite', t('Satellite', 'Спутник')],
              ['dark', t('Dark', 'Тёмная')],
              ['topo', t('Map', 'Карта')],
            ] as Array<[BasemapStyle, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => onChangeBasemap(id)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                basemap === id
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom-left Planetary Legend (sits cleanly at bottom-3 above docked TimelineBar) */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden @[460px]:flex flex-col gap-1.5 px-3 py-2 rounded-xl bg-[#0b101b]/82 border border-slate-800/70 text-[11px] max-w-[min(300px,calc(100%-24px))]">
        <div className="flex items-center justify-between gap-2 text-sky-300 font-semibold uppercase tracking-wider text-[10px]">
          <span className="flex items-center gap-1.5">
            <Globe2 className="w-3 h-3" />
            <span>{t('CesiumJS · WGS84 3D Globe', 'CesiumJS · 3D-глобус WGS84')}</span>
          </span>
          {layers.terrain3d && groundElevM > 0 && (
            <span className="font-mono text-[10px] text-emerald-300">
              +{groundElevM} {t('m', 'м')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span
            className={`px-1.5 py-0.5 rounded border font-mono ${
              layers.terrain3d && ionStatus.terrainReady
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-900/80 border-slate-700/60 text-slate-400'
            }`}
          >
            {layers.terrain3d
              ? ionStatus.terrainReady
                ? 'World Terrain ON'
                : t('Loading terrain…', 'Загрузка рельефа…')
              : t('Terrain OFF', 'Рельеф OFF')}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded border font-mono ${
              layers.buildings3d && ionStatus.buildingsReady
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                : 'bg-slate-900/80 border-slate-700/60 text-slate-400'
            }`}
          >
            {layers.buildings3d
              ? ionStatus.buildingsReady
                ? t('OSM 3D Buildings ON', 'OSM 3D-здания ON')
                : t('Loading buildings…', 'Загрузка зданий…')
              : t('Buildings OFF', 'Здания OFF')}
          </span>
          {ionStatus.error && (
            <span className="text-red-400 font-mono">
              {t('Ion 3D terrain unavailable', 'Не удалось загрузить 3D-рельеф Ion')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-w-[300px]">
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#fef08a]" /> {t('Fireball', 'Шар')}
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#ef4444]" /> 20 psi
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#f97316]" /> 5 psi
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#f59e0b]" /> {t('Thermal', 'Тепло')}
          </span>
          <span className="flex items-center gap-1.5 text-slate-300">
            <span className="w-2 h-2 rounded-full bg-[#38bdf8]" /> 1 psi
          </span>
          {effects.falloutZones.length > 0 && (
            <span className="flex items-center gap-1.5 text-purple-300">
              <span className="w-2 h-2 rounded-full bg-[#c084fc]" /> {t('Fallout', 'Осадки')}
            </span>
          )}
        </div>
        {compareLabel && (
          <div className="flex items-center gap-1.5 text-sky-300 pt-1 border-t border-slate-800/80">
            <Layers className="w-3 h-3" />
            <span>
              {t('Compare:', 'Сравнение:')} {compareLabel}
            </span>
          </div>
        )}
        <div className="hidden @[680px]:block text-[10px] text-slate-500">
          {t(
            'LMB — orbit · MMB / Ctrl+LMB — tilt · Wheel — zoom / space',
            'ЛКМ — вращение · СКМ / Ctrl+ЛКМ — наклон · Колесо — космос/зум'
          )}
        </div>
      </div>
    </div>
  );
};

export default CesiumBlastGlobe;
