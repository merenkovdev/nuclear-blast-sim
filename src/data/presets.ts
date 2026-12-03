import { DevicePreset, Language, LocationPreset } from '../types/simulation';

export interface TreatyHistoryItem {
  year: string;
  title: string;
  text: string;
}

const DEVICE_PRESETS_EN: DevicePreset[] = [
  {
    id: 'tsar-50',
    name: 'Tsar Bomba (AN602)',
    shortName: 'Tsar Bomba 50 Mt',
    subtitle: 'Largest nuclear test in history',
    year: 1961,
    country: 'USSR',
    yieldKt: 50000,
    burstType: 'airburst',
    heightOfBurstM: 4000,
    defaultLocationId: 'novaya-zemlya',
    isHistorical: true,
    carrier: 'Tu-95V strategic bomber (parachute-retarded)',
    testSite: 'Sukhoy Nos Test Range, Novaya Zemlya',
    summary:
      'Detonated on October 30, 1961 at an altitude of ~4 km so the fireball would clear the ground and minimize local fallout. It stood as the ultimate demonstration of thermonuclear destructive power and accelerated negotiations toward banning atmospheric tests.',
    historicalFacts: [
      'The mushroom cloud reached ~64–67 km in altitude with a cap ~95 km wide (~7× the height of Mount Everest).',
      'The fireball expanded to ~8 km across; the flash was visible up to 1,000 km away even through overcast skies.',
      'The atmospheric pressure wave circled the entire Earth three times.',
      'Windows were shattered up to 780–900 km away (including Dikson Island and parts of Norway and Finland).',
      'Intense atmospheric ionization blacked out high-frequency radio communications across the Arctic for ~40–60 minutes.',
    ],
  },
  {
    id: 'tsar-100',
    name: 'Tsar Bomba (100 Mt Full Design)',
    shortName: '100 Mt Design',
    subtitle: 'Untested full-yield configuration',
    year: 1961,
    country: 'USSR (design)',
    yieldKt: 100000,
    burstType: 'airburst',
    heightOfBurstM: 4500,
    defaultLocationId: 'novaya-zemlya',
    isHistorical: false,
    carrier: 'Calculated AN602 design with uranium-238 tamper',
    testSite: 'Never tested due to catastrophic fallout risk',
    summary:
      'The original three-stage AN602 design had a theoretical yield of ~100 Mt. Scientists deliberately scaled it down: a full-yield test would have generated massive global fallout and likely destroyed the drop aircraft before escape.',
    historicalFacts: [
      'Energy release equals ~6,660 Hiroshima "Little Boy" bombs.',
      'In the actual 1961 test, the uranium tamper was replaced with lead, halving the yield and eliminating ~97% of fission fallout.',
      'The cloud top would have punched deep into the mesosphere (~76 km), approaching the edge of space.',
    ],
  },
  {
    id: 'castle-bravo',
    name: 'Castle Bravo (15 Mt)',
    shortName: 'Castle Bravo 15 Mt',
    subtitle: 'Largest U.S. test (surface burst)',
    year: 1954,
    country: 'USA',
    yieldKt: 15000,
    burstType: 'surface',
    heightOfBurstM: 0,
    defaultLocationId: 'bikini-atoll',
    isHistorical: true,
    carrier: 'Stationary surface cab on artificial causeway',
    testSite: 'Bikini Atoll, Marshall Islands',
    summary:
      'Detonated on March 1, 1954. Expected to yield 5–6 Mt, an unforeseen fast-neutron reaction in lithium-7 boosted the blast to 15 Mt. Vaporizing millions of tons of coral reef at ground level, it caused one of the worst radiological fallout disasters in history.',
    historicalFacts: [
      'Gouged a crater ~2 km in diameter and ~75 m deep into the coral reef.',
      'Heavy fallout contaminated inhabited Rongelap and Utirik atolls and the Japanese fishing vessel Daigo Fukuryū Maru ~160 km downwind.',
      'Within 10 minutes, the mushroom cloud rose to ~40 km and spread nearly 100 km across.',
    ],
  },
  {
    id: 'modern-800',
    name: 'Modern Strategic Warhead',
    shortName: 'Strategic 800 kt',
    subtitle: 'Representative thermonuclear warhead',
    year: null,
    country: 'Reference class',
    yieldKt: 800,
    burstType: 'airburst',
    heightOfBurstM: 2200,
    defaultLocationId: 'novaya-zemlya',
    isHistorical: false,
    summary:
      'After the 1960s, strategic arsenals shifted away from multi-megaton gravity bombs toward compact, accurate warheads in the 100–800 kt range—yet a single warhead of this class still carries ~50× the destructive energy of Hiroshima.',
    historicalFacts: [
      'Releases energy equivalent to ~53 Hiroshima bombs.',
      'An airburst around ~2 km altitude maximizes the 5 psi structural blast footprint via Mach stem reflection.',
      'The mushroom cloud pierces the tropopause and stabilizes in the stratosphere near ~20 km.',
    ],
  },
  {
    id: 'nagasaki',
    name: 'Fat Man (Nagasaki, 21 kt)',
    shortName: 'Nagasaki 21 kt',
    subtitle: 'Second wartime atomic bombing (1945)',
    year: 1945,
    country: 'USA',
    yieldKt: 21,
    burstType: 'airburst',
    heightOfBurstM: 503,
    defaultLocationId: 'nagasaki',
    isHistorical: true,
    carrier: 'B-29 "Bockscar"',
    testSite: 'Nagasaki, Japan (August 9, 1945)',
    summary:
      'A ~21 kt plutonium implosion weapon detonated ~503 m above the industrial Urakami Valley. Surrounding steep ridges partially shielded adjacent districts, yet devastation and loss of life inside the valley were catastrophic.',
    historicalFacts: [
      'Between 60,000 and 80,000 people died within the first months following the bombing.',
      'The mushroom cloud climbed to ~12–13 km within minutes.',
    ],
  },
  {
    id: 'hiroshima',
    name: 'Little Boy (Hiroshima, 15 kt)',
    shortName: 'Hiroshima 15 kt',
    subtitle: 'First wartime atomic bombing (1945)',
    year: 1945,
    country: 'USA',
    yieldKt: 15,
    burstType: 'airburst',
    heightOfBurstM: 600,
    defaultLocationId: 'hiroshima',
    isHistorical: true,
    carrier: 'B-29 "Enola Gay"',
    testSite: 'Hiroshima, Japan (August 6, 1945)',
    summary:
      'A ~15 kt uranium gun-type weapon detonated ~600 m above central Hiroshima. It marked the dawn of the nuclear age and remains the universal reference baseline against which modern nuclear yields are measured.',
    historicalFacts: [
      'Roughly 70% of all buildings in the city were destroyed by blast and the ensuing firestorm.',
      'Between 90,000 and 146,000 people perished by the end of 1945.',
      'Tsar Bomba (50 Mt) released over 3,300× more energy than this detonation.',
    ],
  },
  {
    id: 'tactical-1',
    name: 'Low-Yield Tactical Device',
    shortName: 'Tactical 1 kt',
    subtitle: 'Lower scale benchmark (1 kt)',
    year: null,
    country: 'Reference class',
    yieldKt: 1,
    burstType: 'airburst',
    heightOfBurstM: 200,
    defaultLocationId: 'nevada',
    isHistorical: false,
    summary:
      'A 1-kiloton benchmark (equivalent to 1,000 metric tons of TNT). Even a "low-yield" nuclear detonation produces lethal prompt radiation, blinding thermal flash, and severe blast destruction across hundreds of meters.',
    historicalFacts: [
      'For sub-10 kt yields, lethal prompt ionizing radiation often reaches farther than the 5 psi blast ring.',
      'The cloud rises to ~3 km, remaining within the lower troposphere.',
    ],
  },
];

const DEVICE_PRESETS_RU: DevicePreset[] = [
  {
    id: 'tsar-50',
    name: 'Царь-бомба (АН602)',
    shortName: 'Царь-бомба 50 Мт',
    subtitle: 'Крупнейшее испытание в истории',
    year: 1961,
    country: 'СССР',
    yieldKt: 50000,
    burstType: 'airburst',
    heightOfBurstM: 4000,
    defaultLocationId: 'novaya-zemlya',
    isHistorical: true,
    carrier: 'Ту-95В (сброс на парашюте)',
    testSite: 'Полигон «Сухой Нос», о. Новая Земля',
    summary:
      'Испытана 30 октября 1961 года на высоте ~4 км, чтобы огненный шар не коснулся земли и уменьшил локальное радиоактивное заражение. Стала предельной демонстрацией разрушительной мощи термоядерного оружия и ускорила подписание договора о запрете атмосферных испытаний.',
    historicalFacts: [
      'Высота грибовидного облака составила ~64–67 км, диаметр шляпки — около 95 км (в 7 раз выше Эвереста).',
      'Огненный шар достиг ~8 км в диаметре; вспышка была видна на расстоянии до 1 000 км даже сквозь облачность.',
      'Сейсмическая и атмосферная ударная волна трижды обогнула земной шар.',
      'Стёкла в зданиях выбивало на расстоянии до 780–900 км (о. Диксон, отдельные районы Норвегии и Финляндии).',
      'Из-за мощнейшей ионизации атмосферы радиосвязь в регионе прервалась примерно на 40–60 минут.',
    ],
  },
  {
    id: 'tsar-100',
    name: 'Царь-бомба (проектная 100 Мт)',
    shortName: 'Проект 100 Мт',
    subtitle: 'Нереализованный полный вариант',
    year: 1961,
    country: 'СССР (проект)',
    yieldKt: 100000,
    burstType: 'airburst',
    heightOfBurstM: 4500,
    defaultLocationId: 'novaya-zemlya',
    isHistorical: false,
    carrier: 'Расчётный вариант АН602 с урановой оболочкой',
    testSite: 'Не испытывалась из-за риска катастрофического заражения',
    summary:
      'Первоначальный проект АН602 предусматривал мощность около 100 Мт. От него сознательно отказались: такой подрыв дал бы колоссальное глобальное радиоактивное загрязнение, а самолёт-носитель не успел бы уйти на безопасную дистанцию.',
    historicalFacts: [
      'Мощность в ~6 660 раз превышает бомбу, сброшенную на Хиросиму.',
      'В реальном испытании урановый слой третьей ступени заменили свинцовым, снизив мощность вдвое и резко уменьшив радиоактивные осадки.',
      'Вершина облака уходила бы глубоко в мезосферу (~76 км), почти к границе ближнего космоса.',
    ],
  },
  {
    id: 'castle-bravo',
    name: 'Castle Bravo (15 Мт)',
    shortName: 'Castle Bravo 15 Мт',
    subtitle: 'Крупнейшее испытание США (наземный)',
    year: 1954,
    country: 'США',
    yieldKt: 15000,
    burstType: 'surface',
    heightOfBurstM: 0,
    defaultLocationId: 'bikini-atoll',
    isHistorical: true,
    carrier: 'Стационарная наземная установка',
    testSite: 'Атолл Бикини, Маршалловы острова',
    summary:
      'Испытание 1 марта 1954 года. Расчётная мощность составляла 5–6 Мт, но из-за неучтённой реакции с литием-7 фактический выход достиг 15 Мт. Наземный подрыв поднял миллионы тонн кораллового песка, вызвав одно из самых тяжёлых радиоактивных загрязнений в истории.',
    historicalFacts: [
      'Образовался кратер диаметром около 2 км и глубиной ~75 м на месте рифа.',
      'Радиоактивный шлейф накрыл обитаемые атоллы Ронгелап и Утирик, а также японское рыболовное судно «Дайго Фукурю-мару» в ~160 км.',
      'Грибовидное облако за 10 минут поднялось примерно до 40 км и разошлось в диаметре почти на 100 км.',
    ],
  },
  {
    id: 'modern-800',
    name: 'Современный стратег. заряд',
    shortName: 'Стратег. БЧ 800 кт',
    subtitle: 'Типичная термоядерная боеголовка',
    year: null,
    country: 'Справочный класс',
    yieldKt: 800,
    burstType: 'airburst',
    heightOfBurstM: 2200,
    defaultLocationId: 'novaya-zemlya',
    isHistorical: false,
    summary:
      'После 1960-х годов стратегические арсеналы перешли от сверхтяжёлых многомегатонных бомб к более компактным боеголовкам мощностью от 100 до 800 кт — при этом даже одна такая боеголовка в ~50 раз мощнее хиросимской.',
    historicalFacts: [
      'Энергия одного такого заряда эквивалентна ~53 бомбам «Малыш» (Хиросима).',
      'Оптимальный воздушный подрыв на высоте ~2 км максимизирует площадь зоны ударной волны в 5 psi.',
      'Облако пробивает тропопаузу и поднимается в стратосферу примерно до 20 км.',
    ],
  },
  {
    id: 'nagasaki',
    name: 'Толстяк (Нагасаки, 21 кт)',
    shortName: 'Нагасаки 21 кт',
    subtitle: 'Второе боевое применение (1945)',
    year: 1945,
    country: 'США',
    yieldKt: 21,
    burstType: 'airburst',
    heightOfBurstM: 503,
    defaultLocationId: 'nagasaki',
    isHistorical: true,
    carrier: 'B-29 «Bockscar»',
    testSite: 'Нагасаки, Япония (9 августа 1945)',
    summary:
      'Плутониевый заряд мощностью ~21 кт взорван на высоте ~503 м над промышленной долиной Ураками. Окружающие холмы частично ограничили распространение ударной волны, но гибель людей и разрушения в долине оказались катастрофическими.',
    historicalFacts: [
      'Погибло от 60 000 до 80 000 человек в течение первых месяцев после удара.',
      'Облако поднялось примерно на 12–13 км за несколько минут.',
    ],
  },
  {
    id: 'hiroshima',
    name: 'Малыш (Хиросима, 15 кт)',
    shortName: 'Хиросима 15 кт',
    subtitle: 'Первое боевое применение (1945)',
    year: 1945,
    country: 'США',
    yieldKt: 15,
    burstType: 'airburst',
    heightOfBurstM: 600,
    defaultLocationId: 'hiroshima',
    isHistorical: true,
    carrier: 'B-29 «Enola Gay»',
    testSite: 'Хиросима, Япония (6 августа 1945)',
    summary:
      'Урановый заряд мощностью ~15 кт взорван на высоте около 600 м над центром города. Стал точкой отсчёта ядерной эпохи и базовой единицей сравнения масштабов для всех последующих зарядов.',
    historicalFacts: [
      'Около 70% зданий города были разрушены или уничтожены огненным штормом.',
      'Погибло от 90 000 до 146 000 человек к концу 1945 года.',
      'Царь-бомба (50 Мт) превосходит этот заряд по энергии более чем в 3 300 раз.',
    ],
  },
  {
    id: 'tactical-1',
    name: 'Малый тактический заряд',
    shortName: 'Тактический 1 кт',
    subtitle: 'Нижняя граница масштаба (1 кт)',
    year: null,
    country: 'Справочный класс',
    yieldKt: 1,
    burstType: 'airburst',
    heightOfBurstM: 200,
    defaultLocationId: 'nevada',
    isHistorical: false,
    summary:
      'Сравнительный заряд малой мощности (1 000 тонн тротилового эквивалента). Даже минимальный ядерный заряд создаёт смертельную зону проникающей радиации, тепловой импульс и разрушительную ударную волну в радиусе сотен метров.',
    historicalFacts: [
      'Для малых зарядов (до ~10–20 кт) проникающая ионизирующая радиация часто простирается дальше, чем зона разрушений ударной волны.',
      'Облако достигает высоты ~3 км и остаётся в нижних слоях тропосферы.',
    ],
  },
];

const LOCATION_PRESETS_EN: LocationPreset[] = [
  {
    id: 'novaya-zemlya',
    name: 'Novaya Zemlya (Sukhoy Nos)',
    region: 'Arctic, Russia',
    category: 'test-site',
    coords: { lng: 54.9817, lat: 73.8072 },
    note: 'Actual Tsar Bomba test ground zero on October 30, 1961.',
  },
  {
    id: 'bikini-atoll',
    name: 'Bikini Atoll',
    region: 'Pacific Ocean',
    category: 'test-site',
    coords: { lng: 165.2719, lat: 11.6972 },
    note: 'Site of Castle Bravo (15 Mt) and major U.S. Pacific nuclear tests.',
  },
  {
    id: 'semipalatinsk',
    name: 'Semipalatinsk Test Site',
    region: 'Kazakhstan',
    category: 'test-site',
    coords: { lng: 77.8136, lat: 50.4394 },
    note: '456 nuclear tests conducted between 1949 and 1989; closed in 1991.',
  },
  {
    id: 'nevada',
    name: 'Nevada Test Site',
    region: 'Nevada, USA',
    category: 'test-site',
    coords: { lng: -116.0464, lat: 37.1772 },
    note: 'Over 900 atmospheric and underground tests between 1951 and 1992.',
  },
  {
    id: 'trinity',
    name: 'Trinity Site',
    region: 'New Mexico, USA',
    category: 'test-site',
    coords: { lng: -106.4754, lat: 33.6773 },
    note: 'First nuclear detonation in history (July 16, 1945, ~21 kt).',
  },
  {
    id: 'hiroshima',
    name: 'Hiroshima',
    region: 'Japan',
    category: 'historical-strike',
    coords: { lng: 132.4547, lat: 34.3947 },
    note: 'Historical hypocenter of the August 6, 1945 atomic bombing.',
  },
  {
    id: 'nagasaki',
    name: 'Nagasaki',
    region: 'Japan',
    category: 'historical-strike',
    coords: { lng: 129.8632, lat: 32.7737 },
    note: 'Historical hypocenter in the Urakami Valley on August 9, 1945.',
  },
];

const LOCATION_PRESETS_RU: LocationPreset[] = [
  {
    id: 'novaya-zemlya',
    name: 'Новая Земля (Сухой Нос)',
    region: 'Арктика, Россия',
    category: 'test-site',
    coords: { lng: 54.9817, lat: 73.8072 },
    note: 'Реальная точка испытания Царь-бомбы 30 октября 1961 года.',
  },
  {
    id: 'bikini-atoll',
    name: 'Атолл Бикини',
    region: 'Тихий океан',
    category: 'test-site',
    coords: { lng: 165.2719, lat: 11.6972 },
    note: 'Место испытания Castle Bravo (15 Мт) и серии атмосферных тестов США.',
  },
  {
    id: 'semipalatinsk',
    name: 'Семипалатинский полигон',
    region: 'Казахстан',
    category: 'test-site',
    coords: { lng: 77.8136, lat: 50.4394 },
    note: '456 ядерных испытаний в 1949–1989 гг.; закрыт в 1991 году.',
  },
  {
    id: 'nevada',
    name: 'Полигон в Неваде',
    region: 'США',
    category: 'test-site',
    coords: { lng: -116.0464, lat: 37.1772 },
    note: 'Более 900 атмосферных и подземных испытаний в 1951–1992 гг.',
  },
  {
    id: 'trinity',
    name: 'Полигон Тринити',
    region: 'Нью-Мексико, США',
    category: 'test-site',
    coords: { lng: -106.4754, lat: 33.6773 },
    note: 'Первое в истории ядерное испытание (16 июля 1945 года, ~21 кт).',
  },
  {
    id: 'hiroshima',
    name: 'Хиросима',
    region: 'Япония',
    category: 'historical-strike',
    coords: { lng: 132.4547, lat: 34.3947 },
    note: 'Исторический эпицентр подрыва 6 августа 1945 года.',
  },
  {
    id: 'nagasaki',
    name: 'Нагасаки',
    region: 'Япония',
    category: 'historical-strike',
    coords: { lng: 129.8632, lat: 32.7737 },
    note: 'Исторический эпицентр в долине Ураками 9 августа 1945 года.',
  },
];

const TREATIES_HISTORY_EN: TreatyHistoryItem[] = [
  {
    year: '1963',
    title: 'Partial Test Ban Treaty (PTBT)',
    text: 'Following Tsar Bomba and the Cuban Missile Crisis, the USSR, USA, and UK banned nuclear detonations in the atmosphere, outer space, and underwater—driving global atmospheric fallout sharply downward.',
  },
  {
    year: '1996',
    title: 'Comprehensive Nuclear-Test-Ban Treaty (CTBT)',
    text: 'Established a global norm prohibiting all nuclear explosions in every environment, backed by an International Monitoring System of over 300 seismic, hydroacoustic, infrasound, and radionuclide stations.',
  },
  {
    year: 'Total',
    title: 'Over 2,050 Detonations in the 20th Century',
    text: 'Between 1945 and 1996, more than two thousand nuclear tests were conducted worldwide. Bringing atmospheric and underground testing to a halt stands as one of history’s clearest examples of restraint driven by scientific awareness.',
  },
];

const TREATIES_HISTORY_RU: TreatyHistoryItem[] = [
  {
    year: '1963',
    title: 'Московский договор (Договор о запрещении испытаний в трёх средах)',
    text: 'После испытания Царь-бомбы и Карибского кризиса СССР, США и Великобритания запретили ядерные взрывы в атмосфере, в космосе и под водой. Радиоактивный фон на планете начал снижаться.',
  },
  {
    year: '1996',
    title: 'ДВЗЯИ — Договор о всеобъемлющем запрещении ядерных испытаний',
    text: 'Установил глобальную норму полного отказа от любых ядерных взрывов, включая подземные. Создана международная сеть из более чем 300 сейсмических, инфразвуковых и радионуклидных станций мониторинга.',
  },
  {
    year: 'Всего',
    title: 'Более 2 050 взрывов за XX век',
    text: 'С 1945 по 1996 год на Земле провели свыше двух тысяч ядерных испытаний. Их прекращение — один из важнейших примеров того, как осознание масштабов угрозы привело к международному сдерживанию.',
  },
];

// Primary exports default to English
export const DEVICE_PRESETS: DevicePreset[] = DEVICE_PRESETS_EN;
export const LOCATION_PRESETS: LocationPreset[] = LOCATION_PRESETS_EN;
export const TREATIES_HISTORY: TreatyHistoryItem[] = TREATIES_HISTORY_EN;

export function getDevicePresets(lang: Language = 'en'): DevicePreset[] {
  return lang === 'en' ? DEVICE_PRESETS_EN : DEVICE_PRESETS_RU;
}

export function getLocationPresets(lang: Language = 'en'): LocationPreset[] {
  return lang === 'en' ? LOCATION_PRESETS_EN : LOCATION_PRESETS_RU;
}

export function getTreatiesHistory(lang: Language = 'en'): TreatyHistoryItem[] {
  return lang === 'en' ? TREATIES_HISTORY_EN : TREATIES_HISTORY_RU;
}
