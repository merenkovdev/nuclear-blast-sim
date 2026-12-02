import React from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { TimeSnapshot } from '../types/simulation';
import { formatDistanceKm, formatTimeSec } from '../physics/nuclearModel';

export type PlaybackSpeed = 'auto' | 1 | 10 | 60;

interface TimelineBarProps {
  timeSec: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  snapshot: TimeSnapshot;
  onChangeTime: (sec: number) => void;
  onTogglePlay: () => void;
  onReset: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
}

// Slider 0 = exact T+0.00 s (pre-detonation); 1..1000 = logarithmic 0.01 s .. 86 400 s (24 h)
const MIN_T_LOG = Math.log10(0.01);
const MAX_T_LOG = Math.log10(86400);

function timeToSlider(sec: number): number {
  if (sec <= 0) return 0;
  const clamped = Math.min(86400, Math.max(0.01, sec));
  return Math.max(
    1,
    Math.round(1 + ((Math.log10(clamped) - MIN_T_LOG) / (MAX_T_LOG - MIN_T_LOG)) * 999)
  );
}

function sliderToTime(val: number): number {
  if (val <= 0) return 0;
  return Math.pow(10, MIN_T_LOG + ((val - 1) / 999) * (MAX_T_LOG - MIN_T_LOG));
}

const PHASE_JUMPS: Array<{ label: string; sec: number }> = [
  { label: '0 с (Старт)', sec: 0 },
  { label: 'Вспышка', sec: 0.15 },
  { label: 'Шар (6 с)', sec: 6 },
  { label: 'Волна (1 мин)', sec: 60 },
  { label: 'Пик облака (10 мин)', sec: 600 },
  { label: 'Осадки (3 ч)', sec: 10800 },
];

export const TimelineBar: React.FC<TimelineBarProps> = ({
  timeSec,
  isPlaying,
  speed,
  snapshot,
  onChangeTime,
  onTogglePlay,
  onReset,
  onChangeSpeed,
}) => {
  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[min(94%,740px)] rounded-2xl bg-[#0a0f1a]/92 border border-slate-700/60 backdrop-blur-sm shadow-[0_12px_40px_rgba(0,0,0,0.65)] px-4 py-2.5">
      {/* Top Row: Controls, Live Time, Phase Badge & Live Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <button
            onClick={onTogglePlay}
            className="w-8 h-8 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center shadow-[0_0_16px_rgba(245,158,11,0.45)] transition-all cursor-pointer"
            title={isPlaying ? 'Пауза (Пробел)' : 'Запустить симуляцию (Пробел)'}
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={onReset}
            className="w-8 h-8 rounded-xl bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center border border-slate-700/60 transition-colors cursor-pointer"
            title="Сбросить к моменту детонации (R)"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="ml-1">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                T+{formatTimeSec(timeSec)}
              </span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-800/90 border border-slate-700/70 text-slate-200 truncate max-w-[230px]">
                {snapshot.phaseTitle}
              </span>
            </div>
          </div>
        </div>

        {/* Live Telemetry & Speed */}
        <div className="flex items-center gap-3 text-[11px]">
          <div className="hidden sm:flex items-center gap-3 font-mono text-slate-400">
            <span>
              Волна:{' '}
              <strong className="text-sky-300">
                {formatDistanceKm(snapshot.shockwaveRadiusKm)}
              </strong>
            </span>
            <span>
              Облако:{' '}
              <strong className="text-amber-200">
                {snapshot.cloudTopKm.toFixed(1)} км
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-0.5 bg-slate-900/80 border border-slate-800 rounded-lg p-0.5">
            {(
              [
                ['auto', 'Авто'],
                [1, '1×'],
                [10, '10×'],
                [60, '60×'],
              ] as Array<[PlaybackSpeed, string]>
            ).map(([sp, lbl]) => (
              <button
                key={String(sp)}
                onClick={() => onChangeSpeed(sp)}
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                  speed === sp
                    ? 'bg-amber-500/25 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Logarithmic Scrubber */}
      <input
        type="range"
        min={0}
        max={1000}
        value={timeToSlider(timeSec)}
        onChange={(e) => onChangeTime(sliderToTime(Number(e.target.value)))}
        className="w-full"
      />

      {/* Quick Phase Jump Chips */}
      <div className="flex items-center justify-between gap-1 mt-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {PHASE_JUMPS.map((jump) => {
            const isNear =
              jump.sec === 0
                ? timeSec <= 0
                : timeSec > 0 && Math.abs(Math.log10(timeSec) - Math.log10(jump.sec)) < 0.22;
            return (
              <button
                key={jump.label}
                onClick={() => onChangeTime(jump.sec)}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors cursor-pointer ${
                  isNear
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                {jump.label}
              </button>
            );
          })}
        </div>
        <span className="hidden md:inline text-[10px] text-slate-500 truncate max-w-[260px]">
          {snapshot.phaseDescription}
        </span>
      </div>
    </div>
  );
};
