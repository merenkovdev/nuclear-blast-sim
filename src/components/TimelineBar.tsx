import React from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { TimeSnapshot } from '../types/simulation';
import { formatDistanceKm, formatTimeSec } from '../physics/nuclearModel';
import { useLanguage } from '../i18n/LanguageContext';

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
  const { lang, t } = useLanguage();

  const phaseJumps: Array<{ label: string; sec: number }> = [
    { label: t('0 s (Start)', '0 с (Старт)'), sec: 0 },
    { label: t('Flash', 'Вспышка'), sec: 0.15 },
    { label: t('Fireball (6 s)', 'Шар (6 с)'), sec: 6 },
    { label: t('Blast (1m)', 'Волна (1 мин)'), sec: 60 },
    { label: t('Cloud Peak (10m)', 'Пик облака (10 мин)'), sec: 600 },
    { label: t('Fallout (3h)', 'Осадки (3 ч)'), sec: 10800 },
  ];

  return (
    <div className="w-full shrink-0 border-t border-slate-800/80 bg-[#090d16]/98 px-3.5 py-2 z-20">
      <div className="max-w-[920px] mx-auto">
        {/* Top Row: Controls, Live Time, Phase Badge & Live Telemetry */}
        <div className="flex items-center justify-between gap-2 mb-1.5 whitespace-nowrap">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              onClick={onTogglePlay}
              className="w-7 h-7 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 flex items-center justify-center shrink-0 shadow-[0_0_14px_rgba(245,158,11,0.4)] transition-all cursor-pointer"
              title={
                isPlaying
                  ? t('Pause (Space)', 'Пауза (Пробел)')
                  : t('Play simulation (Space)', 'Запустить симуляцию (Пробел)')
              }
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </button>

            <button
              onClick={onReset}
              className="w-7 h-7 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center shrink-0 border border-slate-700/60 transition-colors cursor-pointer"
              title={t('Reset & replay from T+0 (R)', 'Сбросить к моменту детонации (R)')}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <span className="font-mono text-xs @[560px]:text-sm font-bold text-amber-300 tabular-nums ml-1 shrink-0">
              T+{formatTimeSec(timeSec, lang)}
            </span>

            <span className="hidden @[440px]:inline-block text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-800/90 border border-slate-700/70 text-slate-200 truncate max-w-[155px] @[700px]:max-w-[240px]">
              {snapshot.phaseTitle}
            </span>
          </div>

          {/* Live Telemetry & Speed */}
          <div className="flex items-center gap-2.5 text-[11px] shrink-0">
            <div className="hidden @[640px]:flex items-center gap-3 font-mono text-slate-400">
              <span>
                {t('Shock:', 'Волна:')}{' '}
                <strong className="text-sky-300">
                  {formatDistanceKm(snapshot.shockwaveRadiusKm, lang)}
                </strong>
              </span>
              <span>
                {t('Cloud:', 'Облако:')}{' '}
                <strong className="text-amber-200">
                  {snapshot.cloudTopKm.toFixed(1)} {t('km', 'км')}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-0.5 bg-slate-900/80 border border-slate-800 rounded-lg p-0.5">
              {(
                [
                  ['auto', t('Auto', 'Авто')],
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
          className="w-full block"
        />

        {/* Quick Phase Jump Chips */}
        <div className="flex items-center justify-between gap-2 mt-1">
          <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar">
            {phaseJumps.map((jump) => {
              const isNear =
                jump.sec === 0
                  ? timeSec <= 0
                  : timeSec > 0 && Math.abs(Math.log10(timeSec) - Math.log10(jump.sec)) < 0.22;
              return (
                <button
                  key={jump.label}
                  onClick={() => onChangeTime(jump.sec)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-medium shrink-0 transition-colors cursor-pointer ${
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
          <span className="hidden @[800px]:inline text-[10px] text-slate-500 truncate max-w-[260px]">
            {snapshot.phaseDescription}
          </span>
        </div>
      </div>
    </div>
  );
};
