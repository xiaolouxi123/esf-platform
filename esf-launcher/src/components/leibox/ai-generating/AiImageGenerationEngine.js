/* LeiBox · ai-generating（点阵加载）
 * 来源：https://leibox.pantoria.cn/docs/animations/ai-generating
 * 上游许可与署名按 LeiBox 目录保留（Retain source notices and design-reference attribution）。
 *
 * 本地接入适配（2026-12-12，ESF 平台）：
 *   1) 网格几何（列 / 行 / 间距 / 点径）与表面尺寸改为可配置，默认值与上游一致（20×20、18px、12px）。
 *   2) 去掉上游演示文案「AI is designing the poster」，标题改为可选，默认不渲染。
 *   3) 点的颜色不再写死灰阶：JS 只输出强度变量 --i，颜色由页面 CSS 用项目 token（琥珀）着色。
 *   4) 卡片底色改为透明，避免深色舞台里出现浅色方块。
 * 其余动效曲线、焦点运动逻辑与上游一致。
 */
import { createSurface } from "./motion-runtime";

const DEFAULTS = {
  cols: 20,
  rows: 20,
  pitch: 18,
  dot: 12,
  title: "",
};

export function mountAiImageGeneration(target, options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const cols = Math.max(2, Math.round(cfg.cols));
  const rows = Math.max(2, Math.round(cfg.rows));
  const pitch = Math.max(2, cfg.pitch);
  const dotSize = Math.max(1, cfg.dot);
  const size = cols * pitch;
  const k = pitch / 18;

  const scope = createSurface(
    target,
    {
      markup: `
    <div class="container">
        ${cfg.title ? `<div class="title">${cfg.title}</div>` : ""}
        <div class="card" id="interactive-card">
            <div class="grid" id="dot-grid"></div>
        </div>
    </div>`,
      css: `
        .container {
            display: flex;
            flex-direction: column;
            gap: 20px;
            align-items: center;
            justify-content: center;
            width: 100%;
            height: 100%;
        }

        .title {
            color: var(--esf-wait-title, #a1a1aa);
            font-size: 15px;
            font-weight: 400;
            padding-left: 4px;
            letter-spacing: 0.3px;
            display: flex;
            align-items: center;
            gap: 8px;
        }

        .title::after {
            content: '';
            display: inline-block;
            width: 4px;
            height: 4px;
            background-color: var(--esf-wait-title, #a1a1aa);
            border-radius: 50%;
            animation: esf-wait-pulse 1.5s infinite opacity;
        }

        @keyframes esf-wait-pulse {
            0%, 100% { opacity: 0.3; }
            50% { opacity: 1; }
        }

        .card {
            width: ${size}px;
            height: ${size}px;
            background-color: transparent;
            border-radius: 24px;
            position: relative;
            display: flex;
            align-items: center;
            justify-content: center;
            overflow: hidden;
        }

        .grid {
            display: grid;
            grid-template-columns: repeat(${cols}, ${pitch}px);
            grid-template-rows: repeat(${rows}, ${pitch}px);
            place-items: center;
        }

        .dot {
            width: ${dotSize}px;
            height: ${dotSize}px;
            background-color: color-mix(
                in oklab,
                var(--esf-wait-dot-active, #989898) calc(var(--i, 0) * 100%),
                var(--esf-wait-dot-base, #e4e4e7)
            );
            border-radius: 50%;
            will-change: transform;
            backface-visibility: hidden;
            transform: translateZ(0) scale(0.333);
        }
    `,
      width: size,
      height: size,
      responsive: false,
    },
    options,
  );

  const { document, requestAnimationFrame } = scope;

  document.addEventListener("DOMContentLoaded", () => {
    const grid = document.getElementById("dot-grid");
    if (!grid) return;

    const dots = [];
    const effectRadius = 110 * k;
    const minScale = 0.333;
    const maxScale = 0.65;

    for (let i = 0; i < rows * cols; i += 1) {
      const dot = document.createElement("div");
      dot.className = "dot";
      grid.appendChild(dot);
      dots.push({
        el: dot,
        x: (i % cols - cols / 2) * pitch,
        y: (Math.floor(i / cols) - rows / 2) * pitch,
      });
    }

    const orbs = [
      { rx: 90 * k, ry: 70 * k, sx: 0.7, sy: 1.1, px: 0, py: 0, pulseSpeed: 0 },
      { rx: 70 * k, ry: 95 * k, sx: -1.2, sy: 0.8, px: 2, py: 1.5, pulseSpeed: 0.35 },
    ];

    const animateDots = (timestamp) => {
      const time = timestamp * 0.0012;

      const activeFocus = orbs.map((orb) => {
        const weight = orb.pulseSpeed > 0 ? (Math.sin(time * orb.pulseSpeed) + 1) / 2 : 1;
        return {
          x: Math.sin(time * orb.sx + orb.px) * orb.rx,
          y: Math.cos(time * orb.sy + orb.py) * orb.ry,
          weight,
        };
      });

      dots.forEach((dot) => {
        let combinedIntensity = 0;

        activeFocus.forEach((focus) => {
          const dx = focus.x - dot.x;
          const dy = focus.y - dot.y;
          const distance = Math.sqrt(dx * dx + dy * dy);

          if (distance < effectRadius) {
            let intensity = 1 - distance / effectRadius;
            intensity = Math.pow(intensity, 1.4) * focus.weight;
            combinedIntensity += intensity;
          }
        });

        combinedIntensity = Math.min(1, combinedIntensity);
        const scale = minScale + (maxScale - minScale) * combinedIntensity;
        dot.el.style.transform = `translateZ(0) scale(${scale})`;
        dot.el.style.setProperty("--i", combinedIntensity.toFixed(3));
      });

      requestAnimationFrame(animateDots);
    };

    requestAnimationFrame(animateDots);
  });

  scope.ready();
  return scope.controller;
}
