import { execFileSync } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const esbuildBin = resolve(rootDir, 'node_modules/.bin/esbuild');
const cacheDir = resolve(rootDir, 'node_modules/.cache/verify');
mkdirSync(cacheDir, { recursive: true });

// Minimal stub for maplibre-gl (ExplosionThreeLayer only calls MercatorCoordinate in render())
const stubMaplibre = resolve(cacheDir, 'maplibre-stub.mjs');
writeFileSync(stubMaplibre, 'export default {};\n');

const tmpModel = resolve(cacheDir, 'nuclearModel.mjs');
const tmpPresets = resolve(cacheDir, 'presets.mjs');
const tmpThreeLayer = resolve(cacheDir, 'threeLayer.mjs');

execFileSync(esbuildBin, [
  resolve(rootDir, 'src/physics/nuclearModel.ts'),
  '--bundle',
  '--format=esm',
  `--outfile=${tmpModel}`,
], { stdio: 'pipe' });
execFileSync(esbuildBin, [
  resolve(rootDir, 'src/data/presets.ts'),
  '--bundle',
  '--format=esm',
  `--outfile=${tmpPresets}`,
], { stdio: 'pipe' });
execFileSync(esbuildBin, [
  resolve(rootDir, 'src/map/ExplosionThreeLayer.ts'),
  '--bundle',
  '--format=esm',
  '--external:three',
  `--alias:maplibre-gl=${stubMaplibre}`,
  `--outfile=${tmpThreeLayer}`,
], { stdio: 'pipe' });

const model = await import(pathToFileURL(tmpModel).href);
const { DEVICE_PRESETS, LOCATION_PRESETS } = await import(pathToFileURL(tmpPresets).href);
const { ExplosionThreeLayer } = await import(pathToFileURL(tmpThreeLayer).href);

const results = [];
function check(group, name, actual, expectedRange, unit = '') {
  const [min, max] = expectedRange;
  const ok = actual >= min && actual <= max;
  results.push({ group, name, actual, min, max, unit, ok });
}

function fmt(val, digits = 2) {
  return Number.isFinite(val) ? val.toFixed(digits) : String(val);
}

// ============================================================================
// 1. SCIENTIFIC PHYSICS CALIBRATION (Glasstone & Dolan / Historical Ground Truth)
// ============================================================================
const benchmarks = [
  {
    label: 'Хиросима (15 кт, 600 м)',
    params: {
      presetId: 'hiroshima',
      yieldKt: 15,
      burstType: 'airburst',
      heightOfBurstM: 600,
      epicenter: { lng: 132.4547, lat: 34.3947 },
      windSpeedKmh: 25,
      windDirectionDeg: 90,
    },
    ranges: {
      fireballDiamKm: [0.28, 0.42],
      r5psiKm: [1.45, 1.95],
      thermalKm: [1.7, 2.3],
      r1psiKm: [3.8, 5.2],
      cloudTopKm: [10.5, 12.5],
      cloudCapDiamKm: [4.5, 7.5],
    },
  },
  {
    label: 'Эталон 1 Мт (1000 кт, 2400 м — Гл.&Долан)',
    params: {
      presetId: null,
      yieldKt: 1000,
      burstType: 'airburst',
      heightOfBurstM: 2400,
      epicenter: { lng: 55, lat: 50 },
      windSpeedKmh: 25,
      windDirectionDeg: 90,
    },
    ranges: {
      fireballDiamKm: [1.5, 2.1],
      r5psiKm: [6.0, 7.5],
      thermalKm: [10.0, 13.0],
      r1psiKm: [16.0, 20.5],
      cloudTopKm: [20.0, 23.0],
      cloudCapDiamKm: [20.0, 28.0],
    },
  },
  {
    label: 'Castle Bravo (15 Мт, наземный 0 м)',
    params: {
      presetId: 'castle-bravo',
      yieldKt: 15000,
      burstType: 'surface',
      heightOfBurstM: 0,
      epicenter: { lng: 165.2719, lat: 11.6972 },
      windSpeedKmh: 35,
      windDirectionDeg: 90,
    },
    ranges: {
      fireballDiamKm: [6.0, 7.5],
      craterDiamKm: [1.6, 2.4], // Documented Bikini crater diameter ~2.0 km
      r5psiKm: [10.5, 13.0],
      thermalKm: [22.0, 32.0],
      cloudTopKm: [38.0, 42.0],
      cloudCapDiamKm: [65.0, 100.0],
    },
  },
  {
    label: 'Царь-бомба (50 Мт, 4000 м)',
    params: {
      presetId: 'tsar-50',
      yieldKt: 50000,
      burstType: 'airburst',
      heightOfBurstM: 4000,
      epicenter: { lng: 54.9817, lat: 73.8072 },
      windSpeedKmh: 35,
      windDirectionDeg: 115,
    },
    ranges: {
      fireballDiamKm: [7.8, 9.2],
      r5psiKm: [20.0, 26.0],
      thermalKm: [48.0, 65.0],
      r1psiKm: [52.0, 72.0],
      cloudTopKm: [62.0, 67.0],
      cloudCapDiamKm: [88.0, 102.0],
    },
  },
];

for (const b of benchmarks) {
  const eff = model.computeBlastEffects(b.params);
  const snap600 = model.computeTimeSnapshot(eff, b.params, 600);
  check('1. Физика', `${b.label} — Огненный шар Ø`, eff.fireballRadiusKm * 2, b.ranges.fireballDiamKm, 'км');
  check('1. Физика', `${b.label} — Ударная волна 5 psi R`, eff.moderateBlastRadiusKm, b.ranges.r5psiKm, 'км');
  check('1. Физика', `${b.label} — Тепло 3-й ст. R`, eff.thermalRadiusKm, b.ranges.thermalKm, 'км');
  if (b.ranges.r1psiKm) {
    check('1. Физика', `${b.label} — Выбитые стёкла 1 psi R`, eff.lightBlastRadiusKm, b.ranges.r1psiKm, 'км');
  }
  check('1. Физика', `${b.label} — Высота облака`, eff.cloud.topKm, b.ranges.cloudTopKm, 'км');
  check('1. Физика', `${b.label} — Диаметр шляпки`, eff.cloud.capRadiusKm * 2, b.ranges.cloudCapDiamKm, 'км');
  if (b.ranges.craterDiamKm) {
    check('1. Физика', `${b.label} — Диаметр кратера`, snap600.craterRadiusKm * 2, b.ranges.craterDiamKm, 'км');
  }
}

// ============================================================================
// 2. SPHERICAL GEODESY ACCURACY ACROSS LATITUDES (0°, 11.7°, 34.4°, 73.8°N)
// ============================================================================
for (const [locName, center] of [
  ['Экватор (0°)', { lng: 0, lat: 0 }],
  ['Атолл Бикини (11.7°N)', { lng: 165.2719, lat: 11.6972 }],
  ['Хиросима (34.4°N)', { lng: 132.4547, lat: 34.3947 }],
  ['Новая Земля (73.8°N)', { lng: 54.9817, lat: 73.8072 }],
]) {
  let maxErrPct = 0;
  for (const rKm of [0.5, 5, 25, 70]) {
    const ring = model.createGeodesicCircleRing(center, rKm, 96);
    for (const [lng, lat] of ring) {
      const d = model.haversineDistanceKm(center, { lng, lat });
      const errPct = (Math.abs(d - rKm) / rKm) * 100;
      if (errPct > maxErrPct) maxErrPct = errPct;
    }
  }
  check('2. Геодезия', `${locName} — макс. ошибка радиуса круга`, maxErrPct, [0, 0.05], '%');
}

// ============================================================================
// 3. TIMELINE / INSPECTOR / GEOMETRY INVARIANTS
// ============================================================================
const tsarParams = benchmarks[3].params;
const tsarEff = model.computeBlastEffects(tsarParams);
let maxShockSyncErrPct = 0;
for (const distKm of [2, 10, 25, 55, 120]) {
  const tArr = model.computeShockArrivalSec(distKm, tsarEff);
  const rAtT = model.computeShockRadiusAtTimeKm(tArr, tsarEff);
  const errPct = (Math.abs(rAtT - distKm) / distKm) * 100;
  if (errPct > maxShockSyncErrPct) maxShockSyncErrPct = errPct;
}
check('3. Согласованность', 'Инспектор t(r) vs Таймлайн R(t) макс. расхождение', maxShockSyncErrPct, [0, 0.5], '%');

// Verify all presets at T=0 and T=600
for (const preset of DEVICE_PRESETS) {
  const loc = LOCATION_PRESETS.find((l) => l.id === preset.defaultLocationId) || LOCATION_PRESETS[0];
  const params = {
    presetId: preset.id,
    yieldKt: preset.yieldKt,
    burstType: preset.burstType,
    heightOfBurstM: preset.heightOfBurstM,
    epicenter: loc.coords,
    windSpeedKmh: 35,
    windDirectionDeg: 115,
  };
  const eff = model.computeBlastEffects(params);
  const s0 = model.computeTimeSnapshot(eff, params, 0);
  const s180 = model.computeTimeSnapshot(eff, params, 180);
  const s600 = model.computeTimeSnapshot(eff, params, 600);
  const capAspect = (s600.cloudCapRadiusKm * 2) / Math.max(0.01, s600.cloudTopKm - s600.cloudBaseKm);

  check('3. Согласованность', `${preset.shortName} — T=0 чистый старт`, s0.cloudProgress + s0.fireballRadiusKm, [0, 0], '');
  check('3. Согласованность', `${preset.shortName} — смыкание ножки к 3 мин`, s180.stemConnectProgress, [0.95, 1.0], '');
  check('3. Согласованность', `${preset.shortName} — пропорция шляпки (Ø/H)`, capAspect, [1.6, 4.3], '×');
}

// ============================================================================
// 4. REAL 3D THREE.JS MESH BOUNDING-BOX AUDIT (ACTUAL PRODUCTION LAYER!)
// ============================================================================
const defaultLayers = {
  fireball: true,
  heavyBlast: true,
  moderateBlast: true,
  thermal: true,
  lightBlast: true,
  fallout: true,
  cloud3d: true,
  altitudeScale: true,
  shockwave3d: true,
  terrain3d: false,
  buildings3d: true,
};

for (const b of [benchmarks[0], benchmarks[2], benchmarks[3]]) {
  const eff = model.computeBlastEffects(b.params);
  const snapPeakFb = model.computeTimeSnapshot(eff, b.params, Math.max(1.5, eff.thermalPeakTimeSec * 2.5));
  const snapStab = model.computeTimeSnapshot(eff, b.params, Math.max(600, eff.cloud.stabilizationTimeSec * 1.2));

  const layer = new ExplosionThreeLayer({
    epicenter: b.params.epicenter,
    effects: eff,
    snapshot: snapPeakFb,
    layers: defaultLayers,
    compareEffects: null,
    isPlaying: false,
  });

  // Measure fireball 3D diameter vs physics snapshot
  layer.updateState({
    epicenter: b.params.epicenter,
    effects: eff,
    snapshot: snapPeakFb,
    layers: defaultLayers,
    compareEffects: null,
    isPlaying: false,
  });
  layer.rootGroup.updateMatrixWorld(true);
  const fbBox = new THREE.Box3().setFromObject(layer.fireballMesh);
  const fbDiamActualM = fbBox.max.x - fbBox.min.x;
  const fbDiamExpectedM = snapPeakFb.fireballRadiusKm * 2 * 1000;
  const fbRatio = fbDiamActualM / fbDiamExpectedM;
  check('4. 3D Box3', `${b.label} — 3D огненный шар Ø / расчёт`, fbRatio, [0.95, 1.05], '×');

  // Measure stabilized 3D mushroom cap & total cloud height vs physics
  layer.updateState({
    epicenter: b.params.epicenter,
    effects: eff,
    snapshot: snapStab,
    layers: defaultLayers,
    compareEffects: null,
    isPlaying: false,
  });
  layer.rootGroup.updateMatrixWorld(true);

  const capBox = new THREE.Box3().setFromObject(layer.capGroup);
  const capDiamActualKm = ((capBox.max.x - capBox.min.x) + (capBox.max.z - capBox.min.z)) / 2000;
  const capDiamExpectedKm = snapStab.cloudCapRadiusKm * 2;
  const capDiamRatio = capDiamActualKm / capDiamExpectedKm;

  const topActualKm = capBox.max.y / 1000;
  const topExpectedKm = snapStab.cloudTopKm;
  const topRatio = topActualKm / topExpectedKm;

  const baseActualKm = capBox.min.y / 1000;
  const baseExpectedKm = snapStab.cloudBaseKm;

  check(
    '4. 3D Box3',
    `${b.label} — 3D шляпка Ø (${fmt(capDiamActualKm, 1)} vs ${fmt(capDiamExpectedKm, 1)} км)`,
    capDiamRatio,
    [0.92, 1.08],
    '×'
  );
  check(
    '4. 3D Box3',
    `${b.label} — 3D вершина H (${fmt(topActualKm, 1)} vs ${fmt(topExpectedKm, 1)} км)`,
    topRatio,
    [0.95, 1.05],
    '×'
  );
  check(
    '4. 3D Box3',
    `${b.label} — 3D низ шляпки (${fmt(baseActualKm, 1)} vs ${fmt(baseExpectedKm, 1)} км)`,
    baseActualKm / Math.max(0.1, baseExpectedKm),
    [0.85, 1.15],
    '×'
  );
}

// Cleanup temp bundles
for (const f of [tmpModel, tmpPresets, tmpThreeLayer, stubMaplibre]) {
  try { unlinkSync(f); } catch {}
}

// Print clear summary table
let passed = 0;
let failed = 0;
let currentGroup = '';
for (const r of results) {
  if (r.group !== currentGroup) {
    currentGroup = r.group;
    console.log(`\n=== ${currentGroup} ===`);
  }
  const icon = r.ok ? '✅' : '❌';
  if (r.ok) passed++;
  else failed++;
  console.log(
    `${icon} ${r.name}: ${fmt(r.actual)}${r.unit ? ' ' + r.unit : ''}  [допуск: ${fmt(r.min)}..${fmt(r.max)}${r.unit ? ' ' + r.unit : ''}]`
  );
}

console.log(`\nИТОГО: ${passed} пройдено, ${failed} требуют калибровки.`);
process.exit(failed > 0 ? 1 : 0);
