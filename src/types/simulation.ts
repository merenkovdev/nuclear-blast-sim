export type Language = 'en' | 'ru';

export interface LngLat {
  lng: number;
  lat: number;
}

export type BurstType = 'airburst' | 'surface';

export type BasemapStyle = 'dark' | 'satellite' | 'topo';

export type MapInteractionMode = 'inspect' | 'move-epicenter';

export interface DevicePreset {
  id: string;
  name: string;
  shortName: string;
  subtitle: string;
  year: number | null;
  country: string;
  yieldKt: number;
  burstType: BurstType;
  heightOfBurstM: number;
  defaultLocationId: string;
  isHistorical: boolean;
  summary: string;
  historicalFacts: string[];
  carrier?: string;
  testSite?: string;
}

export interface LocationPreset {
  id: string;
  name: string;
  region: string;
  category: 'test-site' | 'historical-strike';
  coords: LngLat;
  note: string;
}

export interface LayerVisibility {
  fireball: boolean;
  heavyBlast: boolean;
  moderateBlast: boolean;
  thermal: boolean;
  lightBlast: boolean;
  fallout: boolean;
  cloud3d: boolean;
  altitudeScale: boolean;
  shockwave3d: boolean;
  terrain3d: boolean;
  buildings3d: boolean;
}

export interface SimulationParams {
  presetId: string | null;
  yieldKt: number;
  burstType: BurstType;
  heightOfBurstM: number;
  epicenter: LngLat;
  windSpeedKmh: number;
  windDirectionDeg: number; // Direction wind blows TOWARDS (0 = North, 90 = East)
}

export interface BlastZoneInfo {
  id: 'fireball' | 'heavyBlast' | 'moderateBlast' | 'thermal' | 'lightBlast';
  label: string;
  shortLabel: string;
  threshold: string;
  radiusKm: number;
  areaKm2: number;
  color: string;
  fillOpacity: number;
  description: string;
}

export interface FalloutZoneInfo {
  id: 'falloutHigh' | 'falloutMed' | 'falloutLow';
  label: string;
  doseRate: string;
  downwindLengthKm: number;
  maxWidthKm: number;
  color: string;
  description: string;
}

export interface CloudDimensions {
  topKm: number;
  baseKm: number;
  capRadiusKm: number;
  stemRadiusKm: number;
  stabilizationTimeSec: number;
}

export interface BlastEffects {
  yieldKt: number;
  effectiveHobM: number;
  fireballTouchesGround: boolean;
  falloutFactor: number; // 0 = minimal local fallout, 1 = maximum surface fallout
  fireballRadiusKm: number;
  fireballDurationSec: number;
  thermalPeakTimeSec: number;
  heavyBlastRadiusKm: number; // 20 psi / 138 kPa
  moderateBlastRadiusKm: number; // 5 psi / 34.5 kPa
  thermalRadiusKm: number; // 3rd degree burns (~8 cal/cm^2 adjusted)
  lightBlastRadiusKm: number; // 1 psi / 6.9 kPa
  distantWindowBreakKm: number | null; // atmospheric focusing effect for very high yields
  cloud: CloudDimensions;
  zones: BlastZoneInfo[];
  falloutZones: FalloutZoneInfo[];
  hiroshimaEquivalent: number;
  ww2TotalRatio: number; // ratio to ~3 Mt total conventional explosives in WWII
}

export interface TimeSnapshot {
  timeSec: number;
  phaseId:
    | 'pre-detonation'
    | 'flash'
    | 'fireball'
    | 'shockwave'
    | 'cloud-rise'
    | 'stabilized'
    | 'fallout';
  phaseTitle: string;
  phaseDescription: string;
  surfaceContactFactor: number; // 0 = clean airburst, 1 = surface burst
  flashIntensity: number; // 0..1
  fireballRadiusKm: number;
  fireballCenterAltKm: number;
  fireballGlow: number; // 0..1
  shockCenterAltKm: number;
  shockwaveRadiusKm: number;
  groundMachRingRadiusKm: number;
  shockwaveVisible: boolean;
  shockwaveOpacity: number;
  cloudProgress: number; // 0..1
  cloudTopKm: number;
  cloudBaseKm: number;
  cloudCapRadiusKm: number;
  cloudStemRadiusKm: number;
  stemConnectProgress: number; // 0 = detached in air, 1 = full column to ground
  cloudUnderglow: number; // 0..1
  baseSurgeRadiusKm: number;
  baseSurgeOpacity: number;
  craterRadiusKm: number;
  craterOpacity: number;
  falloutProgress: number; // 0..1
}

export interface PointInspection {
  coords: LngLat;
  distanceKm: number;
  bearingDeg: number;
  shockArrivalSec: number;
  overpressureKpa: number;
  overpressurePsi: number;
  blastEffectLabel: string;
  thermalFluenceCalCm2: number;
  thermalEffectLabel: string;
  fireballAngularDeg: number;
  cloudTopAngularDeg: number;
  inFalloutZone: FalloutZoneInfo | null;
  shockPassedAtTime: boolean;
  severityLevel: 'extreme' | 'severe' | 'moderate' | 'light' | 'distant';
}
