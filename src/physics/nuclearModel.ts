import {
  BlastEffects,
  BlastZoneInfo,
  CloudDimensions,
  FalloutZoneInfo,
  LngLat,
  PointInspection,
  SimulationParams,
  TimeSnapshot,
} from '../types/simulation';

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const SPEED_OF_SOUND_KM_S = 0.34;

// Empirical cloud geometry knots derived from Glasstone & Dolan (1977)
// and documented Tsar Bomba / Castle Bravo measurements.
const CLOUD_KNOTS: Array<{
  kt: number;
  topKm: number;
  baseKm: number;
  capRadiusKm: number;
}> = [
  { kt: 0.5, topKm: 2.4, baseKm: 1.3, capRadiusKm: 0.55 },
  { kt: 1, topKm: 3.2, baseKm: 1.8, capRadiusKm: 0.75 },
  { kt: 15, topKm: 11.4, baseKm: 6.4, capRadiusKm: 2.4 },
  { kt: 100, topKm: 15.2, baseKm: 9.4, capRadiusKm: 4.8 },
  { kt: 1000, topKm: 21.5, baseKm: 13.4, capRadiusKm: 11.0 },
  { kt: 15000, topKm: 40.0, baseKm: 22.0, capRadiusKm: 36.0 },
  { kt: 50000, topKm: 64.0, baseKm: 32.0, capRadiusKm: 47.5 },
  { kt: 100000, topKm: 76.0, baseKm: 38.0, capRadiusKm: 57.5 },
];

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function interpolateCloud(yieldKt: number): CloudDimensions {
  const y = clamp(yieldKt, 0.5, 100000);
  const logY = Math.log10(y);

  let idx = CLOUD_KNOTS.length - 2;
  for (let i = 0; i < CLOUD_KNOTS.length - 1; i++) {
    if (y <= CLOUD_KNOTS[i + 1].kt) {
      idx = i;
      break;
    }
  }

  const k0 = CLOUD_KNOTS[idx];
  const k1 = CLOUD_KNOTS[idx + 1];
  const t = clamp(
    (logY - Math.log10(k0.kt)) / (Math.log10(k1.kt) - Math.log10(k0.kt)),
    0,
    1
  );

  const topKm = lerp(k0.topKm, k1.topKm, t);
  const baseKm = lerp(k0.baseKm, k1.baseKm, t);
  const capRadiusKm = lerp(k0.capRadiusKm, k1.capRadiusKm, t);
  const stemRadiusKm = Math.max(0.18, capRadiusKm * 0.21);
  // Stabilization time scales weakly with yield (~6 min for 15 kt, ~10-12 min for 50 Mt)
  const stabilizationTimeSec = 300 + 85 * Math.log10(Math.max(1, y));

  return {
    topKm,
    baseKm,
    capRadiusKm,
    stemRadiusKm,
    stabilizationTimeSec,
  };
}

/**
 * Smooth height-of-burst factor for blast overpressure zones.
 * Airbursts near optimal scaled height (Mach stem enhancement) extend
 * 5 psi and 1 psi radii relative to a surface burst.
 */
function hobBlastMultiplier(
  scaledHobMPerKt13: number,
  surfaceRatio: number,
  optimalScaledHob: number
): number {
  if (scaledHobMPerKt13 <= 0) return surfaceRatio;
  if (scaledHobMPerKt13 <= optimalScaledHob) {
    const u = scaledHobMPerKt13 / optimalScaledHob;
    // Smooth arch peaking at 1.0 near optimal Mach reflection altitude
    const smooth = Math.sin((u * Math.PI) / 2);
    return lerp(surfaceRatio, 1.0, smooth);
  }
  // High-altitude decay above optimal HOB
  const excess = (scaledHobMPerKt13 - optimalScaledHob) / (optimalScaledHob * 1.9);
  return Math.max(0.15, Math.exp(-excess * excess * 0.85));
}

export function computeBlastEffects(params: SimulationParams): BlastEffects {
  const yieldKt = clamp(params.yieldKt, 0.5, 100000);
  const y13 = Math.cbrt(yieldKt);
  const y04 = Math.pow(yieldKt, 0.4);
  const y041 = Math.pow(yieldKt, 0.41);

  const effectiveHobM = params.burstType === 'surface' ? 0 : Math.max(0, params.heightOfBurstM);
  const scaledHob = effectiveHobM / y13; // meters per kt^(1/3)

  // Fireball radius (km): ~0.055 * Y^0.4 for airburst (~4.17 km radius / ~8.3 km diam for 50 Mt)
  // Surface burst enlarges luminous fireball radius by ~1.3x due to reflected shock & ground vapor.
  const airFireballKm = 0.055 * y04;
  const surfaceFireballKm = 0.072 * y04;
  const fireballBlend = clamp(effectiveHobM / (airFireballKm * 1000 * 1.15), 0, 1);
  const fireballRadiusKm = lerp(surfaceFireballKm, airFireballKm, fireballBlend);

  const fireballTouchesGround = effectiveHobM < fireballRadiusKm * 1000 * 0.92;
  // Fallout factor: 1 on surface, decays steeply as fireball separates from ground.
  // For Tsar Bomba (HOB 4000m, fireball ~4170m, reflected shock prevented contact),
  // local fallout was dramatically lower than Castle Bravo.
  const groundClearanceRatio = effectiveHobM / Math.max(100, fireballRadiusKm * 1000);
  const falloutFactor =
    params.burstType === 'surface'
      ? 1.0
      : clamp(1 - Math.pow(groundClearanceRatio / 0.92, 1.7), 0, 1);

  // Fireball luminous duration (s) & thermal peak time (s)
  const fireballDurationSec = 0.9 * Math.pow(yieldKt, 0.45);
  const thermalPeakTimeSec = 0.04 * Math.pow(yieldKt, 0.5);

  // Overpressure zones (Glasstone & Dolan scaling from 1 kt optimal airburst)
  // 20 psi (~138 kPa): 0.28 km/kt^(1/3) optimal, 0.22 surface
  // 5 psi (~34.5 kPa): 0.68 km/kt^(1/3) optimal, 0.47 surface
  // 1 psi (~6.9 kPa): 1.85 km/kt^(1/3) optimal, 1.25 surface
  const heavyBlastRadiusKm =
    0.28 * y13 * hobBlastMultiplier(scaledHob, 0.78, 120);
  const moderateBlastRadiusKm =
    0.68 * y13 * hobBlastMultiplier(scaledHob, 0.69, 200);
  const lightBlastRadiusKm =
    1.85 * y13 * hobBlastMultiplier(scaledHob, 0.68, 280);

  // Thermal radiation (3rd-degree burns, ~8 cal/cm^2 adjusted for long pulse at high yield)
  // Airburst: ~0.67 * Y^0.41 km (~2.0 km at 15 kt, ~11.4 km at 1 Mt, ~56.6 km at 50 Mt)
  // Surface burst loses ~25% due to ground dust/terrain shielding.
  const thermalSurfaceFactor = lerp(0.75, 1.0, fireballBlend);
  const slantPenalty = Math.max(0.35, 1 - Math.pow(effectiveHobM / 18000, 2));
  const thermalRadiusKm = 0.67 * y041 * thermalSurfaceFactor * slantPenalty;

  // Atmospheric ducting / distant window breakage noted for multi-megaton tests (>= 10 Mt)
  const distantWindowBreakKm =
    yieldKt >= 10000 ? 110 * Math.pow(yieldKt / 1000, 0.53) : null;

  const cloud = interpolateCloud(yieldKt);

  const zones: BlastZoneInfo[] = [
    {
      id: 'fireball',
      label: 'Огненный шар',
      shortLabel: 'Огненный шар',
      threshold: 'Плазма > 10 000 °C',
      radiusKm: fireballRadiusKm,
      areaKm2: Math.PI * fireballRadiusKm * fireballRadiusKm,
      color: '#fef08a',
      fillOpacity: 0.48,
      description:
        'Зона мгновенного испарения и экстремального светового импульса. Температура в центре сопоставима с поверхностью Солнца.',
    },
    {
      id: 'heavyBlast',
      label: 'Полное разрушение (20 psi)',
      shortLabel: 'Ударная волна 20 psi',
      threshold: '≥ 138 кПа (20 psi)',
      radiusKm: heavyBlastRadiusKm,
      areaKm2: Math.PI * heavyBlastRadiusKm * heavyBlastRadiusKm,
      color: '#ef4444',
      fillOpacity: 0.24,
      description:
        'Разрушение капитальных железобетонных зданий и промышленных сооружений. Ураганный скоростной напор воздуха свыше 800 км/ч.',
    },
    {
      id: 'moderateBlast',
      label: 'Сильные разрушения (5 psi)',
      shortLabel: 'Ударная волна 5 psi',
      threshold: '≥ 35 кПа (5 psi)',
      radiusKm: moderateBlastRadiusKm,
      areaKm2: Math.PI * moderateBlastRadiusKm * moderateBlastRadiusKm,
      color: '#f97316',
      fillOpacity: 0.16,
      description:
        'Обрушение большинства жилых зданий, срыв крыш, массовые завалы и вторичные пожары от повреждения коммуникаций.',
    },
    {
      id: 'thermal',
      label: 'Тепловое излучение (ожоги 3-й ст.)',
      shortLabel: 'Тепловой импульс',
      threshold: '≥ 8 кал/см²',
      radiusKm: thermalRadiusKm,
      areaKm2: Math.PI * thermalRadiusKm * thermalRadiusKm,
      color: '#f59e0b',
      fillOpacity: 0.11,
      description:
        'Интенсивное инфракрасное и световое излучение вызывает тяжёлые ожоги открытой кожи и массовое возгорание дерева, тканей и леса.',
    },
    {
      id: 'lightBlast',
      label: 'Выбивание стёкол (1 psi)',
      shortLabel: 'Ударная волна 1 psi',
      threshold: '≥ 7 кПа (1 psi)',
      radiusKm: lightBlastRadiusKm,
      areaKm2: Math.PI * lightBlastRadiusKm * lightBlastRadiusKm,
      color: '#38bdf8',
      fillOpacity: 0.07,
      description:
        'Массовое разрушение оконного остекления и лёгких конструкций. Основной риск травм — разлетающиеся осколки стекла.',
    },
  ];

  const windFactor = clamp(params.windSpeedKmh / 24, 0.35, 3.2);
  const falloutScale = Math.pow(yieldKt, 0.44) * falloutFactor;

  const falloutZones: FalloutZoneInfo[] =
    falloutFactor > 0.08
      ? [
          {
            id: 'falloutHigh',
            label: 'Опасный шлейф (высокая доза)',
            doseRate: '≥ 300 рад/ч (1 ч)',
            downwindLengthKm: 3.1 * falloutScale * Math.pow(windFactor, 0.72),
            maxWidthKm: 0.52 * falloutScale * Math.pow(windFactor, -0.15),
            color: '#a855f7',
            description:
              'Критически опасное выпадение радиоактивной пыли и обломков грунта, требующее немедленного укрытия в заглублённых убежищах.',
          },
          {
            id: 'falloutMed',
            label: 'Сильное заражение (средняя доза)',
            doseRate: '≥ 100 рад/ч (1 ч)',
            downwindLengthKm: 6.2 * falloutScale * Math.pow(windFactor, 0.78),
            maxWidthKm: 1.05 * falloutScale * Math.pow(windFactor, -0.1),
            color: '#c084fc',
            description:
              'Высокий риск острой лучевой болезни при нахождении на открытой местности в первые часы после выпадения осадков.',
          },
          {
            id: 'falloutLow',
            label: 'Зона радиоактивного следа',
            doseRate: '≥ 10 рад/ч (1 ч)',
            downwindLengthKm: 13.0 * falloutScale * Math.pow(windFactor, 0.85),
            maxWidthKm: 2.1 * falloutScale * Math.pow(windFactor, -0.05),
            color: '#e879f9',
            description:
              'Заметное повышение радиационного фона, заражение почвы, воды и сельхозугодий по направлению ветра.',
          },
        ]
      : [];

  return {
    yieldKt,
    effectiveHobM,
    fireballTouchesGround,
    falloutFactor,
    fireballRadiusKm,
    fireballDurationSec,
    thermalPeakTimeSec,
    heavyBlastRadiusKm,
    moderateBlastRadiusKm,
    thermalRadiusKm,
    lightBlastRadiusKm,
    distantWindowBreakKm,
    cloud,
    zones,
    falloutZones,
    hiroshimaEquivalent: yieldKt / 15,
    ww2TotalRatio: yieldKt / 3000, // ~3 Mt total conventional ordnance in WWII
  };
}

/**
 * Shockwave arrival time t(r) in seconds.
 * Supersonic close to epicenter (Sedov-Taylor regime), asymptotically approaches c_s = 0.34 km/s.
 */
export function computeShockArrivalSec(distanceKm: number, effects: BlastEffects): number {
  if (distanceKm <= 0) return 0;
  const rChar = Math.max(0.25, effects.moderateBlastRadiusKm);
  // Smooth monotonic function: near r=0 speed is ~3.5x sound speed, approaching c_s at large r
  const acousticTime = distanceKm / SPEED_OF_SOUND_KM_S;
  const supersonicLead = (rChar / SPEED_OF_SOUND_KM_S) * 0.58 * (1 - Math.exp(-distanceKm / (rChar * 0.8)));
  return Math.max(0.01, acousticTime - supersonicLead);
}

/**
 * Inverse of computeShockArrivalSec: shockwave front radius (km) at timeSec.
 * Solved via fast bisection (monotonic function -> exact agreement with point inspector).
 */
export function computeShockRadiusAtTimeKm(timeSec: number, effects: BlastEffects): number {
  if (timeSec <= 0) return 0;
  let lo = 0;
  let hi = Math.max(2, timeSec * SPEED_OF_SOUND_KM_S * 3.8 + effects.fireballRadiusKm * 2);
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (computeShockArrivalSec(mid, effects) < timeSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

/**
 * Computes physical visual state at a given timestamp (seconds after detonation).
 */
export function computeTimeSnapshot(
  effects: BlastEffects,
  params: SimulationParams,
  timeSec: number
): TimeSnapshot {
  const t = Math.max(0.001, timeSec);
  const hobKm = effects.effectiveHobM / 1000;

  // Flash intensity peaks immediately, decays sharply
  const flashDecayT = Math.max(0.3, effects.thermalPeakTimeSec * 1.4);
  const flashIntensity = Math.exp(-t / flashDecayT);

  // Fireball growth & rise
  const fbPeakTime = Math.max(0.4, effects.thermalPeakTimeSec * 1.8);
  const fbGrowth = 1 - Math.exp(-Math.pow(t / fbPeakTime, 0.65) * 2.4);
  const fbCoolFade = clamp(1 - (t - effects.fireballDurationSec * 0.65) / (effects.fireballDurationSec * 1.8), 0, 1);
  const fireballRadiusKm = effects.fireballRadiusKm * clamp(fbGrowth, 0.06, 1.0);
  const fireballGlow = clamp(fbCoolFade, 0, 1);

  // Buoyant rise of fireball center before becoming the mushroom cap
  const riseStart = fbPeakTime * 0.6;
  const riseFraction = clamp((t - riseStart) / effects.cloud.stabilizationTimeSec, 0, 1);
  const smoothRise = 1 - Math.pow(1 - riseFraction, 2.2);
  const fireballCenterAltKm = Math.max(
    hobKm,
    lerp(hobKm, effects.cloud.baseKm + (effects.cloud.topKm - effects.cloud.baseKm) * 0.45, smoothRise)
  );

  // Shockwave front
  const shockwaveRadiusKm = computeShockRadiusAtTimeKm(t, effects);
  const maxVisualShockKm = Math.max(effects.lightBlastRadiusKm * 2.4, effects.distantWindowBreakKm ?? 0);
  const shockwaveVisible = shockwaveRadiusKm > fireballRadiusKm * 0.55 && shockwaveRadiusKm <= maxVisualShockKm * 1.35;
  const shockwaveOpacity = shockwaveVisible
    ? clamp(1 - Math.pow(shockwaveRadiusKm / (maxVisualShockKm * 1.25), 1.35), 0.08, 0.92)
    : 0;

  // Mushroom cloud formation (starts rising right after fireball stabilizes, peaks at stabilizationTimeSec)
  const cloudStart = Math.max(1.2, fbPeakTime * 0.8);
  const rawCloudP = clamp((t - cloudStart) / effects.cloud.stabilizationTimeSec, 0, 1);
  const cloudProgress = 1 - Math.pow(1 - rawCloudP, 2.35);

  const cloudTopKm = lerp(hobKm + fireballRadiusKm, effects.cloud.topKm, cloudProgress);
  const cloudBaseKm = lerp(Math.max(0.1, hobKm * 0.6), effects.cloud.baseKm, cloudProgress);
  const capSpreadProgress = clamp((t - cloudStart * 1.5) / (effects.cloud.stabilizationTimeSec * 1.25), 0, 1);
  const cloudCapRadiusKm = lerp(
    fireballRadiusKm * 0.95,
    effects.cloud.capRadiusKm,
    1 - Math.pow(1 - capSpreadProgress, 1.8)
  );
  const cloudStemRadiusKm = lerp(
    fireballRadiusKm * 0.35,
    effects.cloud.stemRadiusKm,
    cloudProgress
  );

  // Internal incandescent underglow inside cloud cap cools over ~2-3 minutes
  const cloudUnderglow = clamp(Math.exp(-t / Math.max(18, effects.fireballDurationSec * 2.8)), 0, 1);

  // Fallout downwind drift develops over 10 min -> 6 hours
  const falloutProgress =
    effects.falloutFactor > 0.08
      ? clamp((t - 180) / (3600 * 3.5), 0, 1)
      : 0;

  // Determine human-readable current phase
  let phaseId: TimeSnapshot['phaseId'] = 'flash';
  let phaseTitle = 'Световая вспышка';
  let phaseDescription =
    'Мгновенное выделение энергии и рентгеновского излучения, ионизация воздуха и формирование плазменного шара.';

  if (t < Math.max(1.5, effects.thermalPeakTimeSec * 0.9)) {
    phaseId = 'flash';
    phaseTitle = 'Световая вспышка и тепловой импульс';
    phaseDescription =
      'Свет и тепловое излучение распространяются со скоростью света, опережая ударную волну на десятки секунд.';
  } else if (t < Math.max(12, effects.fireballDurationSec * 1.15)) {
    phaseId = 'fireball';
    phaseTitle = 'Огненный шар и отрыв ударной волны';
    phaseDescription = `Огненный шар достигает ~${(effects.fireballRadiusKm * 2).toFixed(1)} км в диаметре и начинает стремительно всплывать вверх.`;
  } else if (shockwaveRadiusKm < effects.lightBlastRadiusKm * 1.15) {
    phaseId = 'shockwave';
    phaseTitle = 'Распространение ударной волны';
    phaseDescription = `Фронт ударной волны проходит отметку ${shockwaveRadiusKm.toFixed(1)} км от эпицентра; начинается формирование ножки гриба.`;
  } else if (cloudProgress < 0.94) {
    phaseId = 'cloud-rise';
    phaseTitle = 'Подъём грибовидного облака';
    phaseDescription = `Облако поднимается на высоту ${cloudTopKm.toFixed(1)} км, пробивая слои атмосферы и растекаясь в широкую шляпку.`;
  } else if (t < 1800) {
    phaseId = 'stabilized';
    phaseTitle = 'Стабилизация облака';
    phaseDescription = `Облако достигло предельной высоты ~${effects.cloud.topKm.toFixed(1)} км и диаметра шляпки ~${(effects.cloud.capRadiusKm * 2).toFixed(0)} км.`;
  } else {
    phaseId = 'fallout';
    phaseTitle =
      effects.falloutFactor > 0.08
        ? 'Снос радиоактивных осадков'
        : 'Рассеивание облака в стратосфере';
    phaseDescription =
      effects.falloutFactor > 0.08
        ? `Ветер (${params.windSpeedKmh} км/ч) разносит радиоактивные частицы грунта, формируя протяжённый след заражения.`
        : 'При высотном воздушном подрыве огненный шар не коснулся земли — локальный радиоактивный след минимален, частицы рассеиваются в верхних слоях атмосферы.';
  }

  return {
    timeSec: t,
    phaseId,
    phaseTitle,
    phaseDescription,
    flashIntensity,
    fireballRadiusKm,
    fireballCenterAltKm,
    fireballGlow,
    shockwaveRadiusKm,
    shockwaveVisible,
    shockwaveOpacity,
    cloudProgress,
    cloudTopKm,
    cloudBaseKm,
    cloudCapRadiusKm,
    cloudStemRadiusKm,
    cloudUnderglow,
    falloutProgress,
  };
}

/**
 * Inspects exact physical consequences at an arbitrary geographic point.
 */
export function inspectPoint(
  effects: BlastEffects,
  params: SimulationParams,
  point: LngLat,
  currentTimeSec: number
): PointInspection {
  const distanceKm = haversineDistanceKm(params.epicenter, point);
  const bearingDeg = initialBearingDeg(params.epicenter, point);
  const shockArrivalSec = computeShockArrivalSec(distanceKm, effects);
  const shockPassedAtTime = currentTimeSec >= shockArrivalSec;

  // Estimate peak overpressure (psi) via smooth power-law through the 20/5/1 psi anchors
  let overpressurePsi: number;
  if (distanceKm <= effects.fireballRadiusKm) {
    overpressurePsi = 120;
  } else if (distanceKm <= effects.heavyBlastRadiusKm) {
    const ratio = effects.heavyBlastRadiusKm / Math.max(0.05, distanceKm);
    overpressurePsi = Math.min(120, 20 * Math.pow(ratio, 2.3));
  } else if (distanceKm <= effects.moderateBlastRadiusKm) {
    const t =
      (Math.log(distanceKm) - Math.log(effects.heavyBlastRadiusKm)) /
      Math.max(0.01, Math.log(effects.moderateBlastRadiusKm) - Math.log(effects.heavyBlastRadiusKm));
    overpressurePsi = Math.exp(lerp(Math.log(20), Math.log(5), t));
  } else if (distanceKm <= effects.lightBlastRadiusKm) {
    const t =
      (Math.log(distanceKm) - Math.log(effects.moderateBlastRadiusKm)) /
      Math.max(0.01, Math.log(effects.lightBlastRadiusKm) - Math.log(effects.moderateBlastRadiusKm));
    overpressurePsi = Math.exp(lerp(Math.log(5), Math.log(1), t));
  } else {
    const ratio = effects.lightBlastRadiusKm / distanceKm;
    overpressurePsi = Math.pow(ratio, 1.35);
  }

  const overpressureKpa = overpressurePsi * 6.89476;

  // Estimate thermal fluence (cal/cm^2) anchored at 8 cal/cm^2 at thermalRadiusKm
  const safeDist = Math.max(0.08, distanceKm);
  const slantDist = Math.hypot(safeDist, effects.effectiveHobM / 1000);
  const slantAnchor = Math.hypot(effects.thermalRadiusKm, effects.effectiveHobM / 1000);
  const geomRatio = (slantAnchor * slantAnchor) / (slantDist * slantDist);
  const atten = Math.exp(-(safeDist - effects.thermalRadiusKm) / 65);
  const thermalFluenceCalCm2 = Math.min(9999, 8.0 * geomRatio * clamp(atten, 0.01, 6));

  let blastEffectLabel = 'Ощутимый грохот / слабая воздушная волна';
  let severityLevel: PointInspection['severityLevel'] = 'distant';
  if (distanceKm <= effects.fireballRadiusKm) {
    blastEffectLabel = 'Внутри огненного шара — полное испарение';
    severityLevel = 'extreme';
  } else if (overpressurePsi >= 20) {
    blastEffectLabel = 'Полное разрушение капитальных зданий';
    severityLevel = 'extreme';
  } else if (overpressurePsi >= 5) {
    blastEffectLabel = 'Обрушение жилой застройки, тяжёлые завалы';
    severityLevel = 'severe';
  } else if (overpressurePsi >= 1) {
    blastEffectLabel = 'Выбивание оконных стёкол, повреждение крыш';
    severityLevel = 'moderate';
  } else if (
    effects.distantWindowBreakKm !== null &&
    distanceKm <= effects.distantWindowBreakKm
  ) {
    blastEffectLabel = 'Возможны выбитые стёкла (атмосферная фокусировка волны)';
    severityLevel = 'light';
  }

  let thermalEffectLabel = 'Ослепительная вспышка, без термических ожогов';
  if (thermalFluenceCalCm2 >= 25) {
    thermalEffectLabel = 'Мгновенное воспламенение материалов, смертельные ожоги';
  } else if (thermalFluenceCalCm2 >= 8) {
    thermalEffectLabel = 'Ожоги 3-й степени, массовые пожары';
    if (severityLevel === 'distant' || severityLevel === 'light') severityLevel = 'moderate';
  } else if (thermalFluenceCalCm2 >= 4) {
    thermalEffectLabel = 'Ожоги 2-й степени на открытых участках кожи';
  } else if (thermalFluenceCalCm2 >= 2) {
    thermalEffectLabel = 'Ожоги 1-й степени (как сильный солнечный ожог)';
  }

  // Angular size seen on horizon from observer point
  const fireballAngularDeg =
    distanceKm <= effects.fireballRadiusKm
      ? 180
      : 2 * Math.atan(effects.fireballRadiusKm / distanceKm) * RAD_TO_DEG;
  const cloudTopAngularDeg =
    Math.atan(effects.cloud.topKm / Math.max(0.1, distanceKm)) * RAD_TO_DEG;

  // Check if point falls inside any downwind fallout ellipse
  let inFalloutZone: FalloutZoneInfo | null = null;
  if (effects.falloutZones.length > 0) {
    const angleDiffRad = ((bearingDeg - params.windDirectionDeg) * Math.PI) / 180;
    const alongWindKm = distanceKm * Math.cos(angleDiffRad);
    const crossWindKm = distanceKm * Math.sin(angleDiffRad);

    for (const fz of effects.falloutZones) {
      const a = fz.downwindLengthKm * 0.5;
      const b = fz.maxWidthKm * 0.5;
      const centerX = a - Math.min(a * 0.12, effects.fireballRadiusKm * 0.8);
      const nx = (alongWindKm - centerX) / Math.max(0.1, a);
      const ny = crossWindKm / Math.max(0.1, b);
      if (nx * nx + ny * ny <= 1.0) {
        inFalloutZone = fz;
        break;
      }
    }
  }

  return {
    coords: point,
    distanceKm,
    bearingDeg,
    shockArrivalSec,
    overpressureKpa,
    overpressurePsi,
    blastEffectLabel,
    thermalFluenceCalCm2,
    thermalEffectLabel,
    fireballAngularDeg,
    cloudTopAngularDeg,
    inFalloutZone,
    shockPassedAtTime,
    severityLevel,
  };
}

// ============================================================================
// Spherical Geodesy Utilities (accurate even at 74°N Novaya Zemlya!)
// ============================================================================

export function haversineDistanceKm(a: LngLat, b: LngLat): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function initialBearingDeg(from: LngLat, to: LngLat): number {
  const lat1 = from.lat * DEG_TO_RAD;
  const lat2 = to.lat * DEG_TO_RAD;
  const dLng = (to.lng - from.lng) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

export function destinationPoint(
  origin: LngLat,
  distanceKm: number,
  bearingDeg: number
): [number, number] {
  const delta = distanceKm / EARTH_RADIUS_KM;
  const theta = bearingDeg * DEG_TO_RAD;
  const phi1 = origin.lat * DEG_TO_RAD;
  const lambda1 = origin.lng * DEG_TO_RAD;

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const sinDelta = Math.sin(delta);
  const cosDelta = Math.cos(delta);

  const sinPhi2 = sinPhi1 * cosDelta + cosPhi1 * sinDelta * Math.cos(theta);
  const phi2 = Math.asin(clamp(sinPhi2, -1, 1));
  const y = Math.sin(theta) * sinDelta * cosPhi1;
  const x = cosDelta - sinPhi1 * sinPhi2;
  const lambda2 = lambda1 + Math.atan2(y, x);

  let lng = lambda2 * RAD_TO_DEG;
  // Normalize relative to origin to avoid antimeridian polygon tearing
  while (lng - origin.lng > 180) lng -= 360;
  while (lng - origin.lng < -180) lng += 360;

  return [lng, phi2 * RAD_TO_DEG];
}

export function createGeodesicCircleRing(
  center: LngLat,
  radiusKm: number,
  steps = 96
): [number, number][] {
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const bearing = (i / steps) * 360;
    coords.push(destinationPoint(center, radiusKm, bearing));
  }
  return coords;
}

export function createFalloutPlumeRing(
  center: LngLat,
  downwindLengthKm: number,
  maxWidthKm: number,
  windDirectionDeg: number,
  fireballRadiusKm: number,
  progress = 1,
  steps = 72
): [number, number][] {
  const effLength = Math.max(0.4, downwindLengthKm * clamp(progress, 0.05, 1));
  const effWidth = Math.max(0.25, maxWidthKm * Math.pow(clamp(progress, 0.05, 1), 0.7));
  const a = effLength * 0.5;
  const b = effWidth * 0.5;
  const offset = a - Math.min(a * 0.14, fireballRadiusKm * 0.85);

  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    // Slight teardrop tapering downwind
    const localX = offset + a * Math.cos(t);
    const widthTaper = 0.85 + 0.25 * Math.sin((t + Math.PI / 2) * 0.5);
    const localY = b * Math.sin(t) * clamp(widthTaper, 0.72, 1.08);
    const dist = Math.hypot(localX, localY);
    const localAngle = Math.atan2(localY, localX) * RAD_TO_DEG;
    const worldBearing = (windDirectionDeg + localAngle + 360) % 360;
    coords.push(destinationPoint(center, dist, worldBearing));
  }
  return coords;
}

// ============================================================================
// Formatting Helpers (Russian locale)
// ============================================================================

export function formatYield(yieldKt: number): string {
  if (yieldKt >= 1000) {
    const mt = yieldKt / 1000;
    return `${mt >= 10 ? mt.toFixed(0) : mt.toFixed(1).replace('.0', '')} Мт`;
  }
  return `${yieldKt >= 10 ? yieldKt.toFixed(0) : yieldKt.toFixed(1).replace('.0', '')} кт`;
}

export function formatDistanceKm(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} м`;
  if (km < 10) return `${km.toFixed(2)} км`;
  if (km < 100) return `${km.toFixed(1)} км`;
  return `${Math.round(km).toLocaleString('ru-RU')} км`;
}

export function formatAreaKm2(areaKm2: number): string {
  if (areaKm2 < 1) return `${areaKm2.toFixed(2)} км²`;
  if (areaKm2 < 100) return `${areaKm2.toFixed(1)} км²`;
  return `${Math.round(areaKm2).toLocaleString('ru-RU')} км²`;
}

export function formatTimeSec(sec: number): string {
  if (sec < 1) return `${sec.toFixed(2)} с`;
  if (sec < 60) return `${sec.toFixed(1)} с`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return s > 0 ? `${m} мин ${s} с` : `${m} мин`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return m > 0 ? `${h} ч ${m} мин` : `${h} ч`;
}
