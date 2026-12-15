// 2026-12-15 · 龙珠雷达的 7 个状态节点抽成纯函数，供 RadarBadge 与属性测试共用。
// 任何节点都必须带 label + detail；detail 要让玩家看出真实状态，不能只有“正常/异常”。
export const RADAR_KEYS = ['api', 'db', 'dir', 'mod', 'servers', 'presence', 'update'];

export function buildRadarNodes({ backend, hasGameDir, settings, serversOnline, presenceOk, updateInfo }) {
  return [
    { key: 'api', label: '平台服务', ok: Boolean(backend?.ok), detail: backend?.ok ? `已连接${backend.version ? ' · v' + backend.version : ''}` : backend?.message || '连接失败' },
    { key: 'db', label: '数据库', ok: backend?.db === 'up', detail: backend?.db === 'up' ? '连接正常' : '连接异常' },
    { key: 'dir', label: '游戏目录', ok: Boolean(hasGameDir), detail: hasGameDir ? 'hl.exe 已找到' : '还没找到 hl.exe' },
    { key: 'mod', label: '游戏模组', ok: Boolean(settings?.esfModDir), detail: settings?.esfModDir ? 'esf 模组已找到' : '还没找到 esf 模组' },
    { key: 'servers', label: '服务器在线', ok: serversOnline > 0, detail: serversOnline > 0 ? `${serversOnline} 台在线` : '暂无在线服务器' },
    { key: 'presence', label: '在线状态', ok: presenceOk, detail: presenceOk ? '本机状态可用' : '读取失败' },
    { key: 'update', label: '版本更新', ok: !updateInfo?.hasUpdate, detail: updateInfo?.hasUpdate ? `可更新到 v${updateInfo.latest || ''}` : `已是最新版本${updateInfo?.current ? ' · v' + updateInfo.current : ''}` },
  ];
}

export function radarOkCount(nodes) {
  return nodes.filter((node) => node.ok).length;
}
