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
// Shaders: Seamless Cloud-Space FBM Volumetric Smoke, Ground Shadow & Glow
// ============================================================================

const CLOUD_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uDisplaceAmp;
  uniform vec3 uCameraLocalPos;
  uniform vec3 uNoiseOrigin;
  uniform float uNoiseScale;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewDir;
  varying float vNoise;
  varying float vDetailNoise;

  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  float fbm4(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * gyroid(p);
      p = p * 2.04 + vec3(1.73, -1.29, 0.91);
      a *= 0.48;
    }
    return v;
  }

  void main() {
    // Evaluate continuous 3D FBM in unified cloud-space so overlapping lobes merge with ZERO seams!
    vec4 baseWorld = modelMatrix * vec4(position, 1.0);
    vec3 cloudCoord = (baseWorld.xyz - uNoiseOrigin) / max(120.0, uNoiseScale);
    vec3 p = cloudCoord * 2.6 + vec3(0.0, -uTime * 0.16, 0.0);

    float n = fbm4(p);
    float fine = gyroid(p * 3.1 + vec3(2.4, -uTime * 0.22, 1.1)) * 0.5;
    vNoise = n;
    vDetailNoise = fine;

    vec3 displaced = position + normal * (n * uDisplaceAmp + fine * uDisplaceAmp * 0.35);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vWorldPos = worldPos.xyz;

    // Perturb normals smoothly by FBM derivatives for sculptural cauliflower folds
    vec3 worldN = normalize(normalMatrix * normal);
    vec3 perturb = vec3(
      gyroid(p + vec3(0.25, 0.0, 0.0)) - n,
      gyroid(p + vec3(0.0, 0.25, 0.0)) - n,
      gyroid(p + vec3(0.0, 0.0, 0.25)) - n
    );
    vNormal = normalize(worldN + perturb * 0.22);
    vViewDir = normalize(uCameraLocalPos - worldPos.xyz);

    vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
    // Clamp farZ so 64-76 km stratospheric cloud tops never get sliced by MapLibre's ground frustum
    clipPos.z = min(clipPos.z, clipPos.w * 0.9998);
    gl_Position = clipPos;
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform float uUnderglow;
  uniform float uOpacity;
  uniform vec3 uBaseColor;
  uniform vec3 uHighlightColor;
  uniform vec3 uGlowColor;
  uniform vec3 uCloudOrigin;
  uniform float uCloudTopM;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying vec3 vViewDir;
  varying float vNoise;
  varying float vDetailNoise;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    vec3 sunDir = normalize(vec3(0.56, 0.76, 0.33));

    // Soft wrap-diffuse sunlight + atmospheric sky bounce (fluffy cumulus shading, not shiny plastic)
    float wrapSun = clamp((dot(N, sunDir) + 0.38) / 1.38, 0.0, 1.0);
    float sunLight = pow(wrapSun, 0.85);
    float topHeightGrad = clamp((vWorldPos.y - uCloudOrigin.y) / max(500.0, uCloudTopM), 0.0, 1.0);

    // Sculptural crevice occlusion from multi-octave cloud-space FBM
    float billowAO = smoothstep(-0.85, 0.72, vNoise * 0.82 + vDetailNoise * 0.28);
    vec3 shadowTint = mix(vec3(0.18, 0.22, 0.30), uBaseColor, 0.55 + 0.45 * topHeightGrad);
    vec3 sunlit = mix(uHighlightColor * 0.92, vec3(0.98, 0.95, 0.91), topHeightGrad * 0.45);
    vec3 smoke = mix(shadowTint, sunlit, clamp(sunLight * 0.78 * (0.45 + 0.55 * billowAO) + billowAO * 0.22, 0.0, 1.0));

    // Internal nuclear subsurface glow radiating through crevices and underside of the cap
    float underside = clamp(-N.y * 0.65 + 0.45, 0.0, 1.0);
    float deepCrevice = 1.0 - smoothstep(-0.45, 0.55, vNoise);
    float glowAmt = uUnderglow * (0.3 + 0.95 * underside * (0.45 + 0.55 * deepCrevice));
    vec3 hotCore = mix(uGlowColor, vec3(1.0, 0.84, 0.42), clamp(glowAmt * 0.75, 0.0, 1.0));
    vec3 color = smoke + hotCore * glowAmt * 1.15;

    // Subtle aerial perspective rim blend toward night-horizon sky so silhouettes feel atmospheric
    float ndotv = max(dot(N, V), 0.0);
    float rim = pow(1.0 - ndotv, 2.2);
    color = mix(color, vec3(0.68, 0.74, 0.84), rim * 0.18);

    // Gentle edge softening without breaking depth-buffer cohesion
    float alpha = uOpacity * (0.96 - pow(1.0 - ndotv, 3.6) * 0.28);
    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
  }
`;

const FIREBALL_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCameraLocalPos;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vTurbulence;
  varying float vWorldY;

  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  void main() {
    vec3 p = position * 3.8 + vec3(uTime * 0.7, -uTime * 1.1, uTime * 0.5);
    float n = gyroid(p) * 0.5 + gyroid(p * 2.1) * 0.25;
    vTurbulence = n;
    vec3 displaced = position + normal * (n * 0.045);
    vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
    vWorldY = worldPos.y;
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(uCameraLocalPos - worldPos.xyz);

    vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
    clipPos.z = min(clipPos.z, clipPos.w * 0.9998);
    gl_Position = clipPos;
  }
`;

const FIREBALL_FRAGMENT_SHADER = /* glsl */ `
  uniform float uGlow;
  uniform float uClipBelowGround;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vTurbulence;
  varying float vWorldY;

  void main() {
    if (uClipBelowGround > 0.5 && vWorldY < -10.0) discard;

    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 1.8);

    vec3 coreHot = vec3(1.0, 0.99, 0.92);
    vec3 midFire = vec3(1.0, 0.62, 0.12);
    vec3 outerCool = vec3(0.84, 0.18, 0.04);

    float heat = clamp(uGlow * 1.15 + vTurbulence * 0.18 - fresnel * 0.55, 0.0, 1.0);
    vec3 col = mix(outerCool, midFire, smoothstep(0.05, 0.55, heat));
    col = mix(col, coreHot, smoothstep(0.52, 0.96, heat));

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
  varying float vWorldY;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vWorldY = worldPos.y;
    vViewDir = normalize(uCameraLocalPos - worldPos.xyz);

    vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    clipPos.z = min(clipPos.z, clipPos.w * 0.9998);
    gl_Position = clipPos;
  }
`;

const SHOCKWAVE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  uniform float uGroundBandM;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying float vWorldY;

  void main() {
    if (vWorldY < 0.0) discard;

    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewDir);
    float rim = pow(1.0 - abs(dot(N, V)), 2.2);
    float groundBoost = smoothstep(uGroundBandM, 0.0, vWorldY) * 0.65;
    float alpha = (rim * 0.72 + groundBoost * 0.45 + 0.04) * uOpacity;
    vec3 col = mix(vec3(0.75, 0.92, 1.0), vec3(1.0, 0.95, 0.8), groundBoost);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.88));
  }
`;

const GROUND_PLANE_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Directional cast shadow from mushroom canopy + contact AO at foot of stem
const GROUND_SHADOW_FRAGMENT_SHADER = /* glsl */ `
  uniform float uCapShadowOpacity;
  uniform float uStemShadowOpacity;
  uniform vec2 uCapOffsetUv;
  uniform float uCapRadiusUv;
  uniform float uStemRadiusUv;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;

    // 1. Wide soft cast shadow from the giant mushroom cap shifted away from the sun
    float dCap = length(p - uCapOffsetUv) / max(0.05, uCapRadiusUv);
    float capShadow = exp(-dCap * dCap * 2.15) * uCapShadowOpacity;

    // 2. Grounding contact shadow directly under the stem foot
    float dStem = length(p) / max(0.02, uStemRadiusUv);
    float stemShadow = exp(-dStem * dStem * 2.6) * uStemShadowOpacity;

    float alpha = clamp(max(capShadow, stemShadow) + capShadow * stemShadow * 0.25, 0.0, 0.72);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(vec3(0.015, 0.02, 0.04), alpha);
  }
`;

// Dynamic warm incandescent ground illumination beneath the flash & fireball
const GROUND_LIGHT_FRAGMENT_SHADER = /* glsl */ `
  uniform float uIntensity;
  uniform float uSoftness;
  varying vec2 vUv;

  void main() {
    float r = length(vUv * 2.0 - 1.0);
    if (r > 1.0) discard;

    float falloff = exp(-r * r * mix(4.2, 2.2, uSoftness)) * (1.0 - smoothstep(0.72, 1.0, r));
    vec3 coreCol = vec3(1.0, 0.92, 0.65);
    vec3 midCol = vec3(1.0, 0.52, 0.14);
    vec3 outerCol = vec3(0.75, 0.20, 0.04);

    vec3 col = mix(outerCol, midCol, smoothstep(0.05, 0.45, falloff));
    col = mix(col, coreCol, smoothstep(0.55, 0.95, falloff));
    float alpha = clamp(falloff * uIntensity, 0.0, 0.82);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

const CRATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uOpacity;
  uniform float uEmberGlow;
  varying vec2 vUv;

  void main() {
    float r = length(vUv * 2.0 - 1.0);
    if (r > 1.0) discard;
    float rim = smoothstep(0.55, 0.88, r) * (1.0 - smoothstep(0.88, 1.0, r));
    float core = 1.0 - smoothstep(0.0, 0.72, r);
    vec3 scorch = mix(vec3(0.14, 0.1, 0.08), vec3(0.04, 0.03, 0.03), core);
    vec3 ember = vec3(1.0, 0.42, 0.08) * uEmberGlow * (rim * 1.4 + core * 0.6);
    float alpha = (1.0 - smoothstep(0.78, 1.0, r)) * uOpacity;
    gl_FragColor = vec4(scorch + ember, clamp(alpha, 0.0, 0.94));
  }
`;

// Unified sunlit cloud palette (distinction between airburst & surface is driven by 3D geometry & physics)
const CLOUD_BASE_COLOR = new THREE.Color('#525b6b');
const CLOUD_HIGHLIGHT_COLOR = new THREE.Color('#ece5db');
const CLOUD_GLOW_COLOR = new THREE.Color('#ff7b1a');

// Deterministic pseudo-random helper for organic multi-lobe placement
function seeded(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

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

  private rootGroup: THREE.Group;

  // Ground Integration: Directional Shadow + Fireball Light Pool + Surface Crater
  private groundShadowMesh: THREE.Mesh;
  private groundShadowMat: THREE.ShaderMaterial;
  private groundLightMesh: THREE.Mesh;
  private groundLightMat: THREE.ShaderMaterial;
  private craterMesh: THREE.Mesh;
  private craterMat: THREE.ShaderMaterial;

  // Pre-detonation / Airburst HOB Beacon
  private beaconGroup: THREE.Group;
  private beaconLine: THREE.Line;
  private beaconLineMat: THREE.LineBasicMaterial;
  private beaconSphere: THREE.Mesh;
  private beaconSphereMat: THREE.MeshBasicMaterial;
  private beaconRing: THREE.Mesh;
  private beaconRingMat: THREE.MeshBasicMaterial;

  // Fireball
  private fireballMesh: THREE.Mesh;
  private fireballMat: THREE.ShaderMaterial;

  // Shockwave Full Sphere + Ground Mach Ring
  private shockSphereMesh: THREE.Mesh;
  private shockSphereMat: THREE.ShaderMaterial;
  private shockRingMesh: THREE.Mesh;
  private shockRingMat: THREE.MeshBasicMaterial;

  // Multi-Lobe Volumetric Mushroom Cloud
  private cloudGroup: THREE.Group;
  private cloudCapMat: THREE.ShaderMaterial;
  private cloudStemMat: THREE.ShaderMaterial;
  private baseSurgeMat: THREE.ShaderMaterial;

  private capGroup: THREE.Group;
  private capNormRadiusScale = 1;
  private capNormMinY = 0;
  private capNormHeightScale = 1;
  private stemGroup: THREE.Group;
  private baseSkirtGroup: THREE.Group;
  private baseSurgeGroup: THREE.Group;

  private wilsonRing1: THREE.Mesh;
  private wilsonRing2: THREE.Mesh;
  private wilsonMat: THREE.MeshBasicMaterial;

  private altitudeGroup: THREE.Group;
  private compareGroup: THREE.Group;
  private lastScaleKey = '';

  constructor(initialState: ExplosionThreeState) {
    this.state = initialState;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.rootGroup = new THREE.Group();
    this.scene.add(this.rootGroup);

    // 0A. Ground Cast Shadow & Stem Contact AO
    this.groundShadowMat = new THREE.ShaderMaterial({
      vertexShader: GROUND_PLANE_VERTEX_SHADER,
      fragmentShader: GROUND_SHADOW_FRAGMENT_SHADER,
      uniforms: {
        uCapShadowOpacity: { value: 0 },
        uStemShadowOpacity: { value: 0 },
        uCapOffsetUv: { value: new THREE.Vector2(0, 0) },
        uCapRadiusUv: { value: 0.45 },
        uStemRadiusUv: { value: 0.14 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.groundShadowMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      this.groundShadowMat
    );
    this.groundShadowMesh.rotation.x = -Math.PI / 2;
    this.groundShadowMesh.position.y = 18;
    this.groundShadowMesh.renderOrder = 0;
    this.rootGroup.add(this.groundShadowMesh);

    // 0B. Dynamic Fireball Ground Light Pool
    this.groundLightMat = new THREE.ShaderMaterial({
      vertexShader: GROUND_PLANE_VERTEX_SHADER,
      fragmentShader: GROUND_LIGHT_FRAGMENT_SHADER,
      uniforms: {
        uIntensity: { value: 0 },
        uSoftness: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.groundLightMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      this.groundLightMat
    );
    this.groundLightMesh.rotation.x = -Math.PI / 2;
    this.groundLightMesh.position.y = 28;
    this.groundLightMesh.renderOrder = 2;
    this.rootGroup.add(this.groundLightMesh);

    // 0C. Scorched Ground Crater (Surface bursts only)
    this.craterMat = new THREE.ShaderMaterial({
      vertexShader: GROUND_PLANE_VERTEX_SHADER,
      fragmentShader: CRATER_FRAGMENT_SHADER,
      uniforms: {
        uOpacity: { value: 0 },
        uEmberGlow: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.craterMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.craterMat);
    this.craterMesh.rotation.x = -Math.PI / 2;
    this.craterMesh.position.y = 35;
    this.craterMesh.renderOrder = 1;
    this.rootGroup.add(this.craterMesh);

    // 1. Detonation Height Beacon
    this.beaconGroup = new THREE.Group();
    this.rootGroup.add(this.beaconGroup);

    const lineGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0),
    ]);
    this.beaconLineMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.78,
    });
    this.beaconLine = new THREE.Line(lineGeom, this.beaconLineMat);
    this.beaconGroup.add(this.beaconLine);

    this.beaconSphereMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.95,
    });
    this.beaconSphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 18, 18),
      this.beaconSphereMat
    );
    this.beaconGroup.add(this.beaconSphere);

    this.beaconRingMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    this.beaconRing = new THREE.Mesh(
      new THREE.RingGeometry(0.78, 1.0, 48),
      this.beaconRingMat
    );
    this.beaconRing.rotation.x = -Math.PI / 2;
    this.beaconGroup.add(this.beaconRing);

    // 2. Fireball
    this.fireballMat = new THREE.ShaderMaterial({
      vertexShader: FIREBALL_VERTEX_SHADER,
      fragmentShader: FIREBALL_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uGlow: { value: 1 },
        uClipBelowGround: { value: 0 },
        uCameraLocalPos: { value: new THREE.Vector3(0, 50000, 100000) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.fireballMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 4),
      this.fireballMat
    );
    this.fireballMesh.renderOrder = 4;
    this.rootGroup.add(this.fireballMesh);

    // 3. Shockwave Full Sphere (clipped at y=0) + Ground Mach Ring
    this.shockSphereMat = new THREE.ShaderMaterial({
      vertexShader: SHOCKWAVE_VERTEX_SHADER,
      fragmentShader: SHOCKWAVE_FRAGMENT_SHADER,
      uniforms: {
        uOpacity: { value: 0.6 },
        uGroundBandM: { value: 1200 },
        uCameraLocalPos: { value: new THREE.Vector3(0, 50000, 100000) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.shockSphereMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 56, 36),
      this.shockSphereMat
    );
    this.shockSphereMesh.renderOrder = 5;
    this.rootGroup.add(this.shockSphereMesh);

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
    this.shockRingMesh.position.y = 45;
    this.shockRingMesh.renderOrder = 6;
    this.rootGroup.add(this.shockRingMesh);

    // 4. Multi-Lobe Seamless Volumetric Mushroom Cloud
    this.cloudGroup = new THREE.Group();
    this.rootGroup.add(this.cloudGroup);

    const makeCloudMat = (displaceAmp: number, depthWrite: boolean) =>
      new THREE.ShaderMaterial({
        vertexShader: CLOUD_VERTEX_SHADER,
        fragmentShader: CLOUD_FRAGMENT_SHADER,
        uniforms: {
          uTime: { value: 0 },
          uDisplaceAmp: { value: displaceAmp },
          uUnderglow: { value: 0.5 },
          uOpacity: { value: 0.94 },
          uBaseColor: { value: CLOUD_BASE_COLOR.clone() },
          uHighlightColor: { value: CLOUD_HIGHLIGHT_COLOR.clone() },
          uGlowColor: { value: CLOUD_GLOW_COLOR.clone() },
          uCameraLocalPos: { value: new THREE.Vector3(0, 50000, 100000) },
          uNoiseOrigin: { value: new THREE.Vector3(0, 0, 0) },
          uNoiseScale: { value: 10000 },
          uCloudOrigin: { value: new THREE.Vector3(0, 0, 0) },
          uCloudTopM: { value: 20000 },
        },
        transparent: true,
        depthWrite,
      });

    this.cloudCapMat = makeCloudMat(0.145, true);
    this.cloudStemMat = makeCloudMat(0.12, true);
    this.baseSurgeMat = makeCloudMat(0.16, false);

    // Shared puff geometry reused across all cauliflower lobes (fast GPU instancing footprint)
    const puffGeom = new THREE.IcosahedronGeometry(1, 3);

    // 4A. Sculpted Multi-Lobe Mushroom Cap (normalized unit space: radius ~1.0, height 0..1.0)
    this.capGroup = new THREE.Group();
    this.cloudGroup.add(this.capGroup);

    // Inner solid core prevents any tiny gaps between outer cauliflower lobes
    const corePuff = new THREE.Mesh(puffGeom, this.cloudCapMat);
    corePuff.position.set(0, 0.46, 0);
    corePuff.scale.set(0.68, 0.34, 0.68);
    this.capGroup.add(corePuff);

    // Lower toroidal vortex roll (12 organic billowing lobes)
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2 + (seeded(i * 3) - 0.5) * 0.16;
      const rDist = 0.56 + (seeded(i * 7 + 1) - 0.5) * 0.12;
      const yPos = 0.27 + (seeded(i * 11 + 2) - 0.5) * 0.08;
      const lobeW = 0.34 + seeded(i * 13 + 3) * 0.12;
      const lobeH = 0.26 + seeded(i * 17 + 4) * 0.09;
      const lobe = new THREE.Mesh(puffGeom, this.cloudCapMat);
      lobe.position.set(Math.cos(angle) * rDist, yPos, Math.sin(angle) * rDist);
      lobe.scale.set(lobeW, lobeH, lobeW * (0.9 + seeded(i * 19) * 0.2));
      this.capGroup.add(lobe);
    }

    // Mid-upper stratospheric anvil ring (10 wider spreading lobes)
    for (let i = 0; i < 10; i++) {
      const angle = ((i + 0.5) / 10) * Math.PI * 2 + (seeded(i * 23) - 0.5) * 0.18;
      const rDist = 0.62 + (seeded(i * 29 + 5) - 0.5) * 0.14;
      const yPos = 0.52 + (seeded(i * 31 + 6) - 0.5) * 0.08;
      const lobeW = 0.38 + seeded(i * 37 + 7) * 0.12;
      const lobeH = 0.23 + seeded(i * 41 + 8) * 0.08;
      const lobe = new THREE.Mesh(puffGeom, this.cloudCapMat);
      lobe.position.set(Math.cos(angle) * rDist, yPos, Math.sin(angle) * rDist);
      lobe.scale.set(lobeW, lobeH, lobeW * (0.92 + seeded(i * 43) * 0.16));
      this.capGroup.add(lobe);
    }

    // Boiling convective summit crown (5 central domes reaching y = 1.0)
    const crownCenter = new THREE.Mesh(puffGeom, this.cloudCapMat);
    crownCenter.position.set(0, 0.72, 0);
    crownCenter.scale.set(0.46, 0.28, 0.46);
    this.capGroup.add(crownCenter);

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + 0.4;
      const lobe = new THREE.Mesh(puffGeom, this.cloudCapMat);
      lobe.position.set(Math.cos(angle) * 0.28, 0.68 + seeded(i * 53) * 0.06, Math.sin(angle) * 0.28);
      lobe.scale.set(0.36, 0.25, 0.36);
      this.capGroup.add(lobe);
    }

    // Calibrate exact unit bounding box of capGroup so 3D rendered diameter & height match physics 1:1
    this.capGroup.updateMatrixWorld(true);
    const unitCapBox = new THREE.Box3().setFromObject(this.capGroup);
    const unitMeanRadius =
      ((unitCapBox.max.x - unitCapBox.min.x) + (unitCapBox.max.z - unitCapBox.min.z)) * 0.25;
    const unitHeight = Math.max(0.1, unitCapBox.max.y - unitCapBox.min.y);
    this.capNormRadiusScale = unitMeanRadius > 0 ? 1 / unitMeanRadius : 1;
    this.capNormMinY = unitCapBox.min.y;
    this.capNormHeightScale = 1 / unitHeight;

    // 4B. Organic Turbulent Stem Assembly (normalized unit height 0..1, radius ~1)
    this.stemGroup = new THREE.Group();
    this.cloudGroup.add(this.stemGroup);

    const stemPoints: THREE.Vector2[] = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      const bottomFlare = Math.exp(-t * 8.5) * 1.1;
      const midCollar = Math.sin(t * Math.PI * 5) * 0.055;
      const upperSwell = Math.sin(Math.pow(t, 2.2) * Math.PI) * 0.15;
      const topRound = t > 0.88 ? Math.cos(((t - 0.88) / 0.12) * Math.PI * 0.5) : 1.0;
      const r = Math.max(0.02, (0.72 + bottomFlare + upperSwell + midCollar) * topRound);
      stemPoints.push(new THREE.Vector2(r, t));
    }
    const stemCore = new THREE.Mesh(new THREE.LatheGeometry(stemPoints, 36), this.cloudStemMat);
    this.stemGroup.add(stemCore);

    // 7 billowing smoke puffs spiraling up the stem trunk so it reads as turbulent rising smoke
    for (let i = 0; i < 7; i++) {
      const frac = 0.14 + (i / 6) * 0.68;
      const angle = i * 2.399; // golden angle spiral
      const puff = new THREE.Mesh(puffGeom, this.cloudStemMat);
      puff.position.set(Math.cos(angle) * 0.32, frac, Math.sin(angle) * 0.32);
      const r = 0.62 + seeded(i * 61) * 0.22;
      puff.scale.set(r, 0.11 + seeded(i * 67) * 0.04, r);
      this.stemGroup.add(puff);
    }

    // 4C. Ground Suction Foot Collar (8 low billowing puffs hugging the stem foot)
    this.baseSkirtGroup = new THREE.Group();
    this.cloudGroup.add(this.baseSkirtGroup);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2 + seeded(i * 71) * 0.2;
      const puff = new THREE.Mesh(puffGeom, this.cloudStemMat);
      puff.position.set(Math.cos(angle) * 0.72, 0.35, Math.sin(angle) * 0.72);
      const s = 0.48 + seeded(i * 73) * 0.18;
      puff.scale.set(s, 0.45, s);
      this.baseSkirtGroup.add(puff);
    }

    // 4D. Rolling Multi-Puff Base Surge (Surface bursts ONLY — 12 expanding rolling lobes)
    this.baseSurgeGroup = new THREE.Group();
    this.cloudGroup.add(this.baseSurgeGroup);
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2 + seeded(i * 79) * 0.18;
      const puff = new THREE.Mesh(puffGeom, this.baseSurgeMat);
      const dist = 0.82 + (seeded(i * 83) - 0.5) * 0.14;
      puff.position.set(Math.cos(angle) * dist, 0.35, Math.sin(angle) * dist);
      const w = 0.32 + seeded(i * 89) * 0.12;
      puff.scale.set(w, 0.52 + seeded(i * 97) * 0.15, w);
      this.baseSurgeGroup.add(puff);
    }

    // 4E. Wilson Condensation Rings around upper stem
    this.wilsonMat = new THREE.MeshBasicMaterial({
      color: 0xf1f5f9,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wilsonGeom = new THREE.TorusGeometry(1, 0.12, 14, 48);
    wilsonGeom.rotateX(Math.PI / 2);
    this.wilsonRing1 = new THREE.Mesh(wilsonGeom, this.wilsonMat);
    this.wilsonRing2 = new THREE.Mesh(wilsonGeom, this.wilsonMat);
    this.cloudGroup.add(this.wilsonRing1);
    this.cloudGroup.add(this.wilsonRing2);

    // Deterministic draw order: ground shadow(0) -> crater(1) -> ground light(2) -> cloud(3) -> fireball(4) -> shock(5/6)
    this.cloudGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.renderOrder = 3;
      }
    });

    // 5. Vertical Altitude Scale Group
    this.altitudeGroup = new THREE.Group();
    this.rootGroup.add(this.altitudeGroup);

    // 6. Comparison Ghost Cloud Group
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

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.15, 1, 20, 4, true),
      ghostMat
    );
    stem.name = 'compare-stem';
    stem.position.y = 0.5;

    const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 14), ghostMat);
    cap.name = 'compare-cap';

    const capFill = new THREE.Mesh(new THREE.SphereGeometry(0.98, 24, 14), ghostSolidMat);
    capFill.name = 'compare-cap-fill';

    this.compareGroup.add(stem, cap, capFill);
  }

  private rebuildAltitudeScale(topMeters: number, offsetX: number, hobMeters: number) {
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

    const maxH = Math.max(topMeters * 1.05, hobMeters * 1.25, 12000);
    const tickWidth = Math.max(offsetX * 0.22, 1200);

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

    const marks: Array<{ h: number; color: number; wide?: boolean; toCenter?: boolean }> = [
      { h: 8849, color: 0x10b981, wide: true }, // Everest
      { h: 11000, color: 0x38bdf8 }, // Airliner
      { h: 20000, color: 0x64748b },
      { h: 40000, color: 0x64748b },
      { h: 60000, color: 0x64748b },
      { h: topMeters, color: 0xf59e0b, wide: true, toCenter: true }, // Cloud summit
    ];

    if (hobMeters >= 150) {
      marks.push({ h: hobMeters, color: 0xfef08a, wide: true, toCenter: true });
    }

    for (const m of marks) {
      if (m.h > maxH * 1.02) continue;
      const startX = m.toCenter ? 0 : offsetX - (m.wide ? tickWidth * 1.25 : tickWidth * 0.7);
      const endX = offsetX + tickWidth * 0.55;
      const lineGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(startX, m.h, 0),
        new THREE.Vector3(endX, m.h, 0),
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color: m.color,
        transparent: true,
        opacity: m.toCenter ? 0.85 : 0.7,
      });
      this.altitudeGroup.add(new THREE.Line(lineGeom, lineMat));

      const dotRadius = Math.max(maxH * 0.014, 160);
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(dotRadius, 12, 12),
        new THREE.MeshBasicMaterial({ color: m.color })
      );
      dot.position.set(offsetX, m.h, 0);
      this.altitudeGroup.add(dot);
    }
  }

  public updateState(next: ExplosionThreeState) {
    this.state = next;
    this.syncMeshes();
    this.map?.triggerRepaint();
  }

  private syncMeshes() {
    const { effects, snapshot, layers, compareEffects } = this.state;
    const hobM = effects.effectiveHobM;
    const s = snapshot.surfaceContactFactor;

    // 1. Detonation Point & HOB Beacon
    const showBeacon =
      layers.cloud3d && (snapshot.timeSec <= 0 || (hobM > 0 && snapshot.timeSec < 18));
    this.beaconGroup.visible = showBeacon;
    if (showBeacon) {
      const markerRadius = Math.max(140, effects.fireballRadiusKm * 1000 * 0.14);
      const isAir = hobM > 0;
      const beaconFade =
        snapshot.timeSec <= 0 ? 1.0 : Math.max(0.15, 1 - snapshot.timeSec / 18);

      this.beaconLine.visible = isAir;
      this.beaconLine.scale.set(1, Math.max(1, hobM), 1);
      this.beaconLineMat.opacity = 0.78 * beaconFade;

      this.beaconSphere.position.set(0, Math.max(60, hobM), 0);
      this.beaconSphere.scale.setScalar(markerRadius * 0.52);
      this.beaconSphereMat.color.setHex(isAir ? 0xfef08a : 0xc084fc);
      this.beaconSphereMat.opacity = 0.95 * beaconFade;

      this.beaconRing.position.set(0, Math.max(45, hobM), 0);
      this.beaconRing.scale.setScalar(markerRadius * 1.85);
      this.beaconRingMat.color.setHex(isAir ? 0xf59e0b : 0xa855f7);
      this.beaconRingMat.opacity = 0.8 * beaconFade;
    }

    // 2. Scorched Ground Crater (Surface bursts only)
    const showCrater =
      layers.cloud3d && snapshot.craterOpacity > 0.02 && snapshot.craterRadiusKm > 0;
    this.craterMesh.visible = showCrater;
    if (showCrater) {
      const crM = snapshot.craterRadiusKm * 1000;
      this.craterMesh.scale.set(crM, crM, 1);
      this.craterMat.uniforms.uOpacity.value = snapshot.craterOpacity * 0.92;
      this.craterMat.uniforms.uEmberGlow.value = snapshot.fireballGlow * 0.95;
    }

    // 3. Fireball + Dynamic Ground Illumination Pool
    const showFireball =
      layers.cloud3d && snapshot.fireballGlow > 0.02 && snapshot.fireballRadiusKm > 0;
    this.fireballMesh.visible = showFireball;
    if (showFireball) {
      const rM = Math.max(50, snapshot.fireballRadiusKm * 1000);
      const isSurfaceStyle = s > 0.55;
      const altM = isSurfaceStyle
        ? Math.max(0, snapshot.fireballCenterAltKm * 1000)
        : Math.max(rM * 0.45, snapshot.fireballCenterAltKm * 1000);
      this.fireballMesh.position.set(0, altM, 0);
      const yScale = isSurfaceStyle ? rM * 0.86 : rM;
      this.fireballMesh.scale.set(rM, yScale, rM);
      this.fireballMat.uniforms.uGlow.value = snapshot.fireballGlow;
      this.fireballMat.uniforms.uClipBelowGround.value = isSurfaceStyle ? 1.0 : 0.0;
    }

    const initialBurstFlash =
      snapshot.timeSec > 0 && snapshot.timeSec < 1.2
        ? Math.exp(-snapshot.timeSec / 0.28)
        : 0;
    const groundGlowIntensity =
      snapshot.timeSec > 0
        ? Math.min(
            0.95,
            initialBurstFlash * 0.85 +
              snapshot.flashIntensity * 0.45 +
              snapshot.fireballGlow * 0.52 +
              snapshot.cloudUnderglow * 0.2
          )
        : 0;
    this.groundLightMesh.visible = layers.cloud3d && groundGlowIntensity > 0.02;
    if (this.groundLightMesh.visible) {
      const fbM = Math.max(200, snapshot.fireballRadiusKm * 1000);
      // Airburst shines a broader, softer diffused halo down from altitude; localized to epicenter (never full-screen)
      const flashSpread = 1 + initialBurstFlash * 1.6;
      const lightRadiusM =
        Math.max(
          effects.thermalRadiusKm * 1000 * 0.45 * initialBurstFlash,
          fbM * (3.2 + (1 - s) * 1.4),
          hobM * 2.4
        ) * flashSpread;
      this.groundLightMesh.scale.set(lightRadiusM, lightRadiusM, 1);
      this.groundLightMat.uniforms.uIntensity.value = groundGlowIntensity;
      this.groundLightMat.uniforms.uSoftness.value = 1 - s * 0.65;
    }

    // 4. Shockwave Full Sphere (clipped at y=0) + Ground Mach Ring
    const showShock =
      layers.shockwave3d && snapshot.shockwaveVisible && snapshot.shockwaveOpacity > 0.02;
    this.shockSphereMesh.visible = showShock;
    this.shockRingMesh.visible = showShock && snapshot.groundMachRingRadiusKm > 0.05;
    if (showShock) {
      const rM = snapshot.shockwaveRadiusKm * 1000;
      const centerYM = snapshot.shockCenterAltKm * 1000;
      const vertRadiusM = Math.min(rM, 26000 + rM * 0.22);
      this.shockSphereMesh.position.set(0, centerYM, 0);
      this.shockSphereMesh.scale.set(rM, vertRadiusM, rM);
      this.shockSphereMat.uniforms.uOpacity.value = snapshot.shockwaveOpacity * 0.74;
      this.shockSphereMat.uniforms.uGroundBandM.value = Math.max(450, rM * 0.16);

      if (snapshot.groundMachRingRadiusKm > 0.05) {
        const groundRM = snapshot.groundMachRingRadiusKm * 1000;
        this.shockRingMesh.scale.set(groundRM, groundRM, 1);
        this.shockRingMat.opacity = snapshot.shockwaveOpacity * 0.9;
      }
    }

    // 5. Multi-Lobe Seamless Volumetric Mushroom Cloud + Ground Shadow
    const showCloud = layers.cloud3d && snapshot.cloudProgress > 0.015;
    this.cloudGroup.visible = showCloud;
    this.groundShadowMesh.visible = showCloud;

    if (showCloud) {
      const topM = Math.max(250, snapshot.cloudTopKm * 1000);
      const capRadiusM = Math.max(140, snapshot.cloudCapRadiusKm * 1000);
      const stemRadiusM = Math.max(60, snapshot.cloudStemRadiusKm * 1000);
      const rawCapHeightM = Math.max(140, (snapshot.cloudTopKm - snapshot.cloudBaseKm) * 1000);
      const capHeightM = Math.min(rawCapHeightM, capRadiusM * 1.05, topM * 0.72);
      const baseM = Math.max(40, topM - capHeightM);

      const cloudFadeIn = Math.min(1, snapshot.cloudProgress * 6.5);

      // Update unified cloud-space FBM coordinates so all lobes share one continuous volumetric field
      const capCenterY = baseM + capHeightM * 0.45;
      const capNoiseScale = Math.max(350, capRadiusM * 0.85);
      this.cloudCapMat.uniforms.uNoiseOrigin.value.set(0, capCenterY, 0);
      this.cloudCapMat.uniforms.uNoiseScale.value = capNoiseScale;
      this.cloudCapMat.uniforms.uCloudOrigin.value.set(0, baseM, 0);
      this.cloudCapMat.uniforms.uCloudTopM.value = capHeightM;
      this.cloudCapMat.uniforms.uUnderglow.value = snapshot.cloudUnderglow;
      this.cloudCapMat.uniforms.uOpacity.value = cloudFadeIn * 0.95;

      const stemNoiseScale = Math.max(250, Math.min(capRadiusM * 0.55, stemRadiusM * 2.2));
      this.cloudStemMat.uniforms.uNoiseOrigin.value.set(0, 0, 0);
      this.cloudStemMat.uniforms.uNoiseScale.value = stemNoiseScale;
      this.cloudStemMat.uniforms.uCloudOrigin.value.set(0, 0, 0);
      this.cloudStemMat.uniforms.uCloudTopM.value = Math.max(500, topM);
      this.cloudStemMat.uniforms.uUnderglow.value =
        snapshot.cloudUnderglow * (0.45 + 0.55 * s);

      // Position & scale the multi-lobe cap assembly with calibrated 1:1 real-meter bounding box
      const capScaleXZ = capRadiusM * this.capNormRadiusScale;
      const capScaleY = capHeightM * this.capNormHeightScale;
      this.capGroup.position.set(0, baseM - this.capNormMinY * capScaleY, 0);
      this.capGroup.scale.set(capScaleXZ, capScaleY, capScaleXZ);

      // Position & scale the turbulent stem assembly
      const stemConnect = snapshot.stemConnectProgress;
      const stemTopM = baseM + capHeightM * 0.42;
      let currentStemTopM = 0;
      this.stemGroup.visible = stemConnect > 0.04;
      if (this.stemGroup.visible) {
        if (s > 0.5) {
          const rootEmbedM = Math.min(350, stemTopM * 0.06);
          currentStemTopM = stemTopM;
          this.stemGroup.position.set(0, -rootEmbedM, 0);
          this.stemGroup.scale.set(stemRadiusM, stemTopM + rootEmbedM, stemRadiusM);
          this.cloudStemMat.uniforms.uOpacity.value = cloudFadeIn * 0.95;
        } else {
          const stemHeightM = Math.max(100, stemTopM * stemConnect);
          const rootEmbedM = Math.min(200, stemHeightM * 0.05);
          currentStemTopM = stemHeightM;
          this.stemGroup.position.set(0, -rootEmbedM, 0);
          this.stemGroup.scale.set(stemRadiusM, stemHeightM + rootEmbedM, stemRadiusM);
          this.cloudStemMat.uniforms.uOpacity.value =
            cloudFadeIn * (0.42 + stemConnect * 0.5);
        }
      }

      // Ground suction collar puffs around stem foot
      this.baseSkirtGroup.visible = (s > 0.25 || stemConnect > 0.35) && cloudFadeIn > 0.15;
      if (this.baseSkirtGroup.visible) {
        const skirtR = stemRadiusM * (1.28 + s * 0.22);
        const skirtH = Math.min(stemRadiusM * 0.42, baseM * 0.32);
        this.baseSkirtGroup.position.set(0, 0, 0);
        this.baseSkirtGroup.scale.set(skirtR, skirtH, skirtR);
      }

      // Rolling Multi-Puff Base Surge (Surface bursts ONLY)
      const showSurge = snapshot.baseSurgeOpacity > 0.03 && snapshot.baseSurgeRadiusKm > 0;
      this.baseSurgeGroup.visible = showSurge;
      if (showSurge) {
        const surgeRM = snapshot.baseSurgeRadiusKm * 1000;
        const surgeH = Math.max(
          110,
          Math.min(surgeRM * 0.16, baseM * 0.32, capRadiusM * 0.26)
        );
        this.baseSurgeGroup.position.set(0, 0, 0);
        this.baseSurgeGroup.scale.set(surgeRM, surgeH, surgeRM);
        this.baseSurgeMat.uniforms.uNoiseOrigin.value.set(0, 0, 0);
        this.baseSurgeMat.uniforms.uNoiseScale.value = Math.max(300, surgeRM * 0.65);
        this.baseSurgeMat.uniforms.uCloudOrigin.value.set(0, 0, 0);
        this.baseSurgeMat.uniforms.uCloudTopM.value = Math.max(300, surgeH * 2.2);
        this.baseSurgeMat.uniforms.uOpacity.value = snapshot.baseSurgeOpacity * 0.8;
        this.baseSurgeMat.uniforms.uUnderglow.value = snapshot.cloudUnderglow * 0.45;
      }

      // Wilson condensation rings (only visible once the rising stem has reached each ring's altitude)
      const wilsonAlpha =
        Math.sin(Math.min(1, snapshot.cloudProgress * 2.1) * Math.PI) * (0.4 - s * 0.18);
      const ring1Y = baseM * 0.62;
      const ring2Y = baseM * 0.84;
      this.wilsonRing1.visible = wilsonAlpha > 0.02 && currentStemTopM >= ring1Y * 0.95;
      this.wilsonRing2.visible =
        wilsonAlpha > 0.02 && effects.yieldKt >= 100 && currentStemTopM >= ring2Y * 0.95;
      this.wilsonMat.opacity = wilsonAlpha;
      this.wilsonRing1.position.set(0, ring1Y, 0);
      this.wilsonRing1.scale.set(capRadiusM * 0.56, stemRadiusM * 0.34, capRadiusM * 0.56);
      this.wilsonRing2.position.set(0, ring2Y, 0);
      this.wilsonRing2.scale.set(capRadiusM * 0.72, stemRadiusM * 0.28, capRadiusM * 0.72);

      // Ground Directional Cast Shadow + Stem Contact AO (anchors the 3D cloud into the map!)
      // Sun comes from (+0.56, +0.76, +0.33) -> shadow projects softly toward (-X, -Z)
      const shadowShiftDist = Math.min(capRadiusM * 0.72, capCenterY * 0.34);
      const shadowShiftX = -shadowShiftDist * 0.86;
      const shadowShiftZ = -shadowShiftDist * 0.51;
      const shadowPlaneHalf = Math.max(
        capRadiusM * 2.3 + shadowShiftDist,
        stemRadiusM * 3.5,
        800
      );
      this.groundShadowMesh.scale.set(shadowPlaneHalf, shadowPlaneHalf, 1);
      // Note PlaneGeometry rotated -PI/2 around X maps local +Y to -Z (North) -> negate Z for UV offset
      this.groundShadowMat.uniforms.uCapOffsetUv.value.set(
        shadowShiftX / shadowPlaneHalf,
        -shadowShiftZ / shadowPlaneHalf
      );
      this.groundShadowMat.uniforms.uCapRadiusUv.value =
        (capRadiusM * 1.18) / shadowPlaneHalf;
      this.groundShadowMat.uniforms.uStemRadiusUv.value =
        (stemRadiusM * (2.2 + s * 0.8)) / shadowPlaneHalf;
      // Shadow fades in smoothly as fireball cools into dense sunlit cloud
      const shadowDensity = cloudFadeIn * (1.0 - snapshot.fireballGlow * 0.55);
      this.groundShadowMat.uniforms.uCapShadowOpacity.value = shadowDensity * 0.52;
      this.groundShadowMat.uniforms.uStemShadowOpacity.value =
        shadowDensity * (0.28 + stemConnect * 0.36);
    }

    // 6. Vertical Altitude Scale Pillar
    this.altitudeGroup.visible = layers.altitudeScale && layers.cloud3d;
    if (this.altitudeGroup.visible) {
      const targetTopM = Math.max(snapshot.cloudTopKm * 1000, effects.cloud.topKm * 1000);
      const offsetX = Math.max(
        effects.cloud.capRadiusKm * 1000 * 1.18,
        effects.fireballRadiusKm * 1000 * 1.6,
        2500
      );
      const key = `${Math.round(targetTopM / 200)}_${Math.round(offsetX / 200)}_${Math.round(hobM / 100)}`;
      if (key !== this.lastScaleKey) {
        this.lastScaleKey = key;
        this.rebuildAltitudeScale(targetTopM, offsetX, hobM);
      }
    }

    // 7. Comparison Ghost Cloud
    this.compareGroup.visible = Boolean(
      compareEffects && layers.cloud3d && snapshot.timeSec > 0
    );
    if (this.compareGroup.visible && compareEffects) {
      const cTopM = compareEffects.cloud.topKm * 1000;
      const cBaseM = compareEffects.cloud.baseKm * 1000;
      const cCapRM = compareEffects.cloud.capRadiusKm * 1000;
      const cStemRM = compareEffects.cloud.stemRadiusKm * 1000;
      const cCapH = Math.max(200, cTopM - cBaseM);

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
    this.cloudCapMat.uniforms.uTime.value = this.animTimeSec;
    this.cloudStemMat.uniforms.uTime.value = this.animTimeSec;
    this.baseSurgeMat.uniforms.uTime.value = this.animTimeSec;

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

    this.invMvpMatrix.copy(mvp).invert();
    this.eyeVec.set(0, 0, 1, 0).applyMatrix4(this.invMvpMatrix);
    if (Math.abs(this.eyeVec.w) > 1e-9) {
      const lx = this.eyeVec.x / this.eyeVec.w;
      const ly = this.eyeVec.y / this.eyeVec.w;
      const lz = this.eyeVec.z / this.eyeVec.w;
      this.fireballMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
      this.shockSphereMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
      this.cloudCapMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
      this.cloudStemMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
      this.baseSurgeMat.uniforms.uCameraLocalPos.value.set(lx, ly, lz);
    }

    this.camera.projectionMatrix.copy(mvp);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // Keep continuous 60 FPS repaints only while playback is active
    if (this.state.isPlaying && (this.fireballMesh.visible || this.cloudGroup.visible)) {
      this.map.triggerRepaint();
    }
  }
}
