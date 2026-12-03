import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Clock,
  Cloud,
  Eye,
  Flame,
  Mountain,
  Radio,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  BlastEffects,
  DevicePreset,
  PointInspection,
  TimeSnapshot,
} from '../types/simulation';
import { getDevicePresets, getTreatiesHistory } from '../data/presets';
import {
  formatAreaKm2,
  formatDistanceKm,
  formatTimeSec,
  formatYield,
} from '../physics/nuclearModel';
import { useLanguage } from '../i18n/LanguageContext';

interface AnalyticsPanelProps {
  activePreset: DevicePreset | null;
  effects: BlastEffects;
  snapshot: TimeSnapshot;
  comparePreset: DevicePreset | null;
  compareEffects: BlastEffects | null;
  inspection: PointInspection | null;
  onClearObserver: () => void;
}

type TabId = 'effects' | 'scale' | 'history';

/**
 * Interactive SVG Atmospheric Cross-Section Diagram (0 .. 80 km)
 */
const AtmosphereCrossSection: React.FC<{
  effects: BlastEffects;
  snapshot: TimeSnapshot;
  compareEffects: BlastEffects | null;
  compareLabel: string | null;
}> = ({ effects, snapshot, compareEffects, compareLabel }) => {
  const { lang, t } = useLanguage();
  const kmUnit = t('km', 'км');

  const maxAltKm = Math.max(
    20,
    Math.ceil((Math.max(effects.cloud.topKm, compareEffects?.cloud.topKm ?? 0) * 1.15) / 10) * 10
  );
  const svgW = 286;
  const svgH = 290;
  const padTop = 18;
  const padBottom = 24;
  const plotH = svgH - padTop - padBottom;
  const groundY = svgH - padBottom;

  const altToY = (km: number) => groundY - (Math.min(maxAltKm, Math.max(0, km)) / maxAltKm) * plotH;

  // Horizontal scale proportional to vertical scale (mildly compressed for very wide clouds)
  const kmToPxX = (km: number) => {
    const pxPerKmY = plotH / maxAltKm;
    return Math.min(82, Math.max(4, km * pxPerKmY * 0.72));
  };

  const renderCloudSilhouette = (
    cx: number,
    topKm: number,
    baseKm: number,
    capRadiusKm: number,
    stemRadiusKm: number,
    fill: string,
    stroke: string,
    dashed = false
  ) => {
    const topY = altToY(topKm);
    const baseY = altToY(baseKm);
    const capH = Math.max(6, baseY - topY);
    const capRx = kmToPxX(capRadiusKm);
    const stemRx = Math.max(2.5, kmToPxX(stemRadiusKm));
    const capCy = topY + capH * 0.52;

    return (
      <g>
        {/* Stem */}
        <path
          d={`M ${cx - stemRx * 1.45} ${groundY}
              Q ${cx - stemRx * 0.8} ${(groundY + baseY) * 0.52} ${cx - stemRx * 1.05} ${baseY}
              L ${cx + stemRx * 1.05} ${baseY}
              Q ${cx + stemRx * 0.8} ${(groundY + baseY) * 0.52} ${cx + stemRx * 1.45} ${groundY} Z`}
          fill={fill}
          stroke={stroke}
          strokeWidth={1.1}
          strokeDasharray={dashed ? '3 2' : undefined}
        />
        {/* Cap */}
        <ellipse
          cx={cx}
          cy={capCy}
          rx={capRx}
          ry={capH * 0.5}
          fill={fill}
          stroke={stroke}
          strokeWidth={1.25}
          strokeDasharray={dashed ? '3 2' : undefined}
        />
      </g>
    );
  };

  const primaryCx = compareEffects ? 118 : 162;
  const compareCx = 224;
  const everestY = altToY(8.849);
  const airlinerY = altToY(11);
  const tropoY = altToY(12);
  const stratoY = altToY(50);

  return (
    <div className="rounded-xl bg-slate-950/75 border border-slate-800/85 p-2.5">
      <div className="flex items-center justify-between mb-1.5 px-0.5">
        <span className="text-[11px] font-semibold text-slate-300">
          {t('Atmospheric Profile (Side View)', 'Профиль атмосферы (вид сбоку)')}
        </span>
        <span className="font-mono text-[10px] text-amber-300">
          {t('Peak:', 'Пик:')} {effects.cloud.topKm.toFixed(1)} {kmUnit}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full h-auto rounded-lg overflow-hidden"
      >
        <defs>
          <linearGradient id="atmoSky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#03050c" />
            <stop offset="45%" stopColor="#0b1529" />
            <stop offset="85%" stopColor="#162844" />
            <stop offset="100%" stopColor="#1e3654" />
          </linearGradient>
          <linearGradient id="cloudGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(254, 243, 199, 0.85)" />
            <stop offset="55%" stopColor="rgba(245, 158, 11, 0.52)" />
            <stop offset="100%" stopColor="rgba(180, 83, 9, 0.35)" />
          </linearGradient>
        </defs>

        <rect x="0" y="0" width={svgW} height={svgH} fill="url(#atmoSky)" />

        {/* Atmospheric boundary bands */}
        {maxAltKm >= 50 && (
          <g>
            <line
              x1="34"
              y1={stratoY}
              x2={svgW - 6}
              y2={stratoY}
              stroke="rgba(148,163,184,0.22)"
              strokeDasharray="3 3"
            />
            <text x="38" y={stratoY - 4} fill="#64748b" fontSize="8" fontFamily="JetBrains Mono">
              {t('MESOSPHERE (>50 km)', 'МЕЗОСФЕРА (>50 км)')}
            </text>
          </g>
        )}

        <line
          x1="34"
          y1={tropoY}
          x2={svgW - 6}
          y2={tropoY}
          stroke="rgba(56,189,248,0.25)"
          strokeDasharray="2 3"
        />
        <text x="38" y={tropoY - 4} fill="#38bdf8" opacity="0.7" fontSize="8" fontFamily="JetBrains Mono">
          {t('STRATOSPHERE (>12 km)', 'СТРАТОСФЕРА (>12 км)')}
        </text>

        {/* Left altitude ruler */}
        <line x1="32" y1={padTop} x2="32" y2={groundY} stroke="rgba(148,163,184,0.35)" />
        {[0, 10, 20, 30, 40, 50, 60, 70, 80]
          .filter((km) => km <= maxAltKm)
          .map((km) => {
            const y = altToY(km);
            return (
              <g key={km}>
                <line x1="28" y1={y} x2="34" y2={y} stroke="rgba(148,163,184,0.45)" />
                <text
                  x="25"
                  y={y + 3}
                  textAnchor="end"
                  fill="#94a3b8"
                  fontSize="8"
                  fontFamily="JetBrains Mono"
                >
                  {km}
                </text>
              </g>
            );
          })}
        <text x="8" y={padTop - 4} fill="#64748b" fontSize="8" fontFamily="JetBrains Mono">
          {kmUnit}
        </text>

        {/* Reference landmark: Mount Everest (8.85 km) */}
        <g>
          <polygon
            points={`40,${groundY} 54,${everestY} 68,${groundY}`}
            fill="rgba(16, 185, 129, 0.38)"
            stroke="#10b981"
            strokeWidth="1"
          />
          <text x="41" y={everestY - 3} fill="#34d399" fontSize="7.5" fontFamily="Inter">
            {t('Everest 8.8 km', 'Эверест 8.8 км')}
          </text>
        </g>

        {/* Reference landmark: Airliner (11 km) */}
        <g>
          <line
            x1={svgW - 76}
            y1={airlinerY}
            x2={svgW - 8}
            y2={airlinerY}
            stroke="rgba(125,211,252,0.4)"
            strokeWidth="0.9"
          />
          <text
            x={svgW - 8}
            y={airlinerY - 3}
            textAnchor="end"
            fill="#7dd3fc"
            fontSize="7.5"
            fontFamily="Inter"
          >
            {t('Airliner 11 km', 'Самолёт 11 км')}
          </text>
        </g>

        {/* Detonation altitude (HOB) indicator */}
        {(() => {
          const hobKm = effects.effectiveHobM / 1000;
          const hobY = altToY(hobKm);
          const isAir = hobKm > 0;
          return (
            <g>
              {isAir && (
                <line
                  x1={primaryCx}
                  y1={groundY}
                  x2={primaryCx}
                  y2={hobY}
                  stroke="rgba(254, 240, 138, 0.7)"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
              )}
              <circle
                cx={primaryCx}
                cy={hobY}
                r="3"
                fill={isAir ? '#fef08a' : '#c084fc'}
                stroke="#070b14"
                strokeWidth="1"
              />
              <text
                x={primaryCx + 6}
                y={Math.min(groundY - 4, hobY + 3)}
                fill={isAir ? '#fef08a' : '#d8b4fe'}
                fontSize="7.5"
                fontFamily="JetBrains Mono"
              >
                {isAir
                  ? t(`Burst ${hobKm.toFixed(1)} km`, `Подрыв ${hobKm.toFixed(1)} км`)
                  : t('Surface 0 m', 'Наземный 0 м')}
              </text>
            </g>
          );
        })()}

        {/* Final stabilized cloud dashed outline */}
        {renderCloudSilhouette(
          primaryCx,
          effects.cloud.topKm,
          effects.cloud.baseKm,
          effects.cloud.capRadiusKm,
          effects.cloud.stemRadiusKm,
          'rgba(245, 158, 11, 0.08)',
          'rgba(251, 191, 36, 0.45)',
          true
        )}

        {/* Live cloud at current timeline T */}
        {snapshot.cloudProgress > 0.02 &&
          renderCloudSilhouette(
            primaryCx,
            snapshot.cloudTopKm,
            snapshot.cloudBaseKm,
            snapshot.cloudCapRadiusKm,
            snapshot.cloudStemRadiusKm,
            'url(#cloudGrad)',
            '#fbbf24',
            false
          )}

        {/* Cloud summit callout */}
        <line
          x1={primaryCx}
          y1={altToY(effects.cloud.topKm)}
          x2={34}
          y2={altToY(effects.cloud.topKm)}
          stroke="rgba(251,191,36,0.55)"
          strokeDasharray="2 2"
        />
        <circle cx={primaryCx} cy={altToY(effects.cloud.topKm)} r="2.5" fill="#fbbf24" />

        {/* Comparison Cloud Silhouette */}
        {compareEffects &&
          renderCloudSilhouette(
            compareCx,
            compareEffects.cloud.topKm,
            compareEffects.cloud.baseKm,
            compareEffects.cloud.capRadiusKm,
            compareEffects.cloud.stemRadiusKm,
            'rgba(56, 189, 248, 0.22)',
            '#38bdf8',
            false
          )}

        {/* Ground line */}
        <rect x="0" y={groundY} width={svgW} height={padBottom} fill="#0c121e" />
        <line x1="0" y1={groundY} x2={svgW} y2={groundY} stroke="rgba(148,163,184,0.4)" />

        <text
          x={primaryCx}
          y={svgH - 8}
          textAnchor="middle"
          fill="#fbbf24"
          fontSize="8.5"
          fontFamily="JetBrains Mono"
        >
          {formatYield(effects.yieldKt, lang)} ({effects.cloud.topKm.toFixed(0)} {kmUnit})
        </text>
        {compareEffects && compareLabel && (
          <text
            x={compareCx}
            y={svgH - 8}
            textAnchor="middle"
            fill="#38bdf8"
            fontSize="8.5"
            fontFamily="JetBrains Mono"
          >
            {formatYield(compareEffects.yieldKt, lang)} ({compareEffects.cloud.topKm.toFixed(0)}{' '}
            {kmUnit})
          </text>
        )}
      </svg>
    </div>
  );
};

export const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  activePreset,
  effects,
  snapshot,
  comparePreset,
  compareEffects,
  inspection,
  onClearObserver,
}) => {
  const { lang, isEn, t } = useLanguage();
  const numLocale = isEn ? 'en-US' : 'ru-RU';
  const kmUnit = t('km', 'км');
  const [tab, setTab] = useState<TabId>('effects');

  const devicePresets = getDevicePresets(lang);
  const treatiesHistory = getTreatiesHistory(lang);

  // Nearest historical preset for context if user moved yield slider manually
  const contextPreset =
    activePreset ??
    devicePresets.reduce((best, item) =>
      Math.abs(Math.log10(item.yieldKt) - Math.log10(effects.yieldKt)) <
      Math.abs(Math.log10(best.yieldKt) - Math.log10(effects.yieldKt))
        ? item
        : best
    );

  const moderateZone = effects.zones.find((z) => z.id === 'moderateBlast')!;
  const everestRatio = effects.cloud.topKm / 8.849;

  return (
    <aside className="w-[296px] min-[1400px]:w-[356px] h-full flex flex-col bg-[#0b0f19] border-l border-slate-800/80 overflow-hidden shrink-0 z-20">
      {/* Tabs Header */}
      <div className="grid grid-cols-3 gap-1 p-2 border-b border-slate-800/80 bg-slate-950/50">
        {(
          [
            ['effects', t('Effects', 'Последствия'), Activity],
            ['scale', t('Scale', 'Масштаб'), Mountain],
            ['history', t('History', 'История'), BookOpen],
          ] as Array<[TabId, string, React.FC<{ className?: string }>]>
        ).map(([id, label, Icon]) => {
          const active = tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                active
                  ? 'bg-slate-800 text-amber-300 border border-slate-700/80 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/70 border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Tab Content */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
        {tab === 'effects' && (
          <>
            {/* 4 Key Metrics Cards */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-slate-900/65 border border-slate-800/80 p-2.5">
                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                  <Flame className="w-3 h-3 text-yellow-300 shrink-0" />
                  <span className="truncate">{t('Fireball (Ø)', 'Огненный шар (Ø)')}</span>
                </div>
                <div className="font-mono text-base font-bold text-yellow-200 mt-0.5">
                  {formatDistanceKm(effects.fireballRadiusKm * 2, lang)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {t('Glow', 'Свечение')} ~{formatTimeSec(effects.fireballDurationSec, lang)}
                </div>
              </div>

              <div className="rounded-xl bg-slate-900/65 border border-slate-800/80 p-2.5">
                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                  <Cloud className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">{t('Cloud Altitude', 'Высота облака')}</span>
                </div>
                <div className="font-mono text-base font-bold text-amber-300 mt-0.5">
                  {effects.cloud.topKm.toFixed(1)} {kmUnit}
                </div>
                <div className="text-[10px] text-slate-500">
                  {t('Cap Ø', 'Шляпка Ø')} ~{(effects.cloud.capRadiusKm * 2).toFixed(0)} {kmUnit}
                </div>
              </div>

              <div className="rounded-xl bg-slate-900/65 border border-slate-800/80 p-2.5">
                <div className="text-[10px] text-slate-400 truncate">
                  {t('5 psi Zone (Area)', 'Зона 5 psi (площадь)')}
                </div>
                <div className="font-mono text-base font-bold text-orange-400 mt-0.5">
                  {formatAreaKm2(moderateZone.areaKm2, lang)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {t('Radius', 'Радиус')} {formatDistanceKm(moderateZone.radiusKm, lang)}
                </div>
              </div>

              <div className="rounded-xl bg-slate-900/65 border border-slate-800/80 p-2.5">
                <div className="text-[10px] text-slate-400 truncate">
                  {t('Window Break (1 psi)', 'Выбитые стёкла (1 psi)')}
                </div>
                <div className="font-mono text-base font-bold text-sky-300 mt-0.5">
                  {formatDistanceKm(effects.lightBlastRadiusKm, lang)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {effects.distantWindowBreakKm
                    ? t(
                        `Ducting ~${Math.round(effects.distantWindowBreakKm)} km`,
                        `Эхо до ~${Math.round(effects.distantWindowBreakKm)} км`
                      )
                    : `${t('Area', 'Площадь')} ${formatAreaKm2(
                        Math.PI * effects.lightBlastRadiusKm ** 2,
                        lang
                      )}`}
                </div>
              </div>
            </div>

            {/* Point Inspector Card */}
            <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/20 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                  <Eye className="w-3.5 h-3.5" />
                  <span>{t('Observer Point', 'Точка наблюдателя')}</span>
                </div>
                {inspection && (
                  <button
                    onClick={onClearObserver}
                    className="p-0.5 rounded text-slate-400 hover:text-white cursor-pointer"
                    title={t('Remove observer marker', 'Убрать маркер наблюдателя')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {inspection ? (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="bg-slate-950/60 rounded-lg p-2 border border-slate-800/80">
                      <div className="text-[10px] text-slate-400">
                        {t('Distance', 'Дистанция')}
                      </div>
                      <div className="font-mono text-sm font-bold text-cyan-200">
                        {formatDistanceKm(inspection.distanceKm, lang)}
                      </div>
                    </div>
                    <div className="bg-slate-950/60 rounded-lg p-2 border border-slate-800/80">
                      <div className="text-[10px] text-slate-400 flex items-center gap-1">
                        <Clock className="w-2.5 h-2.5" />
                        {t('Shock Arrival', 'Приход волны')}
                      </div>
                      <div className="font-mono text-sm font-bold text-amber-200">
                        {formatTimeSec(inspection.shockArrivalSec, lang)}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] px-2 py-1 rounded-lg bg-slate-950/50 border border-slate-800/70">
                    <span className="text-slate-400">
                      {t('At', 'На отметке')} T+{formatTimeSec(snapshot.timeSec, lang)}:
                    </span>
                    <span
                      className={`font-semibold ${
                        snapshot.timeSec <= 0
                          ? 'text-slate-400'
                          : inspection.shockPassedAtTime
                            ? 'text-red-400'
                            : 'text-emerald-400'
                      }`}
                    >
                      {snapshot.timeSec <= 0
                        ? t('Pre-detonation', 'До детонации')
                        : inspection.shockPassedAtTime
                          ? t('Shockwave passed', 'Волна уже прошла')
                          : t('Wave en route', 'Волна ещё в пути')}
                    </span>
                  </div>

                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">
                        {t('Peak Overpressure:', 'Избыточное давление:')}
                      </span>
                      <span className="font-mono text-slate-200 font-semibold">
                        {inspection.overpressureKpa >= 10
                          ? `${Math.round(inspection.overpressureKpa)} ${t('kPa', 'кПа')}`
                          : `${inspection.overpressureKpa.toFixed(1)} ${t('kPa', 'кПа')}`}{' '}
                        ({inspection.overpressurePsi.toFixed(1)} psi)
                      </span>
                    </div>
                    <p className="text-slate-200 leading-snug bg-slate-900/70 rounded-lg px-2.5 py-1.5 border border-slate-800/80">
                      {inspection.blastEffectLabel}
                    </p>

                    <div className="flex justify-between gap-2 pt-1">
                      <span className="text-slate-400">
                        {t('Thermal Fluence:', 'Тепловой импульс:')}
                      </span>
                      <span className="font-mono text-amber-300 font-semibold">
                        {inspection.thermalFluenceCalCm2 >= 10
                          ? `${Math.round(inspection.thermalFluenceCalCm2)} ${t('cal/cm²', 'кал/см²')}`
                          : `${inspection.thermalFluenceCalCm2.toFixed(1)} ${t('cal/cm²', 'кал/см²')}`}
                      </span>
                    </div>
                    <p className="text-slate-300 leading-snug text-[10.5px]">
                      {inspection.thermalEffectLabel}
                    </p>

                    <div className="pt-1.5 border-t border-cyan-500/20 flex justify-between text-[10.5px] text-cyan-200/85">
                      <span>{t('Cloud on Horizon:', 'Облако на горизонте:')}</span>
                      <span className="font-mono font-semibold">
                        {t('elev', 'угол')} {inspection.cloudTopAngularDeg.toFixed(1)}° (
                        {t('fireball', 'шар')} {inspection.fireballAngularDeg.toFixed(1)}°)
                      </span>
                    </div>

                    {inspection.inFalloutZone && (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-purple-500/15 border border-purple-500/40 text-purple-200 text-[10.5px] flex items-start gap-1.5">
                        <Radio className="w-3.5 h-3.5 text-purple-400 shrink-0 mt-0.5" />
                        <span>
                          {t(
                            'Inside downwind fallout plume:',
                            'Точка попадает в шлейф осадков:'
                          )}{' '}
                          <strong>{inspection.inFalloutZone.doseRate}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {t(
                    'Click anywhere on the map in "Inspector" mode to calculate shockwave arrival time, overpressure, thermal fluence, and angular cloud height from that location.',
                    'Нажмите на любую точку на карте в режиме «Инспектор», чтобы увидеть время прихода ударной волны, давление, тепловой импульс и угловой размер облака с этого места.'
                  )}
                </p>
              )}
            </div>

            {/* Detailed Zones List */}
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t('Impact Zones', 'Зоны поражения')}
              </h3>
              {effects.zones.map((z) => (
                <div
                  key={z.id}
                  className="rounded-xl bg-slate-900/55 border border-slate-800/80 p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: z.color }}
                      />
                      <span className="text-xs font-semibold text-slate-200 truncate">
                        {z.label}
                      </span>
                    </div>
                    <span className="font-mono text-xs font-bold text-slate-100 shrink-0">
                      {formatDistanceKm(z.radiusKm, lang)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 pl-4.5">
                    <span>{z.threshold}</span>
                    <span>A = {formatAreaKm2(z.areaKm2, lang)}</span>
                  </div>
                  <p className="text-[10.5px] text-slate-400 leading-snug pt-0.5">
                    {z.description}
                  </p>
                </div>
              ))}

              {/* Fallout Note */}
              {effects.falloutZones.length > 0 ? (
                <div className="rounded-xl bg-purple-950/25 border border-purple-500/35 p-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-purple-200 flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5 text-purple-400" />
                      {t('Radioactive Fallout Plume', 'Радиоактивный шлейф')}
                    </span>
                    <span className="font-mono text-xs font-bold text-purple-300">
                      {t('up to', 'до')}{' '}
                      {formatDistanceKm(
                        effects.falloutZones[effects.falloutZones.length - 1]
                          .downwindLengthKm,
                        lang
                      )}
                    </span>
                  </div>
                  <p className="text-[10.5px] text-purple-200/75 leading-snug">
                    {t(
                      'Surface and low-altitude bursts loft millions of tons of irradiated soil into the cloud, creating a hazardous downwind fallout footprint.',
                      'При наземном или низком подрыве в облако втягиваются миллионы тонн грунта, формируя опасный след заражения по направлению ветра.'
                    )}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl bg-slate-900/40 border border-slate-800/70 p-2.5 text-[10.5px] text-slate-400 leading-snug">
                  <strong className="text-slate-300">
                    {t('Local Fallout:', 'Локальные осадки:')}
                  </strong>{' '}
                  {t(
                    'At this airburst altitude the fireball clears the surface, keeping local fallout minimal. Switch to "Surface" to compare (as in Castle Bravo).',
                    'при данном воздушном подрыве огненный шар не касается грунта, поэтому локальный радиоактивный шлейф минимален. Переключите на «Наземный», чтобы увидеть разницу (как в испытании Castle Bravo).'
                  )}
                </div>
              )}

              {effects.distantWindowBreakKm && (
                <div className="rounded-xl bg-amber-950/20 border border-amber-500/30 p-2.5 flex items-start gap-2 text-[10.5px] text-amber-200/85 leading-snug">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>
                      {t('Long-Range Multi-Megaton Ducting:', 'Дальний эффект сверхмощного взрыва:')}
                    </strong>{' '}
                    {t(
                      `Upper-atmosphere acoustic refraction can shatter windows up to ~${Math.round(
                        effects.distantWindowBreakKm
                      )} km away and send pressure waves circling the Earth.`,
                      `за счёт отражения ударной волны от верхних слоёв атмосферы стёкла могут выбиваться на дистанции до ~${Math.round(
                        effects.distantWindowBreakKm
                      )} км, а атмосферная волна способна обогнуть земной шар.`
                    )}
                  </span>
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'scale' && (
          <>
            <AtmosphereCrossSection
              effects={effects}
              snapshot={snapshot}
              compareEffects={compareEffects}
              compareLabel={comparePreset?.shortName ?? null}
            />

            {/* Energy & Scale Equivalents */}
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                {t('Sense of Scale', 'Ощущение масштаба')}
              </h3>

              <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-3 space-y-2.5 text-xs">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-slate-400">
                    {t('In Hiroshima Bombs (15 kt)', 'В бомбах «Хиросима» (15 кт)')}
                  </span>
                  <span className="font-mono font-bold text-amber-300">
                    {effects.hiroshimaEquivalent >= 10
                      ? `×${Math.round(effects.hiroshimaEquivalent).toLocaleString(numLocale)}`
                      : `×${effects.hiroshimaEquivalent.toFixed(2)}`}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-slate-400">
                    {t('Cloud Height vs Mt. Everest', 'Высота облака к Эвересту')}
                  </span>
                  <span className="font-mono font-bold text-emerald-300">
                    ×{everestRatio.toFixed(1)} ({effects.cloud.topKm.toFixed(1)} {kmUnit})
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-slate-400">
                    {t('vs All WWII Explosives (~3 Mt)', 'Ко всем бомбам 2-й мировой (~3 Мт)')}
                  </span>
                  <span className="font-mono font-bold text-orange-300">
                    {effects.ww2TotalRatio >= 1
                      ? `×${effects.ww2TotalRatio.toFixed(1)}`
                      : `${(effects.ww2TotalRatio * 100).toFixed(2)}%`}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-slate-400">
                    {t('TNT Equivalent', 'Эквивалент тротила (ТНТ)')}
                  </span>
                  <span className="font-mono font-semibold text-slate-200">
                    {Math.round(effects.yieldKt * 1000).toLocaleString(numLocale)} {t('t', 'т')}
                  </span>
                </div>
              </div>

              {compareEffects && comparePreset && (
                <div className="rounded-xl bg-sky-950/25 border border-sky-500/35 p-3 space-y-2 text-xs">
                  <div className="font-semibold text-sky-300">
                    {t('Compared with:', 'Сравнение с:')} {comparePreset.name}
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">{t('Yield Ratio:', 'Отношение энергий:')}</span>
                    <span className="font-mono font-bold text-sky-200">
                      {effects.yieldKt >= compareEffects.yieldKt
                        ? t(
                            `${(effects.yieldKt / compareEffects.yieldKt).toFixed(1)}× stronger`,
                            `в ${(effects.yieldKt / compareEffects.yieldKt).toFixed(1)}× мощнее`
                          )
                        : t(
                            `${(compareEffects.yieldKt / effects.yieldKt).toFixed(1)}× smaller`,
                            `в ${(compareEffects.yieldKt / effects.yieldKt).toFixed(1)}× слабее`
                          )}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">{t('5 psi Area:', 'Площадь 5 psi:')}</span>
                    <span className="font-mono text-slate-200">
                      {formatAreaKm2(moderateZone.areaKm2, lang)} vs{' '}
                      {formatAreaKm2(
                        compareEffects.zones.find((z) => z.id === 'moderateBlast')!
                          .areaKm2,
                        lang
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-400">{t('Cloud Top:', 'Высота облака:')}</span>
                    <span className="font-mono text-slate-200">
                      {effects.cloud.topKm.toFixed(1)} {kmUnit} vs{' '}
                      {compareEffects.cloud.topKm.toFixed(1)} {kmUnit}
                    </span>
                  </div>
                </div>
              )}

              <div className="rounded-xl bg-slate-900/45 border border-slate-800/70 p-3 text-[11px] text-slate-400 leading-relaxed">
                <strong className="text-slate-200">
                  {t(
                    'Why does blast radius grow slower than yield?',
                    'Почему радиус растёт медленнее мощности?'
                  )}
                </strong>
                <br />
                {t(
                  'Blast energy expands into three-dimensional volume, so radius scales with the cube root of yield (a 1,000× jump in yield increases blast radius 10× and damaged area 100×).',
                  'Энергия ударной волны распределяется в трёхмерном объёме, поэтому радиус разрушений растёт пропорционально кубическому корню из мощности (увеличение мощности в 1 000 раз увеличивает радиус ударной волны в 10 раз, но площадь разрушений — уже в 100 раз).'
                )}
              </div>
            </div>
          </>
        )}

        {tab === 'history' && (
          <>
            {/* Selected Historical Dossier */}
            <div className="rounded-xl bg-slate-900/65 border border-slate-800/80 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-amber-400">
                    {activePreset
                      ? t('Historical Dossier', 'Историческое досье')
                      : t('Closest Reference Class', 'Ближайший аналог')}
                  </span>
                  <h3 className="text-sm font-bold text-slate-100 mt-0.5">
                    {contextPreset.name}
                  </h3>
                </div>
                {contextPreset.year && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-800 font-mono text-xs text-slate-300">
                    {contextPreset.year}
                  </span>
                )}
              </div>

              {(contextPreset.testSite || contextPreset.carrier) && (
                <div className="text-[11px] text-slate-400 space-y-0.5 bg-slate-950/60 rounded-lg p-2 border border-slate-800/70">
                  {contextPreset.testSite && (
                    <div>
                      <span className="text-slate-500">{t('Site:', 'Место:')}</span>{' '}
                      {contextPreset.testSite}
                    </div>
                  )}
                  {contextPreset.carrier && (
                    <div>
                      <span className="text-slate-500">{t('Delivery:', 'Носитель:')}</span>{' '}
                      {contextPreset.carrier}
                    </div>
                  )}
                </div>
              )}

              <p className="text-[11.5px] text-slate-300 leading-relaxed">
                {contextPreset.summary}
              </p>

              <ul className="space-y-1.5 pt-1">
                {contextPreset.historicalFacts.map((fact, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2 text-[11px] text-slate-300 leading-snug"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 mt-1.5 shrink-0" />
                    <span>{fact}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Treaties & Deterrence Context */}
            <div className="space-y-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-emerald-400" />
                {t('Why Nuclear Testing Was Halted', 'Почему испытания были прекращены')}
              </h3>
              {treatiesHistory.map((item) => (
                <div
                  key={item.year}
                  className="rounded-xl bg-slate-900/50 border border-slate-800/80 p-3 space-y-1"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      {item.year}
                    </span>
                    <span className="text-xs font-semibold text-slate-200 leading-tight">
                      {item.title}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed pt-0.5">
                    {item.text}
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
