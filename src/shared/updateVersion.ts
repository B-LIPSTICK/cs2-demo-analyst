// GitHub /releases/latest 只用于正式版。预发布版本允许作为当前版本，不作为更新目标。
const versionPattern = /^(\d+)\.(\d+)\.(\d+)(-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?$/

export function hasStableUpdate(latest: string, current: string): boolean | null {
  const target = versionPattern.exec(latest)
  const installed = versionPattern.exec(current)
  if (!target || !installed) return null
  if (target[4]) return false

  for (let i = 1; i <= 3; i++) {
    const difference = Number(target[i]) - Number(installed[i])
    if (difference !== 0) return difference > 0
  }
  // 三段版本相等时，Beta 用户仍应收到同号正式版的提示。
  return Boolean(installed[4])
}
