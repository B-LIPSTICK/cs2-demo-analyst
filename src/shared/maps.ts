/** 只允许已知的 Panorama 地图代号进入图片协议。显示名、缩写和中文别名只用于匹配。 */
export const MAPS = {
  de_dust2: ['Dust II', '沙二', '沙2', '炙热沙城Ⅱ', '炙热沙城 II', 'Dust 2'],
  de_mirage: ['Mirage', '荒漠迷城', '米拉吉'],
  de_inferno: ['Inferno', '炼狱小镇', '小镇'],
  de_anubis: ['Anubis', '阿努比斯'],
  de_nuke: ['Nuke', '核子危机', '核子'],
  de_ancient: ['Ancient', '远古遗迹'],
  de_train: ['Train', '列车停放站', '火车'],
  de_vertigo: ['Vertigo', '殒命大厦', '大厦'],
  de_overpass: ['Overpass', '死亡游乐园', '游乐园'],
  de_cache: ['Cache', '死城之谜'],
  de_cbble: ['Cobblestone', '古堡激战'],
  de_ancient_night: ['Ancient Night'],
  de_dust: ['Dust', '炙热沙城'],
  de_debris: ['Debris'],
  de_eldorado: ['Eldorado'],
  de_poseidon: ['Poseidon'],
  cs_italy: ['Italy', '意大利小镇'],
  cs_office: ['Office', '办公室'],
  ar_baggage: ['Baggage', '行李仓库'],
  ar_pool_day: ['Pool Day'],
  ar_shoots: ['Shoots'],
  ar_shoots_night: ['Shoots Night']
} as const

export type MapId = keyof typeof MAPS
export const isMapId = (id: string): id is MapId => Object.hasOwn(MAPS, id)

const aliases = new Map<string, MapId>()
for (const id of Object.keys(MAPS) as MapId[]) {
  for (const alias of [id, id.slice(3), ...MAPS[id]]) aliases.set(alias.toLowerCase(), id)
}

export function mapId(raw?: string | null): MapId | undefined {
  if (!raw) return
  const key = raw.trim().toLowerCase().replace(/^maps[\\/]/, '').replace(/\.(?:vpk|bsp|vmap_c)$/, '')
  return aliases.get(key)
}

// 最长的代号优先，避免 ancient_night 命中 ancient。仅未解析的录像需要推断。
const ids = (Object.keys(MAPS) as MapId[]).sort((a, b) => b.length - a.length)
const fileToken = (names: string[]) => new RegExp(`(?:^|[^a-z0-9])(${names.join('|')})(?=$|[^a-z0-9])`, 'i')
const fullToken = fileToken(ids)
const shortToken = fileToken(ids.map((id) => id.slice(3)))

export function inferMap(fileName: string): string | undefined {
  const explicit = fullToken.exec(fileName)?.[1]
  if (explicit) return explicit.toLowerCase()
  const custom = /(?:^|[^a-z0-9])((?:de|cs|ar)_[a-z0-9_]+)/i.exec(fileName)?.[1]
  return custom ?? mapId(shortToken.exec(fileName)?.[1])
}
