import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Globe2,
  Loader2,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Radiation,
} from 'lucide-react';
import {
  BasemapStyle,
  BurstType,
  DevicePreset,
  LayerVisibility,
  LngLat,
  LocationPreset,
  MapInteractionMode,
  SimulationParams,
} from './types/simulation';
import {
  DEVICE_PRESETS,
  LOCATION_PRESETS,
  getDevicePresets,
  getLocationPresets,
} from './data/presets';
import {
  computeBlastEffects,
  computeTimeSnapshot,
  destinationPoint,
  formatYield,
  haversineDistanceKm,
  inspectPoint,
} from './physics/nuclearModel';
import { BlastMap } from './components/BlastMap';
import { ControlPanel } from './components/ControlPanel';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { PlaybackSpeed, TimelineBar } from './components/TimelineBar';
import { useLanguage } from './i18n/LanguageContext';

const CesiumBlastGlobe = React.lazy(() => import('./components/CesiumBlastGlobe'));

type ViewEngine = 'map' | 'globe';

const DEFAULT_PRESET = DEVICE_PRESETS[0]; // Tsar Bomba 50 Mt
const DEFAULT_LOCATION = LOCATION_PRESETS[0]; // Novaya Zemlya (Sukhoy Nos)

const DEFAULT_LAYERS: LayerVisibility = {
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

function createDefaultObserver(center: LngLat, distanceKm: number): LngLat {
  const [lng, lat] = destinationPoint(center, distanceKm, 132);
  return { lng, lat };
}

export const App: React.FC = () => {
  const { lang, setLang, isEn, t } = useLanguage();
  const numLocale = isEn ? 'en-US' : 'ru-RU';

  // Mode A ('map' — MapLibre + Three.js) is active by default; Mode C ('globe' — CesiumJS) loads lazily on demand
  const [viewEngine, setViewEngine] = useState<ViewEngine>('map');

  const [params, setParams] = useState<SimulationParams>({
    presetId: DEFAULT_PRESET.id,
    yieldKt: DEFAULT_PRESET.yieldKt,
    burstType: DEFAULT_PRESET.burstType,
    heightOfBurstM: DEFAULT_PRESET.heightOfBurstM,
    epicenter: DEFAULT_LOCATION.coords,
    windSpeedKmh: 35,
    windDirectionDeg: 115,
  });

  const [baseLayers, setBaseLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  // Keep engine-optimal terrain & basemap defaults:
  // Mode A (MapLibre): terrain3d OFF by default (artifact-free), dark vector basemap
  // Mode C (CesiumJS): terrain3d ON by default (World Terrain), hybrid satellite basemap
  const [mapTerrain3d, setMapTerrain3d] = useState<boolean>(false);
  const [globeTerrain3d, setGlobeTerrain3d] = useState<boolean>(true);
  const [mapBasemap, setMapBasemap] = useState<BasemapStyle>('dark');
  const [globeBasemap, setGlobeBasemap] = useState<BasemapStyle>('satellite');

  const layers = useMemo<LayerVisibility>(
    () => ({
      ...baseLayers,
      terrain3d: viewEngine === 'map' ? mapTerrain3d : globeTerrain3d,
    }),
    [baseLayers, viewEngine, mapTerrain3d, globeTerrain3d]
  );
  const basemap = viewEngine === 'map' ? mapBasemap : globeBasemap;

  const [comparePresetId, setComparePresetId] = useState<string | null>(null);
  const [interactionMode, setInteractionMode] = useState<MapInteractionMode>('inspect');
  const [cameraPresetTrigger, setCameraPresetTrigger] = useState(0);

  // Start cleanly at T+0.00 s (pre-detonation) so pressing Play always begins from 0
  const [timeSec, setTimeSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>('auto');

  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(true);
  const [showRightPanel, setShowRightPanel] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1100 : true
  );

  // Initial observer at 55 km (distance of Severny settlement during Tsar Bomba test)
  const [observerPoint, setObserverPoint] = useState<LngLat | null>(() =>
    createDefaultObserver(DEFAULT_LOCATION.coords, 55)
  );

  const localizedPresets = useMemo(() => getDevicePresets(lang), [lang]);
  const localizedLocations = useMemo(() => getLocationPresets(lang), [lang]);

  const activePreset = useMemo(
    () => localizedPresets.find((p) => p.id === params.presetId) ?? null,
    [localizedPresets, params.presetId]
  );

  const comparePreset = useMemo(
    () => localizedPresets.find((p) => p.id === comparePresetId) ?? null,
    [localizedPresets, comparePresetId]
  );

  const effects = useMemo(() => computeBlastEffects(params, lang), [params, lang]);

  const compareEffects = useMemo(() => {
    if (!comparePreset) return null;
    return computeBlastEffects(
      {
        ...params,
        presetId: comparePreset.id,
        yieldKt: comparePreset.yieldKt,
        burstType: comparePreset.burstType,
        heightOfBurstM: comparePreset.heightOfBurstM,
      },
      lang
    );
  }, [comparePreset, params, lang]);

  const snapshot = useMemo(
    () => computeTimeSnapshot(effects, params, timeSec, lang),
    [effects, params, timeSec, lang]
  );

  const observerDistanceKm = useMemo(() => {
    if (!observerPoint) return null;
    return haversineDistanceKm(params.epicenter, observerPoint);
  }, [observerPoint, params.epicenter]);

  const inspection = useMemo(() => {
    if (!observerPoint) return null;
    return inspectPoint(effects, params, observerPoint, timeSec, lang);
  }, [effects, params, observerPoint, timeSec, lang]);

  // Animation loop for timeline playback
  const lastFrameRef = useRef<number | null>(null);
  useEffect(() => {
    if (!isPlaying) {
      lastFrameRef.current = null;
      return;
    }

    let rafId = 0;
    const step = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;

      setTimeSec((prev) => {
        let next: number;
        if (speed === 'auto') {
          // Smooth logarithmic progression from 0 -> 0.015 s -> 24 h (~22 seconds total)
          if (prev <= 0) {
            next = 0.015;
          } else {
            const logNext = Math.log10(Math.max(0.015, prev)) + dt * 0.31;
            next = Math.pow(10, logNext);
          }
        } else {
          next = prev + dt * speed;
        }
        if (next >= 86400) {
          setIsPlaying(false);
          return 86400;
        }
        return next;
      });

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed]);

  // Keyboard shortcuts: Space = Play/Pause, R = Reset to T+0 & Play, G = Switch Map / 3D Globe
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => {
          if (!p && timeSec >= 86000) setTimeSec(0);
          return !p;
        });
      } else if (e.key === 'r' || e.key === 'R' || e.key === 'к' || e.key === 'К') {
        setTimeSec(0);
        setIsPlaying(true);
      } else if (e.key === 'g' || e.key === 'G' || e.key === 'п' || e.key === 'П') {
        setViewEngine((prev) => (prev === 'map' ? 'globe' : 'map'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [timeSec]);

  const handleSelectPreset = useCallback(
    (preset: DevicePreset) => {
      const defaultLoc =
        localizedLocations.find((l) => l.id === preset.defaultLocationId) ??
        localizedLocations[0];

      setParams((prev) => {
        const nextParams: SimulationParams = {
          ...prev,
          presetId: preset.id,
          yieldKt: preset.yieldKt,
          burstType: preset.burstType,
          heightOfBurstM: preset.heightOfBurstM,
          epicenter: preset.isHistorical ? defaultLoc.coords : prev.epicenter,
        };
        const nextEffects = computeBlastEffects(nextParams, lang);
        // Place observer at a meaningful showcase distance for the selected yield
        const obsDist = Math.max(1.2, nextEffects.moderateBlastRadiusKm * 1.45);
        setObserverPoint(createDefaultObserver(nextParams.epicenter, obsDist));
        // Reset cleanly to T+0.00 s ready to detonate from start
        setTimeSec(0);
        setIsPlaying(false);
        return nextParams;
      });
      setCameraPresetTrigger((c) => c + 1);
    },
    [localizedLocations, lang]
  );

  const handleSelectLocation = useCallback(
    (loc: LocationPreset) => {
      setParams((prev) => ({
        ...prev,
        epicenter: loc.coords,
      }));
      const obsDist = Math.max(1.2, effects.moderateBlastRadiusKm * 1.45);
      setObserverPoint(createDefaultObserver(loc.coords, obsDist));
      setCameraPresetTrigger((c) => c + 1);
    },
    [effects.moderateBlastRadiusKm]
  );

  const handleChangeYield = useCallback((yieldKt: number) => {
    setParams((prev) => ({
      ...prev,
      presetId: null,
      yieldKt,
    }));
  }, []);

  const handleChangeBurstType = useCallback((burstType: BurstType) => {
    setParams((prev) => ({
      ...prev,
      presetId: null,
      burstType,
      heightOfBurstM:
        burstType === 'surface'
          ? 0
          : Math.max(400, prev.heightOfBurstM || Math.round(160 * Math.cbrt(prev.yieldKt))),
    }));
  }, []);

  const handleChangeHob = useCallback((heightOfBurstM: number) => {
    setParams((prev) => ({
      ...prev,
      presetId: null,
      burstType: 'airburst',
      heightOfBurstM,
    }));
  }, []);

  const handleChangeWind = useCallback((windSpeedKmh: number, windDirectionDeg: number) => {
    setParams((prev) => ({
      ...prev,
      windSpeedKmh,
      windDirectionDeg,
    }));
  }, []);

  const handleToggleLayer = useCallback(
    (key: keyof LayerVisibility) => {
      if (key === 'terrain3d') {
        if (viewEngine === 'map') {
          setMapTerrain3d((v) => !v);
        } else {
          setGlobeTerrain3d((v) => !v);
        }
        return;
      }
      setBaseLayers((prev) => ({ ...prev, [key]: !prev[key] }));
    },
    [viewEngine]
  );

  const handleChangeBasemap = useCallback(
    (style: BasemapStyle) => {
      if (viewEngine === 'map') {
        setMapBasemap(style);
      } else {
        setGlobeBasemap(style);
      }
    },
    [viewEngine]
  );

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && timeSec >= 80000) {
        setTimeSec(0);
      }
      return !prev;
    });
  }, [timeSec]);

  const handleResetTime = useCallback(() => {
    setTimeSec(0);
    setIsPlaying(true);
  }, []);

  const latLabel =
    params.epicenter.lat >= 0
      ? `${params.epicenter.lat.toFixed(2)}°N`
      : `${Math.abs(params.epicenter.lat).toFixed(2)}°S`;
  const lngLabel =
    params.epicenter.lng >= 0
      ? `${params.epicenter.lng.toFixed(2)}°E`
      : `${Math.abs(params.epicenter.lng).toFixed(2)}°W`;

  return (
    <div className="w-screen h-screen flex flex-col bg-[#07090e] text-slate-100 overflow-hidden select-none">
      {/* Sleek Top Header */}
      <header className="h-12 px-3.5 border-b border-slate-800/80 bg-[#090d16]/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 z-30">
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => setShowLeftPanel((v) => !v)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
            title={
              showLeftPanel
                ? t('Hide parameters panel', 'Скрыть панель параметров')
                : t('Show parameters panel', 'Показать панель параметров')
            }
          >
            {showLeftPanel ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
          </button>

          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shadow-[0_0_16px_rgba(245,158,11,0.2)]">
              <Radiation className="w-4 h-4 text-amber-400" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-wide text-slate-100">
                  {t('EPICENTER', 'ЭПИЦЕНТР')}
                </h1>
              </div>
            </div>
          </div>

          {/* Engine Switcher: Mode A (MapLibre 3D Map) vs Mode C (CesiumJS 3D Globe) */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-xl bg-slate-900/90 border border-slate-800 ml-1">
            <button
              onClick={() => setViewEngine('map')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                viewEngine === 'map'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
              title={t(
                'Mode A (default): Fast vector 3D map with MapLibre + Three.js (shortcut: G)',
                'Режим А (по умолчанию): быстрая векторная 3D-карта MapLibre + Three.js (клавиша G)'
              )}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>{t('3D Map', 'Карта 3D')}</span>
            </button>

            <button
              onClick={() => setViewEngine('globe')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                viewEngine === 'globe'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
              title={t(
                'Mode C: Planetary 3D Earth globe with CesiumJS + World Terrain (shortcut: G)',
                'Режим В: планетарный 3D-глобус Земли CesiumJS + World Terrain (клавиша G)'
              )}
            >
              <Globe2 className="w-3.5 h-3.5" />
              <span>{t('3D Globe', '3D-Глобус')}</span>
            </button>
          </div>
        </div>

        {/* Active Scenario Summary Pill */}
        <div className="hidden min-[1180px]:flex items-center gap-2.5 px-3 py-1 rounded-xl bg-slate-900/80 border border-slate-800 text-xs min-w-0">
          <span className="text-slate-300 font-medium truncate max-w-[180px]">
            {activePreset ? activePreset.name : t('Custom Warhead', 'Пользовательский заряд')}
          </span>
          <span className="w-px h-3.5 bg-slate-700 shrink-0" />
          <span className="font-mono font-bold text-amber-400 shrink-0">
            {formatYield(params.yieldKt, lang)}
          </span>
          <span className="w-px h-3.5 bg-slate-700 shrink-0" />
          <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap shrink-0">
            {params.burstType === 'surface'
              ? t('Surface (0 m)', 'Наземный (0 м)')
              : t(
                  `Airburst (${params.heightOfBurstM.toLocaleString(numLocale)} m)`,
                  `Воздушный (${params.heightOfBurstM.toLocaleString(numLocale)} м)`
                )}
          </span>
          <span className="hidden min-[1380px]:inline-block w-px h-3.5 bg-slate-700 shrink-0" />
          <span className="hidden min-[1380px]:inline font-mono text-[11px] text-slate-400 whitespace-nowrap shrink-0">
            {latLabel}, {lngLabel}
          </span>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleResetTime}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium transition-colors cursor-pointer"
          >
            <span>{t('Replay from 0 s', 'Воспроизвести с 0 с')}</span>
          </button>

          {/* Primary Language Switcher (English default) */}
          <div
            className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-900/90 border border-slate-800"
            title={t('Switch interface language', 'Переключить язык интерфейса')}
          >
            <button
              onClick={() => setLang('en')}
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer ${
                isEn
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              EN
            </button>
            <button
              onClick={() => setLang('ru')}
              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer ${
                !isEn
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              RU
            </button>
          </div>

          <button
            onClick={() => setShowRightPanel((v) => !v)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
            title={
              showRightPanel
                ? t('Hide analytics panel', 'Скрыть панель аналитики')
                : t('Show analytics panel', 'Показать панель аналитики')
            }
          >
            {showRightPanel ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main 3-Column Workspace */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {showLeftPanel && (
          <ControlPanel
            params={params}
            effects={effects}
            layers={layers}
            comparePresetId={comparePresetId}
            onSelectPreset={handleSelectPreset}
            onSelectLocation={handleSelectLocation}
            onChangeYield={handleChangeYield}
            onChangeBurstType={handleChangeBurstType}
            onChangeHob={handleChangeHob}
            onChangeWind={handleChangeWind}
            onChangeComparePreset={setComparePresetId}
            onToggleLayer={handleToggleLayer}
          />
        )}

        {/* Center Map / Globe Canvas + Docked Bottom Timeline (@container for exact map-width responsiveness) */}
        <main className="flex-1 flex flex-col min-w-0 h-full relative @container">
          <div className="flex-1 relative min-h-0 overflow-hidden">
            {viewEngine === 'map' ? (
              <BlastMap
                params={params}
                effects={effects}
                snapshot={snapshot}
                layers={layers}
                isPlaying={isPlaying}
                compareEffects={compareEffects}
                compareLabel={comparePreset?.shortName ?? null}
                observerPoint={observerPoint}
                observerDistanceKm={observerDistanceKm}
                interactionMode={interactionMode}
                basemap={basemap}
                cameraPresetTrigger={cameraPresetTrigger}
                onChangeInteractionMode={setInteractionMode}
                onChangeBasemap={handleChangeBasemap}
                onEpicenterChange={(coords) =>
                  setParams((prev) => ({ ...prev, epicenter: coords }))
                }
                onObserverChange={(coords) => setObserverPoint(coords)}
                onEnableBuildings3d={() =>
                  setBaseLayers((prev) =>
                    prev.buildings3d ? prev : { ...prev, buildings3d: true }
                  )
                }
              />
            ) : (
              <Suspense
                fallback={
                  <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-[#03050b] text-slate-300">
                    <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
                    <div className="text-xs font-mono text-slate-400">
                      {t(
                        'Loading 3D Earth Globe (CesiumJS)…',
                        'Загрузка 3D-глобуса Земли (CesiumJS)…'
                      )}
                    </div>
                  </div>
                }
              >
                <CesiumBlastGlobe
                  params={params}
                  effects={effects}
                  snapshot={snapshot}
                  layers={layers}
                  compareEffects={compareEffects}
                  compareLabel={comparePreset?.shortName ?? null}
                  observerPoint={observerPoint}
                  observerDistanceKm={observerDistanceKm}
                  interactionMode={interactionMode}
                  basemap={basemap}
                  cameraPresetTrigger={cameraPresetTrigger}
                  onChangeInteractionMode={setInteractionMode}
                  onChangeBasemap={handleChangeBasemap}
                  onEpicenterChange={(coords) =>
                    setParams((prev) => ({ ...prev, epicenter: coords }))
                  }
                  onObserverChange={(coords) => setObserverPoint(coords)}
                />
              </Suspense>
            )}
          </div>

          <TimelineBar
            timeSec={timeSec}
            isPlaying={isPlaying}
            speed={speed}
            snapshot={snapshot}
            onChangeTime={(sec) => {
              setIsPlaying(false);
              setTimeSec(sec);
            }}
            onTogglePlay={handleTogglePlay}
            onReset={handleResetTime}
            onChangeSpeed={setSpeed}
          />
        </main>

        {showRightPanel && (
          <AnalyticsPanel
            activePreset={activePreset}
            effects={effects}
            snapshot={snapshot}
            comparePreset={comparePreset}
            compareEffects={compareEffects}
            inspection={inspection}
            onClearObserver={() => setObserverPoint(null)}
          />
        )}
      </div>
    </div>
  );
};

export default App;
