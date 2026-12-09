/**
 * 页面舞台（设计系统 v2 · 02 §4）。
 *
 * 2026-12-09 改版方向 A 第 4 项「停止一图多用」：
 * 原来这里只有两张照片，靠换 background-position
 * 裁到四个不同位置，分别当作排位 / 约战 / 服务器 / 资源库的页面背景——
 * 同一张图裁四刀冒充四个页面。现在照片退出页面背景层：
 * 每个页面有自己的一套纯色分层（位置、角度、色温都不同），互不复用。
 *
 * 照片只保留在品牌位：登录页、注册页、大厅 hero 卡各一套独立的新素材
 * （stage-login / stage-register / stage-lobby-hero），互不复用。
 */
const STAGE = {
  // 大厅：安静舞台，只留一点顶部暖光
  lobby: { tone: 'quiet' },
  // 排位：竞技场——右上暖橙 + 左下深靛
  ranked: { tone: 'arena' },
  // 约战：对撞——左右两道冷光夹一条暖缝
  challenges: { tone: 'versus' },
  // 服务器：机房——顶部冷青横光 + 细网格
  servers: { tone: 'hall' },
  // 资源库：金库——底部暖金 + 顶部冷光
  assets: { tone: 'vault' },
  // 管理台：冷灰工作台
  admin: { tone: 'desk' },
  channel: { tone: 'quiet' },
  dm: { tone: 'quiet' },
  plugins: { tone: 'quiet' },
};

export default function PageStage({ page = 'lobby' }) {
  const stage = STAGE[page] || STAGE.lobby;
  return <div className={`page-stage page-stage--${stage.tone}`} aria-hidden="true" />;
}
