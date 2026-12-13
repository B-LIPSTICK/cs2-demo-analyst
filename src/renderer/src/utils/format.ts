import { MAPS, mapId } from '@shared/maps'

/**
 * 把 demo 中的地图代号格式化为展示名。
 * 例：de_dust2 / dust2 → Dust II；de_mirage / mirage → Mirage。
 * 未收录的值（含自定义地图）保持原样，避免破坏数据层原始语义。
 */
export function formatMapName(raw?: string | null): string {
  if (!raw) return ''
  const id = mapId(raw)
  return id ? MAPS[id][0] : raw
}
