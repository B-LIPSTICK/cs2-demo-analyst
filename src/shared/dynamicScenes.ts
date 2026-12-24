/**
 * Luma Glass 29 套动态背景场景配置（与 WebP 资产一一对应）。
 * anchor 设定裁切焦点，period 为位移周期（秒），cat 用于图库分类；仅两幅台风使用蓝白四色板。
 */

export type DynamicCategory = 'glow' | 'peak' | 'cosmos' | 'aurora' | 'water' | 'cobalt'
export type DynamicFlow = 'shore' | 'curtain' | 'pan' | 'glide' | 'pulse' | 'current' | 'vortex' | 'storm'

export interface DynamicScene {
  id: string
  cat: DynamicCategory
  name: string
  nameEn: string
  place: string
  placeEn: string
  meta: string
  flow: DynamicFlow
  period: number
  anchor?: [number, number]
  zoom?: number
  horizon?: number
  beach?: [number, number]
  eye?: [number, number]
  palette?: 'cobalt'
  range?: [number, number]
  gamma?: number
  fitDisc?: boolean
  keepPeak?: boolean
  credit: string
  url?: string
  nasa?: string
  license?: string
  licenseLabel?: string
}

export const DYNAMIC_CATEGORIES: readonly DynamicCategory[] = [
  'glow',
  'peak',
  'cosmos',
  'aurora',
  'water',
  'cobalt'
] as const

export const DYNAMIC_STYLES = ['dots', 'halftone', 'film'] as const
export type DynamicStyle = (typeof DYNAMIC_STYLES)[number]

/** 轻浮层 3×2 快选区：每个分类挑 1 张代表场景 */
export const FEATURED_DYNAMIC_IDS: readonly string[] = [
  'sunset',
  'aurora',
  'fuji',
  'carina',
  'prism',
  'storm'
] as const

export const DEFAULT_DYNAMIC_SCENE_ID = 'sunset'
export const DEFAULT_DYNAMIC_STYLE: DynamicStyle = 'dots'

export const DYNAMIC_SCENES: readonly DynamicScene[] = [
  {
    id: 'sunset', cat: 'glow', name: '海暮', nameEn: 'Sea Dusk',
    place: '里亚尔托海滩', placeEn: 'Rialto Beach', meta: 'OLYMPIC / SUNSET',
    flow: 'shore', period: 22, anchor: [0.64, 0.5], horizon: 0.548, beach: [0.91, 0.7],
    url: 'https://commons.wikimedia.org/wiki/File:Orange_sunset_sea_stack_rialto_beach_d_archuleta_2015_(23130458035).jpg',
    credit: 'NPS / D. Archuleta'
  },
  {
    id: 'aurora', cat: 'aurora', name: '极夜', nameEn: 'Polar Night',
    place: '曼尼托巴上空', placeEn: 'Manitoba', meta: 'ISS 72 / 2024.10.30',
    flow: 'curtain', period: 18, anchor: [0.46, 0.98],
    nasa: 'iss072e159172', credit: 'NASA / Johnson Space Center'
  },
  {
    id: 'denali', cat: 'peak', name: '绯雪', nameEn: 'Crimson Snow',
    place: '德纳里山', placeEn: 'Denali', meta: 'ALASKA / DUSK',
    flow: 'pan', period: 30, anchor: [0.37, 0.02],
    license: 'https://creativecommons.org/licenses/by-sa/2.0/',
    url: 'https://commons.wikimedia.org/wiki/File:Denali_Sunset_(5579166917).jpg',
    credit: 'Joseph · Denali Sunset'
  },
  {
    id: 'carina', cat: 'cosmos', name: '星崖', nameEn: 'Cosmic Cliffs',
    place: '船底座星云', placeEn: 'NGC 3324', meta: 'WEBB / NIRCAM',
    flow: 'pan', period: 28, anchor: [0.49, 0.42],
    nasa: 'carina_nebula', credit: 'NASA, ESA, CSA, STScI'
  },
  {
    id: 'mirror', cat: 'water', name: '镜湖', nameEn: 'Mirror Lake',
    place: '克拉克湖国家公园', placeEn: 'Lake Clark', meta: 'ALASKA / LAKE CLARK',
    flow: 'shore', period: 22, anchor: [0.43, 0.47], horizon: 0.505, beach: [1.05, 1.05],
    url: 'https://www.nps.gov/lacl/index.htm', credit: 'NPS Photo / J.Mills'
  },
  {
    id: 'lagoon', cat: 'cosmos', name: '金雾', nameEn: 'Golden Mist',
    place: '礁湖星云', placeEn: 'Messier 8', meta: 'HUBBLE / ACS',
    flow: 'glide', period: 30, anchor: [0.66, 0.54],
    nasa: 'GSFC_20171208_Archive_e001955', credit: 'NASA, ESA'
  },
  {
    id: 'veil', cat: 'aurora', name: '晚帷', nameEn: 'Evening Veil',
    place: '卡贝托加马湖', placeEn: 'Kabetogama Lake', meta: 'VOYAGEURS / AURORA',
    flow: 'curtain', period: 20, anchor: [0.24, 0.71], horizon: 0.675,
    url: 'https://www.nps.gov/voya/index.htm', credit: 'NPS Photo / Daniel Dendler'
  },
  {
    id: 'limb', cat: 'glow', name: '暮线', nameEn: 'Horizon Line',
    place: '太平洋上空', placeEn: 'Pacific Ocean', meta: 'ISS / EXPEDITION 74',
    flow: 'pan', period: 32, anchor: [0.42, 0.73],
    nasa: 'iss074e0046371', credit: 'NASA / Chris Williams'
  },
  {
    id: 'orion', cat: 'cosmos', name: '焰心', nameEn: 'Flame Core',
    place: '猎户座星云', placeEn: 'Orion Nebula', meta: 'INFRARED / M42',
    flow: 'pulse', period: 24, anchor: [0.46, 0.58],
    nasa: 'PIA25434', credit: 'ESA / NASA / JPL-Caltech'
  },
  {
    id: 'prism', cat: 'water', name: '虹泉', nameEn: 'Prismatic Spring',
    place: '大棱镜温泉', placeEn: 'Grand Prismatic Spring', meta: 'YELLOWSTONE / AERIAL',
    flow: 'current', period: 22, anchor: [0.32, 0.74], zoom: 1.08,
    url: 'https://commons.wikimedia.org/wiki/File:Aerial_image_of_Grand_Prismatic_Spring_(view_from_the_south).jpg',
    license: 'https://creativecommons.org/licenses/by-sa/4.0/',
    licenseLabel: 'CC BY-SA 4.0', credit: 'Carsten Steger'
  },
  {
    id: 'summit', cat: 'peak', name: '余晖', nameEn: 'Afterglow',
    place: '雷尼尔山', placeEn: 'Mount Rainier', meta: 'WASHINGTON / SUNSET',
    flow: 'pan', period: 28, anchor: [0.55, 0.38],
    url: 'https://www.nps.gov/mora/index.htm', credit: 'NPS / Emily Brouwer'
  },
  {
    id: 'bubble', cat: 'cosmos', name: '星壳', nameEn: 'Star Shell',
    place: '气泡星云', placeEn: 'NGC 7635', meta: 'HUBBLE / WFC3',
    flow: 'pan', period: 31, anchor: [0.57, 0.72],
    nasa: 'GSFC_20171208_Archive_e000383',
    credit: 'NASA, ESA, and the Hubble Heritage Team (STScI/AURA)'
  },
  {
    id: 'diamond', cat: 'cosmos', name: '钻环', nameEn: 'Diamond Ring',
    place: '俄勒冈州马德拉斯', placeEn: 'Madras', meta: 'SOLAR ECLIPSE / 2017.08.21',
    flow: 'pan', period: 26, anchor: [0.473, 0.42], fitDisc: true,
    nasa: 'NHQ201708210102', credit: 'NASA/Aubrey Gemignani'
  },
  {
    id: 'alpenglow', cat: 'peak', name: '丹峰', nameEn: 'Alpenglow',
    place: '德纳里山', placeEn: 'Denali', meta: 'ALASKA / ALPENGLOW',
    flow: 'pan', period: 29, anchor: [0.36, 0], keepPeak: true,
    url: 'https://www.nps.gov/dena/index.htm', credit: 'NPS Photo / Emily Mesner'
  },
  {
    id: 'caldera', cat: 'glow', name: '霞岚', nameEn: 'Caldera Mist',
    place: '基拉韦厄火山口', placeEn: 'Kīlauea Iki', meta: 'HAWAIʻI / DAWN',
    flow: 'pan', period: 30, anchor: [0.5, 0.45],
    url: 'https://www.nps.gov/havo/index.htm', credit: 'NPS Photo / J. Wei'
  },
  {
    id: 'bloom', cat: 'water', name: '浮光', nameEn: 'Sea Bloom',
    place: '巴伦支海', placeEn: 'Barents Sea', meta: 'AQUA · MODIS / 2010.08.31',
    flow: 'current', period: 22, anchor: [0.68, 0.63],
    nasa: 'GSFC_20171208_Archive_e001969',
    credit: 'NASA image courtesy Norman Kuring, NASA Ocean Color Group'
  },
  {
    id: 'starlight', cat: 'peak', name: '星野', nameEn: 'Starlight',
    place: '大提顿国家公园', placeEn: 'Grand Teton', meta: 'WYOMING / NIGHT SKY',
    flow: 'pan', period: 32, anchor: [0.45, 0.86],
    url: 'https://www.nps.gov/grte/index.htm', credit: 'NPS Photo/Bill Bjornstad'
  },
  {
    id: 'spiral', cat: 'cobalt', name: '回旋', nameEn: 'Spiral',
    place: '台风「苏迪罗」', placeEn: 'Soudelor', meta: 'AQUA · MODIS / 2015.08.04',
    flow: 'vortex', palette: 'cobalt', range: [87, 265], gamma: 2.3, period: 24,
    anchor: [0.18, 0.5], zoom: 1.14, eye: [0.491, 0.5],
    nasa: 'GSFC_20171208_Archive_e000672', credit: "NASA Goddard's MODIS Rapid Response Team"
  },
  {
    id: 'storm', cat: 'cobalt', name: '风眼', nameEn: 'Storm Eye',
    place: '台风「黄蜂」', placeEn: 'Vongfong', meta: 'AQUA · MODIS / 04:25 UTC',
    flow: 'storm', palette: 'cobalt', period: 18,
    nasa: 'GSFC_20171208_Archive_e000953', credit: 'NASA Goddard MODIS Rapid Response Team'
  },
  {
    id: 'fjord', cat: 'water', name: '蓝渊', nameEn: 'Glacial Fjord',
    place: '基奈峡湾', placeEn: 'Kenai Fjords', meta: 'ALASKA / GLACIAL FJORD',
    flow: 'pan', period: 30, anchor: [0.5, 0.5],
    url: 'https://www.nps.gov/kefj/index.htm', credit: 'NPS Photo, S. Rainone'
  },
  {
    id: 'halfdome', cat: 'peak', name: '穹岚', nameEn: 'Half Dome',
    place: '优胜美地半圆顶', placeEn: 'Half Dome', meta: 'YOSEMITE / TWILIGHT',
    flow: 'pan', period: 32, anchor: [0.56, 0.45],
    url: 'https://commons.wikimedia.org/wiki/File:Half_Dome_Sunset_(Unsplash).jpg',
    license: 'https://creativecommons.org/publicdomain/zero/1.0/',
    licenseLabel: 'CC0', credit: 'John Gibbons'
  },
  {
    id: 'dolomites', cat: 'peak', name: '赤峰', nameEn: 'Dolomites',
    place: '多洛米蒂山', placeEn: 'Dolomites', meta: 'ITALY / ALPENGLOW',
    flow: 'shore', period: 24, anchor: [0.55, 0.5], horizon: 0.555, beach: [1.05, 1.05],
    url: 'https://commons.wikimedia.org/wiki/File:Baita_Segantini_and_Dolomites_-_Sunset_Glow.jpg',
    license: 'https://creativecommons.org/licenses/by-sa/2.0/',
    licenseLabel: 'CC BY-SA 2.0', credit: 'Eric Kilby'
  },
  {
    id: 'fuji', cat: 'peak', name: '富岳', nameEn: 'Mount Fuji',
    place: '富士山', placeEn: 'Mount Fuji', meta: 'YAMANASHI / DUSK',
    flow: 'shore', period: 26, anchor: [0.52, 0.5], horizon: 0.66, beach: [1.05, 1.05],
    url: 'https://commons.wikimedia.org/wiki/File:Mount_Fuji_at_sunset,_March_2025.jpg',
    license: 'https://creativecommons.org/publicdomain/zero/1.0/',
    licenseLabel: 'CC0', credit: 'Romain Guy'
  },
  {
    id: 'sunbeam', cat: 'glow', name: '金径', nameEn: 'Sunbeam',
    place: '冰川国家公园', placeEn: 'Going-to-the-Sun', meta: 'MONTANA / SUNSET',
    flow: 'pan', period: 30, anchor: [0.46, 0.45],
    url: 'https://www.nps.gov/glac/index.htm', credit: 'NPS Photo'
  },
  {
    id: 'emberlake', cat: 'glow', name: '林栖', nameEn: 'Ember Lake',
    place: '俄勒冈大湖', placeEn: 'Big Lake', meta: 'OREGON / DAWN FOG',
    flow: 'shore', period: 22, anchor: [0.52, 0.5], horizon: 0.665, beach: [1.05, 1.05],
    url: 'https://commons.wikimedia.org/wiki/File:Golden_sunrise_and_fog_Big_Lake,_Oregon_-_Flickr_-_Bonnie_Moreland_(free_images).jpg',
    credit: 'Bonnie Moreland'
  },
  {
    id: 'iceaurora', cat: 'aurora', name: '冰耀', nameEn: 'Ice Aurora',
    place: '南极冰穹', placeEn: 'Antarctica', meta: 'SOUTH POLE / AURORA',
    flow: 'curtain', period: 22, anchor: [0.56, 0.6], horizon: 0.56,
    url: 'https://commons.wikimedia.org/wiki/File:Aurora_australis_dancing_over_an_LED_illuminated_igloo.jpg',
    credit: 'Ross Burgener'
  },
  {
    id: 'jupiter', cat: 'cosmos', name: '木澜', nameEn: 'Jupiter',
    place: '木星南半球', placeEn: 'Jupiter', meta: 'JUNO / PERIPHERY',
    flow: 'glide', period: 32, anchor: [0.5, 0.42],
    nasa: 'PIA22946', credit: 'NASA/JPL-Caltech/SwRI/MSSS'
  },
  {
    id: 'pillars', cat: 'cosmos', name: '创柱', nameEn: 'Pillars',
    place: '创生之柱', placeEn: 'Eagle Nebula', meta: 'HUBBLE / M16',
    flow: 'pan', period: 30, anchor: [0.54, 0.48],
    nasa: 'GSFC_20171208_Archive_e000842',
    credit: 'NASA, ESA, and the Hubble Heritage Team (STScI/AURA)'
  },
  {
    id: 'violet', cat: 'aurora', name: '紫幕', nameEn: 'Violet Veil',
    place: '英仙座极光', placeEn: 'Aurora & Perseids', meta: 'NORTHERN SKY / NIGHT',
    flow: 'curtain', period: 22, anchor: [0.5, 0.55], horizon: 0.72,
    url: 'https://commons.wikimedia.org/wiki/File:Aurora_and_perseids.jpg',
    license: 'https://creativecommons.org/licenses/by/4.0/',
    licenseLabel: 'CC BY 4.0', credit: 'Stephan Sprinz'
  }
] as const

export function getDynamicScene(id: string | null | undefined): DynamicScene {
  return DYNAMIC_SCENES.find((s) => s.id === id) ?? DYNAMIC_SCENES[0]
}

export function isDynamicStyle(value: unknown): value is DynamicStyle {
  return DYNAMIC_STYLES.some((s) => s === value)
}

export function sceneImageUrl(id: string): string {
  return `./scenes/${id}.webp`
}

export function sceneThumbUrl(id: string): string {
  return `./scenes/${id}-thumb.webp`
}
