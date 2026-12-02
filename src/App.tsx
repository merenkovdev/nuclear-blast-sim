import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { DEVICE_PRESETS, LOCATION_PRESETS } from './data/presets';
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
  const [params, setParams] = useState<SimulationParams>({
    presetId: DEFAULT_PRESET.id,
    yieldKt: DEFAULT_PRESET.yieldKt,
    burstType: DEFAULT_PRESET.burstType,
    heightOfBurstM: DEFAULT_PRESET.heightOfBurstM,
    epicenter: DEFAULT_LOCATION.coords,
    windSpeedKmh: 35,
    windDirectionDeg: 115,
  });

  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [comparePresetId, setComparePresetId] = useState<string | null>(null);
  const [interactionMode, setInteractionMode] = useState<MapInteractionMode>('inspect');
  const [basemap, setBasemap] = useState<BasemapStyle>('dark');
  const [cameraPresetTrigger, setCameraPresetTrigger] = useState(0);

  // Start cleanly at T+0.00 s (pre-detonation) so pressing Play always begins from 0
  const [timeSec, setTimeSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>('auto');

  const [showLeftPanel, setShowLeftPanel] = useState<boolean>(true);
  const [showRightPanel, setShowRightPanel] = useState<boolean>(true);

  // Initial observer at 55 km (distance of Severny settlement during Tsar Bomba test)
  const [observerPoint, setObserverPoint] = useState<LngLat | null>(() =>
    createDefaultObserver(DEFAULT_LOCATION.coords, 55)
  );

  const activePreset = useMemo(
    () => DEVICE_PRESETS.find((p) => p.id === params.presetId) ?? null,
    [params.presetId]
  );

  const comparePreset = useMemo(
    () => DEVICE_PRESETS.find((p) => p.id === comparePresetId) ?? null,
    [comparePresetId]
  );

  const effects = useMemo(() => computeBlastEffects(params), [params]);

  const compareEffects = useMemo(() => {
    if (!comparePreset) return null;
    return computeBlastEffects({
      ...params,
      presetId: comparePreset.id,
      yieldKt: comparePreset.yieldKt,
      burstType: comparePreset.burstType,
      heightOfBurstM: comparePreset.heightOfBurstM,
    });
  }, [comparePreset, params]);

  const snapshot = useMemo(
    () => computeTimeSnapshot(effects, params, timeSec),
    [effects, params, timeSec]
  );

  const observerDistanceKm = useMemo(() => {
    if (!observerPoint) return null;
    return haversineDistanceKm(params.epicenter, observerPoint);
  }, [observerPoint, params.epicenter]);

  const inspection = useMemo(() => {
    if (!observerPoint) return null;
    return inspectPoint(effects, params, observerPoint, timeSec);
  }, [effects, params, observerPoint, timeSec]);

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

  // Keyboard shortcuts: Space = Play/Pause, R = Reset to T+0.05s & Play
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [timeSec]);

  const handleSelectPreset = useCallback((preset: DevicePreset) => {
    const defaultLoc =
      LOCATION_PRESETS.find((l) => l.id === preset.defaultLocationId) ??
      LOCATION_PRESETS[0];

    setParams((prev) => {
      const nextParams: SimulationParams = {
        ...prev,
        presetId: preset.id,
        yieldKt: preset.yieldKt,
        burstType: preset.burstType,
        heightOfBurstM: preset.heightOfBurstM,
        epicenter: preset.isHistorical ? defaultLoc.coords : prev.epicenter,
      };
      const nextEffects = computeBlastEffects(nextParams);
      // Place observer at a meaningful showcase distance for the selected yield
      const obsDist = Math.max(1.2, nextEffects.moderateBlastRadiusKm * 1.45);
      setObserverPoint(createDefaultObserver(nextParams.epicenter, obsDist));
      // Reset cleanly to T+0.00 s ready to detonate from start
      setTimeSec(0);
      setIsPlaying(false);
      return nextParams;
    });
    setCameraPresetTrigger((c) => c + 1);
  }, []);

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

  const handleToggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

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

  return (
    <div className="w-screen h-screen flex flex-col bg-[#07090e] text-slate-100 overflow-hidden select-none">
      {/* Sleek Top Header */}
      <header className="h-12 px-3.5 border-b border-slate-800/80 bg-[#090d16]/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setShowLeftPanel((v) => !v)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
            title={showLeftPanel ? 'Скрыть панель параметров' : 'Показать панель параметров'}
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
                  ЭПИЦЕНТР
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700/60">
                  3D-СИМУЛЯТОР ПОСЛЕДСТВИЙ
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Active Scenario Summary Pill */}
        <div className="hidden md:flex items-center gap-3 px-3 py-1 rounded-xl bg-slate-900/80 border border-slate-800 text-xs">
          <span className="text-slate-300 font-medium">
            {activePreset ? activePreset.name : 'Пользовательский заряд'}
          </span>
          <span className="w-px h-3.5 bg-slate-700" />
          <span className="font-mono font-bold text-amber-400">
            {formatYield(params.yieldKt)}
          </span>
          <span className="w-px h-3.5 bg-slate-700" />
          <span className="text-slate-400 font-mono text-[11px]">
            {params.burstType === 'surface'
              ? 'Наземный (0 м)'
              : `Воздушный (${params.heightOfBurstM.toLocaleString('ru-RU')} м)`}
          </span>
          <span className="w-px h-3.5 bg-slate-700" />
          <span className="text-slate-400 font-mono text-[11px]">
            {params.epicenter.lat.toFixed(2)}°N, {params.epicenter.lng.toFixed(2)}°E
          </span>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={handleResetTime}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs font-medium transition-colors cursor-pointer"
          >
            <span>Воспроизвести с 0 с</span>
          </button>

          <button
            onClick={() => setShowRightPanel((v) => !v)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer"
            title={showRightPanel ? 'Скрыть панель аналитики' : 'Показать панель аналитики'}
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

        {/* Center Map Canvas + Floating Timeline */}
        <main className="flex-1 relative min-w-0 h-full">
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
            onChangeBasemap={setBasemap}
            onEpicenterChange={(coords) =>
              setParams((prev) => ({ ...prev, epicenter: coords }))
            }
            onObserverChange={(coords) => setObserverPoint(coords)}
            onEnableBuildings3d={() =>
              setLayers((prev) => (prev.buildings3d ? prev : { ...prev, buildings3d: true }))
            }
          />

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
