import React from 'react';
import {
  Flame,
  GitCompare,
  Layers,
  MapPin,
  Sliders,
  Wind,
} from 'lucide-react';
import {
  BlastEffects,
  BurstType,
  DevicePreset,
  LayerVisibility,
  LocationPreset,
  SimulationParams,
} from '../types/simulation';
import { getDevicePresets, getLocationPresets } from '../data/presets';
import { formatYield } from '../physics/nuclearModel';
import { useLanguage } from '../i18n/LanguageContext';

interface ControlPanelProps {
  params: SimulationParams;
  effects: BlastEffects;
  layers: LayerVisibility;
  comparePresetId: string | null;
  onSelectPreset: (preset: DevicePreset) => void;
  onSelectLocation: (loc: LocationPreset) => void;
  onChangeYield: (yieldKt: number) => void;
  onChangeBurstType: (type: BurstType) => void;
  onChangeHob: (hobM: number) => void;
  onChangeWind: (speedKmh: number, directionDeg: number) => void;
  onChangeComparePreset: (presetId: string | null) => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
}

// Logarithmic slider mapping: 0..1000 <-> 0.5 kt .. 100 000 kt (100 Mt)
const MIN_LOG = Math.log10(0.5);
const MAX_LOG = Math.log10(100000);

function yieldToSlider(kt: number): number {
  const clamped = Math.min(100000, Math.max(0.5, kt));
  return Math.round(((Math.log10(clamped) - MIN_LOG) / (MAX_LOG - MIN_LOG)) * 1000);
}

function sliderToYield(val: number): number {
  const raw = Math.pow(10, MIN_LOG + (val / 1000) * (MAX_LOG - MIN_LOG));
  if (raw < 10) return Math.round(raw * 10) / 10;
  if (raw < 100) return Math.round(raw);
  if (raw < 1000) return Math.round(raw / 10) * 10;
  if (raw < 10000) return Math.round(raw / 100) * 100;
  return Math.round(raw / 1000) * 1000;
}

const COMPASS_EN = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const COMPASS_RU = ['С', 'СВ', 'В', 'ЮВ', 'Ю', 'ЮЗ', 'З', 'СЗ'];

function getCompassName(deg: number, isEn: boolean): string {
  const idx = Math.round((deg % 360) / 45) % 8;
  return isEn ? COMPASS_EN[idx] : COMPASS_RU[idx];
}

export const ControlPanel: React.FC<ControlPanelProps> = ({
  params,
  effects,
  layers,
  comparePresetId,
  onSelectPreset,
  onSelectLocation,
  onChangeYield,
  onChangeBurstType,
  onChangeHob,
  onChangeWind,
  onChangeComparePreset,
  onToggleLayer,
}) => {
  const { lang, isEn, t } = useLanguage();
  const numLocale = isEn ? 'en-US' : 'ru-RU';
  const devicePresets = getDevicePresets(lang);
  const locationPresets = getLocationPresets(lang);

  const testSites = locationPresets.filter((l) => l.category === 'test-site');
  const historicalStrikes = locationPresets.filter(
    (l) => l.category === 'historical-strike'
  );

  return (
    <aside className="w-[276px] min-[1400px]:w-[324px] h-full flex flex-col bg-[#0b0f19] border-r border-slate-800/80 overflow-hidden shrink-0 z-20">
      <div className="flex-1 overflow-y-auto px-3.5 min-[1400px]:px-4 py-3.5 space-y-5">
        {/* Section 1: Historical Device Presets */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <Flame className="w-3.5 h-3.5 text-amber-400" />
              {t('Warheads & Historical Tests', 'Заряды и испытания')}
            </h2>
            <span className="text-[10px] font-mono text-slate-500">
              {devicePresets.length} {t('presets', 'пресетов')}
            </span>
          </div>

          <div className="space-y-1.5">
            {devicePresets.map((preset) => {
              const active = params.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  onClick={() => onSelectPreset(preset)}
                  className={`w-full text-left px-3 py-2 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? 'bg-amber-500/14 border-amber-500/50 shadow-[0_0_20px_rgba(245,158,11,0.1)]'
                      : 'bg-slate-900/55 border-slate-800/80 hover:border-slate-700 hover:bg-slate-800/55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-semibold leading-tight ${
                        active ? 'text-amber-200' : 'text-slate-200'
                      }`}
                    >
                      {preset.name}
                    </span>
                    <span
                      className={`font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ${
                        active
                          ? 'bg-amber-500/25 text-amber-300'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {formatYield(preset.yieldKt, lang)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between mt-0.5 text-[10px] text-slate-400">
                    <span className="truncate">{preset.subtitle}</span>
                    {preset.year && (
                      <span className="font-mono text-slate-500 ml-2 shrink-0">
                        {preset.year}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Section 2: Yield & Burst Parameters */}
        <section className="pt-3 border-t border-slate-800/80 space-y-3.5">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Sliders className="w-3.5 h-3.5 text-amber-400" />
            {t('Detonation Parameters', 'Параметры взрыва')}
          </h2>

          {/* Logarithmic Yield Slider */}
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3">
            <div className="flex items-baseline justify-between mb-1.5">
              <span className="text-xs text-slate-300">
                {t('Explosive Yield', 'Мощность заряда')}
              </span>
              <span className="font-mono text-sm font-bold text-amber-400">
                {formatYield(params.yieldKt, lang)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1000}
              value={yieldToSlider(params.yieldKt)}
              onChange={(e) => onChangeYield(sliderToYield(Number(e.target.value)))}
              className="w-full"
            />
            <div className="flex justify-between text-[9px] font-mono text-slate-500 mt-1">
              <span>{t('0.5 kt', '0.5 кт')}</span>
              <span>{t('15 kt', '15 кт')}</span>
              <span>{t('1 Mt', '1 Мт')}</span>
              <span>{t('50 Mt', '50 Мт')}</span>
              <span>{t('100 Mt', '100 Мт')}</span>
            </div>
          </div>

          {/* Burst Type & Height of Burst */}
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-1 bg-slate-950/70 p-1 rounded-lg">
              <button
                onClick={() => onChangeBurstType('airburst')}
                className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  params.burstType === 'airburst'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {t('Airburst', 'Воздушный')}
              </button>
              <button
                onClick={() => onChangeBurstType('surface')}
                className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  params.burstType === 'surface'
                    ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {t('Surface', 'Наземный')}
              </button>
            </div>

            {params.burstType === 'airburst' && (
              <div>
                <div className="flex items-baseline justify-between mb-1">
                  <span className="text-xs text-slate-400">
                    {t('Height of Burst', 'Высота подрыва')}
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-200">
                    {params.heightOfBurstM.toLocaleString(numLocale)} {t('m', 'м')}
                  </span>
                </div>
                <input
                  type="range"
                  min={100}
                  max={10000}
                  step={100}
                  value={params.heightOfBurstM}
                  onChange={(e) => onChangeHob(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            )}

            <div
              className={`text-[10.5px] leading-snug px-2.5 py-1.5 rounded-lg border ${
                effects.falloutFactor > 0.25
                  ? 'bg-purple-500/10 border-purple-500/30 text-purple-200'
                  : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
              }`}
            >
              {effects.falloutFactor > 0.25 ? (
                <span>
                  {t(
                    'Fireball contacts the surface → soil vaporization and heavy downwind radioactive fallout.',
                    'Огненный шар касается поверхности → испарение грунта и сильный радиоактивный шлейф по ветру.'
                  )}
                </span>
              ) : (
                <span>
                  {t(
                    'Airburst clears fireball radius → wider blast Mach stem, minimal local fallout.',
                    'Воздушный подрыв выше радиуса огненного шара → максимум ударной волны, минимум локальных осадков.'
                  )}
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Section 3: Location Picker */}
        <section className="pt-3 border-t border-slate-800/80 space-y-2">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <MapPin className="w-3.5 h-3.5 text-amber-400" />
            {t('Historical Blast Sites', 'Исторические места взрывов')}
          </h2>

          <div className="space-y-1.5">
            <div className="text-[10px] text-slate-500 font-medium">
              {t('Nuclear Test Sites', 'Испытательные полигоны')}
            </div>
            <div className="flex flex-wrap gap-1">
              {testSites.map((loc) => (
                <button
                  key={loc.id}
                  onClick={() => onSelectLocation(loc)}
                  className="px-2 py-1 rounded-lg bg-slate-900/75 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/40 text-[11px] text-slate-300 hover:text-amber-200 transition-colors cursor-pointer"
                  title={loc.note}
                >
                  {loc.name.split(' (')[0]}
                </button>
              ))}
            </div>
            <div className="text-[10px] text-slate-500 font-medium pt-1">
              {t('Wartime Bombings (1945)', 'Боевое применение (1945)')}
            </div>
            <div className="flex flex-wrap gap-1">
              {historicalStrikes.map((loc) => (
                <button
                  key={loc.id}
                  onClick={() => onSelectLocation(loc)}
                  className="px-2 py-1 rounded-lg bg-slate-900/75 hover:bg-slate-800 border border-slate-800 hover:border-red-500/40 text-[11px] text-slate-300 hover:text-red-200 transition-colors cursor-pointer"
                  title={loc.note}
                >
                  {loc.name}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Section 4: Compare Mode (A vs B) */}
        <section className="pt-3 border-t border-slate-800/80 space-y-2">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <GitCompare className="w-3.5 h-3.5 text-sky-400" />
            {t('Scale Comparison (A vs B)', 'Сравнение масштабов (A vs B)')}
          </h2>
          <select
            value={comparePresetId ?? ''}
            onChange={(e) => onChangeComparePreset(e.target.value || null)}
            className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700/80 text-xs text-slate-200 focus:outline-none focus:border-sky-400"
          >
            <option value="">{t('No comparison', 'Без сравнения')}</option>
            {devicePresets.map((p) => (
              <option key={p.id} value={p.id}>
                {t('Compare with:', 'Сравнить с:')} {p.shortName}
              </option>
            ))}
          </select>
          {comparePresetId && (
            <p className="text-[10.5px] text-sky-300/85 leading-snug">
              {t(
                'Cyan dashed rings on the map and a side-by-side 3D ghost cloud illustrate the comparison yield.',
                'Голубой пунктир на карте и 3D-силуэт рядом показывают масштаб выбранного заряда для сравнения.'
              )}
            </p>
          )}
        </section>

        {/* Section 5: Wind (for Fallout Plume) */}
        <section className="pt-3 border-t border-slate-800/80 space-y-2.5">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Wind className="w-3.5 h-3.5 text-purple-400" />
            {t('Prevailing Wind (Fallout)', 'Ветер (для шлейфа осадков)')}
          </h2>
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 space-y-2.5">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-400">{t('Wind Speed', 'Скорость ветра')}</span>
                <span className="font-mono text-slate-200">
                  {params.windSpeedKmh} {t('km/h', 'км/ч')}
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={90}
                step={5}
                value={params.windSpeedKmh}
                onChange={(e) =>
                  onChangeWind(Number(e.target.value), params.windDirectionDeg)
                }
                className="w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-slate-400">
                  {t('Downwind Bearing', 'Направление сноса')}
                </span>
                <span className="font-mono text-slate-200">
                  {params.windDirectionDeg}° ({getCompassName(params.windDirectionDeg, isEn)})
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={355}
                step={5}
                value={params.windDirectionDeg}
                onChange={(e) =>
                  onChangeWind(params.windSpeedKmh, Number(e.target.value))
                }
                className="w-full"
              />
            </div>
          </div>
        </section>

        {/* Section 6: Layer Toggles */}
        <section className="pt-3 border-t border-slate-800/80 pb-4">
          <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            {t('Visual Layers', 'Визуальные слои')}
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ['terrain3d', t('3D Terrain', '3D-рельеф'), '#34d399'],
                ['buildings3d', t('3D Buildings', '3D-здания'), '#60a5fa'],
                ['cloud3d', t('3D Cloud', '3D-облако'), '#e2e8f0'],
                ['shockwave3d', t('3D Shockwave', 'Волна 3D'), '#7dd3fc'],
                ['altitudeScale', t('Alt. Scale', 'Шкала высот'), '#10b981'],
                ['fireball', t('Fireball', 'Огненный шар'), '#fef08a'],
                ['heavyBlast', t('20 psi Zone', 'Зона 20 psi'), '#ef4444'],
                ['moderateBlast', t('5 psi Zone', 'Зона 5 psi'), '#f97316'],
                ['thermal', t('Thermal 3rd°', 'Тепло 3-й ст.'), '#f59e0b'],
                ['lightBlast', t('1 psi Glass', 'Стёкла 1 psi'), '#38bdf8'],
                ['fallout', t('Fallout', 'Осадки'), '#c084fc'],
              ] as Array<[keyof LayerVisibility, string, string]>
            ).map(([key, label, dotColor]) => {
              const on = layers[key];
              return (
                <button
                  key={key}
                  onClick={() => onToggleLayer(key)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                    on
                      ? 'bg-slate-800/80 border-slate-700 text-slate-100'
                      : 'bg-slate-950/40 border-slate-800/50 text-slate-500'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      backgroundColor: dotColor,
                      opacity: on ? 1 : 0.25,
                    }}
                  />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
};
