import * as THREE from 'three';
import maplibregl, { CustomLayerInterface, CustomRenderMethodInput } from 'maplibre-gl';
import {
  BlastEffects,
  LayerVisibility,
  LngLat,
  TimeSnapshot,
} from '../types/simulation';

export interface ExplosionThreeState {
  epicenter: LngLat;
  effects: BlastEffects;
  snapshot: TimeSnapshot;
  layers: LayerVisibility;
  compareEffects: BlastEffects | null;
  isPlaying: boolean;
}

// ============================================================================
// Custom Shaders for Realistic Volumetric-Style Nuclear Cloud & Fireball
// ============================================================================

const CLOUD_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uDisplaceAmp;
  uniform vec3 uCameraLocalPos;
  varying vec3 vNormal;
  varying vec3 vWorldLocal;
  varying vec3 vViewDir;
  varying float vNoise;

  // Compact 3D procedural turbulence
  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  float fbm(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * gyroid(p);
      p = p * 2.05 + vec3(1.7, -1.2, 0.9);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    vec3 p = position * 2.6 + vec3(0.0, -uTime * 0.14, 0.0);
    float n = fbm(p);
    vNoise = n;
    vec3 displaced = position + normal * (n * uDisplaceAmp);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vWorldLocal = worldPos.xyz;
    vNormal = normalize(normalMatrix * normalize(normal + vec3(n * 0.16, n * 0.12, -n * 0.16)));
    vViewDir = normalize(uCameraLocalPos - worldPos.xyz);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform float uUnderglow;
  uniform float uOpacity;
  uniform vec3 uBaseColor;
  uniform vec3 uHighlightColor;
  uniform vec3 uGlowColor;
  varying vec3 vNormal;
  varying vec3 vWorldLocal;
  varying vec3 vViewDir;
  varying float vNoise;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 sunDir = normalize(vec3(0.55, 0.78, 0.35));
    float ndotl = dot(N, sunDir) * 0.5 + 0.5;

    // Subtle billowy shading from procedural noise
    float billow = clamp(0.55 + vNoise * 0.28, 0.15, 1.0);
    vec3 smoke = mix(uBaseColor, uHighlightColor, clamp(ndotl * 0.82 + billow * 0.25, 0.0, 1.0));

    // Warm internal nuclear underglow (stronger underneath cap & in crevices)
    float underside = clamp(-N.y * 0.65 + 0.45, 0.0, 1.0);
    float crevice = clamp(0.6 - vNoise * 0.45, 0.0, 1.0);
    float glowAmt = uUnderglow * (0.35 + 0.85 * underside * crevice);
    vec3 color = smoke + uGlowColor * glowAmt * 1.15;

    // Soft atmospheric rim fade
    float rim = 1.0 - max(dot(N, normalize(vViewDir)), 0.0);
    color += vec3(0.95, 0.88, 0.78) * pow(rim, 3.0) * 0.18;

    float alpha = uOpacity * (0.92 - pow(rim, 4.0) * 0.25);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const FIREBALL_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCameraLocalPos;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vTurbulence;

  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  void main() {
    vec3 p = position * 3.8 + vec3(uTime * 0.7, -uTime * 1.1, uTime * 0.5);
    float n = gyroid(p) * 0.5 + gyroid(p * 2.1) * 0.25;
    vTurbulence = n;
    vec3 displaced = position + normal * (n * 0.045);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(uCameraLocalPos - worldPos.xyz);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const FIREBALL_FRAGMENT_SHADER = /* glsl */ `
  uniform float uGlow;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vTurbulence;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 1.8);

    // Core white-yellow -> fiery orange -> cooling deep red ember
    vec3 coreHot = vec3(1.0, 0.99, 0.9);
    vec3 midFire = vec3(1.0, 0.62, 0.12);
    vec3 outerCool = vec3(0.82, 0.18, 0.04);

    float heat = clamp(uGlow * 1.15 + vTurbulence * 0.18 - fresnel * 0.55, 0.0, 1.0);
    vec3 col = mix(outerCool, midFire, smoothstep(0.05, 0.55, heat));
    col = mix(col, coreHot, smoothstep(0.52, 0.96, heat));

    // Slightly darker cooling soot spots as uGlow drops
    float soot = (1.0 - uGlow) * smoothstep(0.0, 0.6, -vTurbulence);
    col = mix(col, vec3(0.16, 0.11, 0.1), soot * 0.65);

    float alpha = clamp(uGlow * 1.25 * (1.0 - fresnel * 0.35), 0.0, 0.96);
    gl_FragColor = vec4(col, alpha);
  }
`;

const SHOCKWAVE_VERTEX_SHADER = /* glsl */ `
  uniform vec3 uCameraLocalPos;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vHeight;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vHeight = position.y;
    vViewDir = normalize(uCameraLocalPos - worldPos.xyz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHOCKWAVE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vHeight;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    float rim = pow(1.0 - abs(dot(N, V)), 2.2);
    float groundBoost = smoothstep(0.28, 0.0, vHeight) * 0.55;
    float alpha = (rim * 0.72 + groundBoost * 0.45 + 0.04) * uOpacity;
    vec3 col = mix(vec3(0.75, 0.92, 1.0), vec3(1.0, 0.96, 0.85), groundBoost);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
  }
`;

export class ExplosionThreeLayer implements CustomLayerInterface {
  id = 'explosion-3d-layer';
  type: 'custom' = 'custom';
  renderingMode: '3d' = '3d';

  private map: maplibregl.Map | null = null;
  private camera: THREE.Camera;
  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer | null = null;
  private state: ExplosionThreeState;
  private animTimeSec = 0;
  private lastFrameMs: number | null = null;

  // Reusable math objects to avoid per-frame GC allocations
  private readonly rotXMatrix = new THREE.Matrix4().makeRotationAxis(
    new THREE.Vector3(1, 0, 0),
    Math.PI / 2
  );
  private readonly mapMatrix = new THREE.Matrix4();
  private readonly localMatrix = new THREE.Matrix4();
  private readonly invMvpMatrix = new THREE.Matrix4();
  private readonly scaleVec = new THREE.Vector3();
  private readonly eyeVec = new THREE.Vector4();

  // Primary 3D groups
  private rootGroup: THREE.Group;
  private fireballMesh: THREE.Mesh;
  private fireballMat: THREE.ShaderMaterial;

  private shockDomeMesh: THREE.Mesh;
  private shockDomeMat: THREE.ShaderMaterial;
  private shockRingMesh: THREE.Mesh;
  private shockRingMat: THREE.MeshBasicMaterial;

  private cloudGroup: THREE.Group;
  private cloudMat: THREE.ShaderMaterial;
  private stemMesh: THREE.Mesh;
  private capTorusMesh: THREE.Mesh;
  private capDomeMesh: THREE.Mesh;
  private capAnvilMesh: THREE.Mesh;
  private baseSkirtMesh: THREE.Mesh;
  private wilsonRing1: THREE.Mesh;
  private wilsonRing2: THREE.Mesh;
  private wilsonMat: THREE.MeshBasicMaterial;

  private altitudeGroup: THREE.Group;
  private compareGroup: THREE.Group;

  constructor(initialState: ExplosionThreeState) {
    this.state = initialState;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // 1. Fireball
    this.fireballMat = new THREE.ShaderMaterial({
      vertexShader: FIREBALL_VERTEX_SHADER,
      fragmentShader: FIREBALL_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1 },
        uCameraLocalPos: { value: new THREE.Vector3(0, 50000, 100000) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.fireballMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 5),
      this.fireballMat
    );
    this.fireballMesh.renderOrder = 3;
    this.rootGroup.add(this.fireballMesh);

    // 2. Shockwave Dome + Ground Mach Ring
    this.shockDomeMat = new THREE.ShaderMaterial({
      vertexShader: SHOCKWAVE_VERTEX_SHADER,
      fragmentShader: SHOCKWAVE_FRAGMENT_SHADER,
      uniforms: {
        uOpacity: { value: 0.6 },
        uCameraLocalPos: { value: new THREE.Vector3(0, 50000, 100000) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    // Hemisphere (0..pi/2 in phi)
    this.shockDomeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 56, 28, 0, Math.PI * 2, 0, Math.PI * 0.5),
      this.shockDomeMat
    );
    this.shockDomeMesh.renderOrder = 4;
    this.rootGroup.add(this.shockDomeMesh);

    this.shockRingMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shockRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.955, 1.0, 96),
      this.shockRingMat
    );
    this.shockRingMesh.rotation.x = -Math.PI / 2;
    this.shockRingMesh.position.y = 40;
    this.shockRingMesh.renderOrder = 5;
    this.rootGroup.add(this.shockRingMesh);

    // 3. Procedural 3D Mushroom Cloud
    this.cloudGroup = new THREE.Group();
    this.rootGroup.add(this.cloudGroup);

    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uDisplaceAmp: { value: 0.085 },
        uUnderglow: { value: 0.5 },
        uOpacity: { value: 0.92 },
        uBaseColor: { value: new THREE.Color('#525866') },
        uHighlightColor: { value: new THREE.Color('#e6dfd5') },
        uGlowColor: { value: new THREE.Color('#ff7b1a') },
        uCameraLocalPos: { value: new THREE.Vector3(0, 50000, 100000) },
      },
      transparent: true,
      depthWrite: true,
    });

    // Sculpted stem lathe profile (unit height 0..1, unit base radius ~1)
    const stemPoints: THREE.Vector2[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      // Wide dust suction skirt at bottom, slender trunk in middle, widening into cap
      const bottomFlare = Math.exp(-t * 9.5) * 1.35;
      const topFlare = Math.pow(t, 4.2) * 1.15;
      const r = 0.72 + bottomFlare + topFlare + Math.sin(t * Math.PI * 5) * 0.04;
      stemPoints.push(new THREE.Vector2(r, t));
    }
    const stemGeom = new THREE.LatheGeometry(stemPoints, 40);
    this.stemMesh = new THREE.Mesh(stemGeom, this.cloudMat);
    this.cloudGroup.add(this.stemMesh);

    // Dust suction base skirt
    const skirtGeom = new THREE.TorusGeometry(0.85, 0.34, 18, 42);
    skirtGeom.rotateX(Math.PI / 2);
    this.baseSkirtMesh = new THREE.Mesh(skirtGeom, this.cloudMat);
    this.cloudGroup.add(this.baseSkirtMesh);

    // Primary mushroom torus ring (billowing underside)
    const torusGeom = new THREE.TorusGeometry(0.62, 0.36, 26, 56);
    torusGeom.rotateX(Math.PI / 2);
    this.capTorusMesh = new THREE.Mesh(torusGeom, this.cloudMat);
    this.cloudGroup.add(this.capTorusMesh);

    // Upper convective cap dome
    const domeGeom = new THREE.SphereGeometry(1, 48, 32);
    this.capDomeMesh = new THREE.Mesh(domeGeom, this.cloudMat);
    this.cloudGroup.add(this.capDomeMesh);

    // Stratospheric anvil flare ring (prominent for megaton blasts)
    const anvilGeom = new THREE.TorusGeometry(0.78, 0.22, 20, 56);
    anvilGeom.rotateX(Math.PI / 2);
    this.capAnvilMesh = new THREE.Mesh(anvilGeom, this.cloudMat);
    this.cloudGroup.add(this.capAnvilMesh);

    // Wilson condensation rings around stem
    this.wilsonMat = new THREE.MeshBasicMaterial({
      color: 0xf1f5f9,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wilsonGeom = new THREE.TorusGeometry(1, 0.14, 14, 48);
    wilsonGeom.rotateX(Math.PI / 2);
    this.wilsonRing1 = new THREE.Mesh(wilsonGeom, this.wilsonMat);
    this.wilsonRing2 = new THREE.Mesh(wilsonGeom, this.wilsonMat);
    this.cloudGroup.add(this.wilsonRing1);
    this.cloudGroup.add(this.wilsonRing2);

    // 4. Vertical Altitude Scale Group
    this.altitudeGroup = new THREE.Group();
    this.rootGroup.add(this.altitudeGroup);

    // 5. Comparison Ghost Cloud Group
    this.compareGroup = new THREE.Group();
    this.rootGroup.add(this.compareGroup);
    this.buildCompareGhostMeshes();
  }

  private buildCompareGhostMeshes() {
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.24,
      wireframe: true,
      depthWrite: false,
    });
    const ghostSolidMat = new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 1, 20, 4, true), ghostMat);
    stem.name = 'compare-stem';
    stem.position.y = 0.5;

    const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), ghostMat);
    cap.name = 'compare-cap';

    const capFill = new THREE.Mesh(new THREE.SphereGeometry(0.98, 24, 14), ghostSolidMat);
    capFill.name = 'compare-cap-fill';

    this.compareGroup.add(stem, cap, capFill);
  }

  private rebuildAltitudeScale(topMeters: number, offsetX: number) {
    // Clear previous scale children
    while (this.altitudeGroup.children.length > 0) {
      const child = this.altitudeGroup.children.pop()!;
      if (child instanceof THREE.Line || child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }

    const maxH = Math.max(topMeters * 1.05, 12000);
    const tickWidth = Math.max(offsetX * 0.22, 1200);

    // Main vertical spine
    const spineGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(offsetX, 0, 0),
      new THREE.Vector3(offsetX, maxH, 0),
    ]);
    const spineMat = new THREE.LineBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.65,
    });
    this.altitudeGroup.add(new THREE.Line(spineGeom, spineMat));

    // Landmark ticks: Everest (8.85 km), Airliner (11 km), 20, 40, 60 km, Cloud top
    const marks: Array<{ h: number; color: number; wide?: boolean }> = [
      { h: 8849, color: 0x10b981, wide: true }, // Everest
      { h: 11000, color: 0x38bdf8 }, // Airliner
      { h: 20000, color: 0x64748b },
      { h: 40000, color: 0x64748b },
      { h: 60000, color: 0x64748b },
      { h: topMeters, color: 0xf59e0b, wide: true }, // Cloud summit
    ];

    for (const m of marks) {
      if (m.h > maxH * 1.02) continue;
      const isSummit = Math.abs(m.h - topMeters) < 50;
      const startX = isSummit ? 0 : offsetX - (m.wide ? tickWidth * 1.25 : tickWidth * 0.7);
      const endX = offsetX + tickWidth * 0.55;
      const lineGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(startX, m.h, 0),
        new THREE.Vector3(endX, m.h, 0),
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color: m.color,
        transparent: true,
        opacity: isSummit ? 0.9 : 0.72,
      });
      this.altitudeGroup.add(new THREE.Line(lineGeom, lineMat));

      // Glowing beacon sphere at the altitude tick
      const dotRadius = Math.max(maxH * 0.014, 180);
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(dotRadius, 12, 12),
        new THREE.MeshBasicMaterial({ color: m.color })
      );
      dot.position.set(offsetX, m.h, 0);
      this.altitudeGroup.add(dot);
    }
  }

  private lastScaleKey = '';

  public updateState(next: ExplosionThreeState) {
    this.state = next;
    this.syncMeshes();
    this.map?.triggerRepaint();
  }

  private syncMeshes() {
    const { effects, snapshot, layers, compareEffects } = this.state;

    // 1. Fireball
    const showFireball = layers.cloud3d && snapshot.fireballGlow > 0.02;
    this.fireballMesh.visible = showFireball;
    if (showFireball) {
      const rM = Math.max(60, snapshot.fireballRadiusKm * 1000);
      const altM = Math.max(rM * 0.25, snapshot.fireballCenterAltKm * 1000);
      this.fireballMesh.position.set(0, altM, 0);
      this.fireballMesh.scale.set(rM, rM, rM);
      this.fireballMat.uniforms.uGlow.value = snapshot.fireballGlow;
    }

    // 2. Shockwave Dome & Ground Mach Ring
    const showShock = layers.shockwave3d && snapshot.shockwaveVisible && snapshot.shockwaveOpacity > 0.02;
    this.shockDomeMesh.visible = showShock;
    this.shockRingMesh.visible = showShock;
    if (showShock) {
      const rM = snapshot.shockwaveRadiusKm * 1000;
      // Slightly flattened dome at very large distances due to atmosphere scale height (~25 km)
      const domeHeightM = Math.min(rM, 24000 + rM * 0.18);
      this.shockDomeMesh.scale.set(rM, domeHeightM, rM);
      this.shockDomeMat.uniforms.uOpacity.value = snapshot.shockwaveOpacity * 0.7;

      this.shockRingMesh.scale.set(rM, rM, 1);
      this.shockRingMat.opacity = snapshot.shockwaveOpacity * 0.85;
    }

    // 3. Mushroom Cloud
    const showCloud = layers.cloud3d && snapshot.cloudProgress > 0.015;
    this.cloudGroup.visible = showCloud;
    if (showCloud) {
      const topM = Math.max(400, snapshot.cloudTopKm * 1000);
      const baseM = Math.min(topM * 0.72, Math.max(150, snapshot.cloudBaseKm * 1000));
      const capRadiusM = Math.max(200, snapshot.cloudCapRadiusKm * 1000);
      const stemRadiusM = Math.max(80, snapshot.cloudStemRadiusKm * 1000);
      const capHeightM = Math.max(250, topM - baseM);

      // Stem stretches slightly below local ground (-rootEmbedM) so it never floats on steep terrain slopes
      const stemTopM = baseM + capHeightM * 0.36;
      const rootEmbedM = Math.min(450, stemTopM * 0.06);
      this.stemMesh.position.set(0, -rootEmbedM, 0);
      this.stemMesh.scale.set(stemRadiusM, stemTopM + rootEmbedM, stemRadiusM);

      // Dust suction skirt at ground
      this.baseSkirtMesh.visible = effects.falloutFactor > 0.05 || snapshot.cloudProgress > 0.12;
      this.baseSkirtMesh.position.set(0, stemRadiusM * 0.2, 0);
      this.baseSkirtMesh.scale.set(stemRadiusM * 2.1, stemRadiusM * 0.65, stemRadiusM * 2.1);

      // Main torus ring of mushroom cap
      const torusY = baseM + capHeightM * 0.35;
      this.capTorusMesh.position.set(0, torusY, 0);
      this.capTorusMesh.scale.set(capRadiusM * 0.96, capHeightM * 0.78, capRadiusM * 0.96);

      // Upper dome reaching exact topM
      const domeCenterY = baseM + capHeightM * 0.56;
      const domeHalfH = Math.max(120, topM - domeCenterY);
      this.capDomeMesh.position.set(0, domeCenterY, 0);
      this.capDomeMesh.scale.set(capRadiusM * 0.84, domeHalfH, capRadiusM * 0.84);

      // Stratospheric anvil spreading layer
      const anvilFactor = Math.min(1, Math.max(0.25, Math.log10(Math.max(10, effects.yieldKt)) / 4.7));
      this.capAnvilMesh.position.set(0, baseM + capHeightM * 0.52, 0);
      this.capAnvilMesh.scale.set(
        capRadiusM * (0.95 + anvilFactor * 0.14),
        capHeightM * 0.42,
        capRadiusM * (0.95 + anvilFactor * 0.14)
      );

      // Wilson condensation rings visible during early/mid rise
      const wilsonAlpha =
        Math.sin(Math.min(1, snapshot.cloudProgress * 2.1) * Math.PI) * 0.34;
      this.wilsonRing1.visible = wilsonAlpha > 0.02;
      this.wilsonRing2.visible = wilsonAlpha > 0.02 && effects.yieldKt >= 100;
      this.wilsonMat.opacity = wilsonAlpha;
      this.wilsonRing1.position.set(0, baseM * 0.62, 0);
      this.wilsonRing1.scale.set(capRadiusM * 0.68, stemRadiusM * 0.45, capRadiusM * 0.68);
      this.wilsonRing2.position.set(0, baseM * 0.84, 0);
      this.wilsonRing2.scale.set(capRadiusM * 0.86, stemRadiusM * 0.38, capRadiusM * 0.86);

      // Shader uniforms
      this.cloudMat.uniforms.uUnderglow.value = snapshot.cloudUnderglow;
      this.cloudMat.uniforms.uOpacity.value = Math.min(0.95, 0.35 + snapshot.cloudProgress * 0.65);
    }

    // 4. Vertical Altitude Scale Pillar
    this.altitudeGroup.visible = layers.altitudeScale && layers.cloud3d;
    if (this.altitudeGroup.visible) {
      const targetTopM = Math.max(snapshot.cloudTopKm * 1000, effects.cloud.topKm * 1000);
      const offsetX = Math.max(effects.cloud.capRadiusKm * 1000 * 1.18, effects.fireballRadiusKm * 1000 * 1.6, 2500);
      const key = `${Math.round(targetTopM / 200)}_${Math.round(offsetX / 200)}`;
      if (key !== this.lastScaleKey) {
        this.lastScaleKey = key;
        this.rebuildAltitudeScale(targetTopM, offsetX);
      }
    }

    // 5. Comparison Ghost Cloud (positioned side-by-side East/West or concentric)
    this.compareGroup.visible = Boolean(compareEffects && layers.cloud3d);
    if (compareEffects && layers.cloud3d) {
      const cTopM = compareEffects.cloud.topKm * 1000;
      const cBaseM = compareEffects.cloud.baseKm * 1000;
      const cCapRM = compareEffects.cloud.capRadiusKm * 1000;
      const cStemRM = compareEffects.cloud.stemRadiusKm * 1000;
      const cCapH = Math.max(200, cTopM - cBaseM);

      // Place side-by-side to the West so the user clearly sees both clouds in 3D
      const shiftX = -(effects.cloud.capRadiusKm * 1000 + cCapRM) * 0.92;
      this.compareGroup.position.set(shiftX, 0, 0);

      const stem = this.compareGroup.getObjectByName('compare-stem');
      const cap = this.compareGroup.getObjectByName('compare-cap');
      const capFill = this.compareGroup.getObjectByName('compare-cap-fill');
      if (stem) {
        stem.scale.set(cStemRM, cBaseM + cCapH * 0.35, cStemRM);
        stem.position.y = (cBaseM + cCapH * 0.35) * 0.5;
      }
      if (cap && capFill) {
        const cy = cBaseM + cCapH * 0.5;
        cap.position.y = cy;
        cap.scale.set(cCapRM, cCapH * 0.5, cCapRM);
        capFill.position.y = cy;
        capFill.scale.set(cCapRM, cCapH * 0.5, cCapRM);
      }
    }
  }

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl as WebGLRenderingContext,
      antialias: true,
    });
    this.renderer.autoClear = false;
    this.syncMeshes();
  }

  onRemove() {
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.renderer || !this.map) return;

    const now = performance.now();
    if (this.state.isPlaying) {
      if (this.lastFrameMs !== null) {
        this.animTimeSec += Math.min(0.1, (now - this.lastFrameMs) * 0.001);
      }
      this.lastFrameMs = now;
    } else {
      this.lastFrameMs = null;
    }

    this.fireballMat.uniforms.uTime.value = this.animTimeSec;
    this.cloudMat.uniforms.uTime.value = this.animTimeSec;

    const { epicenter } = this.state;
    const groundAltM =
      this.map.queryTerrainElevation([epicenter.lng, epicenter.lat]) ?? 0;
    const merc = maplibregl.MercatorCoordinate.fromLngLat(
      [epicenter.lng, epicenter.lat],
      groundAltM
    );
    const meterScale = merc.meterInMercatorCoordinateUnits();

    const rawMatrix =
      args.defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix;

    this.mapMatrix.fromArray(rawMatrix as unknown as number[]);
    this.scaleVec.set(meterScale, -meterScale, meterScale);
    this.localMatrix
      .makeTranslation(merc.x, merc.y, merc.z)
      .scale(this.scaleVec)
      .multiply(this.rotXMatrix);

    const mvp = this.mapMatrix.multiply(this.localMatrix);

    // Recover exact camera eye position in local epicenter-relative meters via inv(MVP) * (0,0,1,0)
    this.invMvpMatrix.copy(mvp).invert();
    this.eyeVec.set(0, 0, 1, 0).applyMatrix4(this.invMvpMatrix);
    if (Math.abs(this.eyeVec.w) > 1e-9) {
      const lx = this.eyeVec.x / this.eyeVec.w;
      const ly = this.eyeVec.y / this.eyeVec.w;
      const lz = this.eyeVec.z / this.eyeVec.w;
      this.fireballMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
      this.shockDomeMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
      this.cloudMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
    }

    this.camera.projectionMatrix.copy(mvp);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // Only keep continuous 60 FPS repaints while simulation playback is active
    if (this.state.isPlaying && (this.fireballMesh.visible || this.cloudGroup.visible)) {
      this.map.triggerRepaint();
    }
  }
}
