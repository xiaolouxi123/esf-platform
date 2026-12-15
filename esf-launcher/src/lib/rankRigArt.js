/* 已通过 512×512 透明徽章的逐段分层派生素材（仅从原图像素按 alpha / 暖金云区 / 核心剪影切出；
   不重画、不替换主徽章）。每个 key 与 rankLadder 的 tier.key 对应：
   - core: 主徽章（去掉独立碎片的副本）
   - aura: 核心剪影外的气焰；villager 无外焰，使用柔化的青铜微光层
   - cloud: 环绕龙珠与悟字的金色云气（屏幕混合叠加层）
   - particles: 原徽章上游离的碎石/火星（若有，单独旋转、漂移）
   所有文件 512×512 RGBA WebP，由 .run/build_rank_rig_layers.py 从原 PNG 生成。 */
import villagerCore from '../assets/rank-rig/01-villager-core.webp';
import villagerAura from '../assets/rank-rig/01-villager-aura.webp';
import villagerCloud from '../assets/rank-rig/01-villager-cloud.webp';
import villagerParticles from '../assets/rank-rig/01-villager-particles.webp';
import apprenticeCore from '../assets/rank-rig/02-martial-apprentice-core.webp';
import apprenticeAura from '../assets/rank-rig/02-martial-apprentice-aura.webp';
import apprenticeCloud from '../assets/rank-rig/02-martial-apprentice-cloud.webp';
import apprenticeParticles from '../assets/rank-rig/02-martial-apprentice-particles.webp';
import fighterCore from '../assets/rank-rig/03-warrior-core.webp';
import fighterAura from '../assets/rank-rig/03-warrior-aura.webp';
import fighterCloud from '../assets/rank-rig/03-warrior-cloud.webp';
import fighterParticles from '../assets/rank-rig/03-warrior-particles.webp';
import turtleCore from '../assets/rank-rig/05-turtle-disciple-core.webp';
import turtleAura from '../assets/rank-rig/05-turtle-disciple-aura.webp';
import turtleCloud from '../assets/rank-rig/05-turtle-disciple-cloud.webp';
import turtleParticles from '../assets/rank-rig/05-turtle-disciple-particles.webp';
import craneCore from '../assets/rank-rig/06-turtle-successor-core.webp';
import craneAura from '../assets/rank-rig/06-turtle-successor-aura.webp';
import craneCloud from '../assets/rank-rig/06-turtle-successor-cloud.webp';
import craneParticles from '../assets/rank-rig/06-turtle-successor-particles.webp';
import superCore from '../assets/rank-rig/07-super-saiyan-core.webp';
import superAura from '../assets/rank-rig/07-super-saiyan-aura.webp';
import superCloud from '../assets/rank-rig/07-super-saiyan-cloud.webp';
import superParticles from '../assets/rank-rig/07-super-saiyan-particles.webp';
import divineCore from '../assets/rank-rig/08-divine-realm-core.webp';
import divineAura from '../assets/rank-rig/08-divine-realm-aura.webp';
import divineCloud from '../assets/rank-rig/08-divine-realm-cloud.webp';
import divineParticles from '../assets/rank-rig/08-divine-realm-particles.webp';
import kaioCore from '../assets/rank-rig/09-kaioshin-core.webp';
import kaioAura from '../assets/rank-rig/09-kaioshin-aura.webp';
import kaioCloud from '../assets/rank-rig/09-kaioshin-cloud.webp';
import kaioParticles from '../assets/rank-rig/09-kaioshin-particles.webp';
import destroyerCore from '../assets/rank-rig/10-destroyer-core.webp';
import destroyerAura from '../assets/rank-rig/10-destroyer-aura.webp';
import destroyerCloud from '../assets/rank-rig/10-destroyer-cloud.webp';
import destroyerParticles from '../assets/rank-rig/10-destroyer-particles.webp';

export const RANK_RIG_ART = {
  villager: { core: villagerCore, aura: villagerAura, cloud: villagerCloud, particles: villagerParticles },
  apprentice: { core: apprenticeCore, aura: apprenticeAura, cloud: apprenticeCloud, particles: apprenticeParticles },
  fighter: { core: fighterCore, aura: fighterAura, cloud: fighterCloud, particles: fighterParticles },
  turtle: { core: turtleCore, aura: turtleAura, cloud: turtleCloud, particles: turtleParticles },
  crane: { core: craneCore, aura: craneAura, cloud: craneCloud, particles: craneParticles },
  super: { core: superCore, aura: superAura, cloud: superCloud, particles: superParticles },
  divine: { core: divineCore, aura: divineAura, cloud: divineCloud, particles: divineParticles },
  kaio: { core: kaioCore, aura: kaioAura, cloud: kaioCloud, particles: kaioParticles },
  destroyer: { core: destroyerCore, aura: destroyerAura, cloud: destroyerCloud, particles: destroyerParticles },
};
