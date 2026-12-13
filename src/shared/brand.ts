/**
 * 统一品牌与分发配置（单一事实来源）：
 * 集中管理软件名称、更新仓库、允许的下载主机与引擎下载镜像，
 * 后续若切换自建更新源或商业分发域名，只需修改此文件。
 */
export const BRAND = {
  appName: 'CS2 Demo Analyst',
  userAgent: 'cs2-demo-analyst',
  updateRepo: 'B-LIPSTICK/cs2-demo-analyst',
  zipRootFolder: 'CS2-Demo-Analyst',
  portableExeName: 'CS2 Demo Analyst.exe',
  authorHomepage: 'https://space.bilibili.com/3493261306333262',
  allowedUpdateHosts: [
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com'
  ] as const,
  githubOrigin: 'https://github.com',
  githubMirrors: [
    'https://ghfast.top/https://github.com',
    'https://gh-proxy.com/https://github.com',
    'https://mirror.ghproxy.com/https://github.com'
  ] as const
} as const

export function releasePageUrl(): string {
  return `${BRAND.githubOrigin}/${BRAND.updateRepo}/releases`
}
