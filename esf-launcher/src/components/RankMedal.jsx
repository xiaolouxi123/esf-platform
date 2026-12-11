import { useEffect, useRef, useState } from 'react';
import {
  ACESFilmicToneMapping,
  AmbientLight,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  Shape,
  SRGBColorSpace,
  TextureLoader,
  TorusGeometry,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RANK_TIERS } from '../lib/rankLadder';
import villagerArt from './assets/esf-rank-villager.jpg';
import apprenticeArt from './assets/esf-rank-apprentice.jpg';
import fighterArt from './assets/esf-rank-fighter.jpg';
import championArt from './assets/esf-rank-champion.jpg';
import turtleArt from './assets/esf-rank-turtle.jpg';
import craneArt from './assets/esf-rank-crane.jpg';
import superArt from './assets/esf-rank-super.jpg';
import divineArt from './assets/esf-rank-divine.jpg';
import kaioArt from './assets/esf-rank-kaio.jpg';
import destroyerArt from './assets/esf-rank-destroyer.jpg';

// 天梯段位徽章（龙珠体系 · 实时 3D）：一枚会转的金属勋章，正面是段位人物立绘，
// 边框用 rankLadder 里的 metal / color，底部 5 颗立体星对应当前段位内星数。
// props 与旧版一致（tier / stars / size / className）。
// 所有徽章共用一个 WebGL 上下文（getShared），各自 blit 到自己的 2D canvas，
// 避免页面上出现几十个上下文被浏览器回收。

/* 本文件里的颜色字面量是 canvas / WebGL 绘制色：
   canvas 2D 的 fillStyle / createRadialGradient 不解析 CSS 变量，
   所以这里保留 hex 与 rgba 字面量（详见 lib/rankLadder.js 的同款说明）。 */
const ART = {
  villager: villagerArt,
  apprentice: apprenticeArt,
  fighter: fighterArt,
  champion: championArt,
  turtle: turtleArt,
  crane: craneArt,
  super: superArt,
  divine: divineArt,
  kaio: kaioArt,
  destroyer: destroyerArt,
};

const RENDER_SIZE = 512;
const STAR_ANGLES = [-140, -112.5, -85, -57.5, -30];
const STAR_RADIUS = 0.78;

function starShape(outer, inner, points) {
  const shape = new Shape();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outer : outer * inner;
    const a = (Math.PI / points) * i - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128, 128, 18, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.5)');
  grad.addColorStop(0.9, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

// 立绘还没加载完（或加载失败）时的兜底：段位色渐变 + 一颗龙珠
function placeholderTexture(meta) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(256, 230, 40, 256, 256, 320);
  grad.addColorStop(0, meta.color);
  grad.addColorStop(1, '#0b0e14');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = '#eb6c36';
  g.beginPath();
  g.arc(256, 256, 132, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.32)';
  g.beginPath();
  g.ellipse(206, 200, 48, 26, -0.5, 0, Math.PI * 2);
  g.fill();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

// 勋章背面：段位金属底 + 一颗龙珠（悬停转过去时看到）
function backTexture(meta) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  const bg = g.createRadialGradient(256, 256, 30, 256, 256, 300);
  bg.addColorStop(0, meta.metal[0]);
  bg.addColorStop(0.55, meta.metal[1]);
  bg.addColorStop(1, '#141821');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = meta.color;
  g.lineWidth = 10;
  g.beginPath();
  g.arc(256, 256, 208, 0, Math.PI * 2);
  g.stroke();
  const ball = g.createRadialGradient(210, 200, 20, 256, 256, 150);
  ball.addColorStop(0, '#ffb35c');
  ball.addColorStop(0.55, '#eb6c36');
  ball.addColorStop(1, '#b3441a');
  g.fillStyle = ball;
  g.beginPath();
  g.arc(256, 256, 128, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.38)';
  g.beginPath();
  g.ellipse(204, 198, 46, 24, -0.5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#7a2c0c';
  [[256, 200], [212, 256], [300, 256], [256, 312]].forEach(([x, y]) => {
    g.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? 20 : 9;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  });
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

const backCache = new Map();
function backFor(meta) {
  if (!backCache.has(meta.key)) backCache.set(meta.key, backTexture(meta));
  return backCache.get(meta.key);
}

const textureCache = new Map();
function textureFor(meta) {
  if (textureCache.has(meta.key)) return textureCache.get(meta.key);
  const entry = { tex: placeholderTexture(meta) };
  textureCache.set(meta.key, entry);
  const src = ART[meta.key];
  if (src) {
    new TextureLoader().load(
      src,
      (tex) => {
        tex.colorSpace = SRGBColorSpace;
        tex.anisotropy = 4;
        entry.tex = tex;
      },
      undefined,
      () => {},
    );
  }
  return entry;
}

let shared = null;
let sharedBroken = false;

function getShared() {
  if (shared) return shared;
  if (sharedBroken) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = RENDER_SIZE;
    canvas.height = RENDER_SIZE;
    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(RENDER_SIZE, RENDER_SIZE, false);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setClearColor(0x000000, 0);

    const scene = new Scene();
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new PerspectiveCamera(26, 1, 0.1, 40);
    camera.position.set(0, 0, 5.6);

    const glow = new Mesh(
      new PlaneGeometry(2.9, 2.9),
      new MeshBasicMaterial({
        map: glowTexture(),
        transparent: true,
        depthWrite: false,
      }),
    );
    glow.position.z = -0.7;
    scene.add(glow);

    const rimMat = new MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.18 });
    const bodyMat = new MeshStandardMaterial({ color: 0x888888, metalness: 1, roughness: 0.34 });
    const faceMat = new MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.08,
      roughness: 0.42,
      emissive: 0xffffff,
      emissiveIntensity: 0.3,
    });
    const backMat = new MeshStandardMaterial({ color: 0xffffff, metalness: 0.5, roughness: 0.36, map: backFor(RANK_TIERS[0]) });
    const bezelMat = new MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.55,
      roughness: 0.24,
      emissive: 0xffffff,
      emissiveIntensity: 0.55,
    });

    const medal = new Group();
    scene.add(medal);

    const body = new Mesh(new CylinderGeometry(1, 1, 0.22, 96, 1), bodyMat);
    body.rotation.x = Math.PI / 2;
    medal.add(body);

    const rimGeo = new TorusGeometry(1, 0.11, 24, 128);
    const rimFront = new Mesh(rimGeo, rimMat);
    rimFront.position.z = 0.06;
    const rimBack = new Mesh(rimGeo, rimMat);
    rimBack.position.z = -0.06;
    medal.add(rimFront, rimBack);

    const face = new Mesh(new CircleGeometry(0.93, 96), faceMat);
    face.position.z = 0.112;
    const back = new Mesh(new CircleGeometry(0.93, 96), backMat);
    back.position.z = -0.112;
    back.rotation.y = Math.PI;
    medal.add(face, back);

    const bezel = new Mesh(new TorusGeometry(0.95, 0.035, 16, 128), bezelMat);
    bezel.position.z = 0.115;
    medal.add(bezel);

    const starGeo = new ExtrudeGeometry(starShape(0.09, 0.42, 5), {
      depth: 0.035,
      bevelEnabled: true,
      bevelSize: 0.012,
      bevelThickness: 0.012,
      bevelSegments: 2,
    });
    const starMats = STAR_ANGLES.map((deg) => {
      const mat = new MeshStandardMaterial({ color: 0xffffff, metalness: 0.85, roughness: 0.22 });
      const star = new Mesh(starGeo, mat);
      const a = (deg * Math.PI) / 180;
      star.position.set(Math.cos(a) * STAR_RADIUS, Math.sin(a) * STAR_RADIUS, 0.126);
      star.rotation.z = a + Math.PI / 2;
      medal.add(star);
      return mat;
    });

    const key = new DirectionalLight(0xffffff, 2.4);
    key.position.set(2.4, 3.2, 5);
    const fill = new DirectionalLight(0xffffff, 0.9);
    fill.position.set(-3, -1.5, 3);
    const backLight = new DirectionalLight(0xffffff, 1.5);
    backLight.position.set(0, 2.5, -4);
    scene.add(key, fill, backLight, new AmbientLight(0xffffff, 0.25));

    shared = {
      canvas,
      renderer,
      scene,
      camera,
      apply(state) {
        faceMat.map = state.texture;
        faceMat.emissiveMap = state.texture;
        rimMat.color.set(state.metal[0]);
        bodyMat.color.set(state.metal[1]);
        backMat.map = state.backTexture;
        bezelMat.color.set(state.color);
        bezelMat.emissive.set(state.color);
        glow.material.color.set(state.color);
        glow.material.opacity = state.glow;
        starMats.forEach((mat, i) => {
          const on = i < state.stars;
          mat.color.set(on ? 0xffe9a8 : 0x2b303c);
          mat.emissive.set(on ? 0xffa51f : 0x000000);
          mat.emissiveIntensity = on ? 0.85 : 0;
        });
        medal.rotation.set(state.tiltX, state.angle, 0);
      },
    };
    return shared;
  } catch {
    sharedBroken = true;
    shared = null;
    return null;
  }
}

// 所有徽章共用一条 rAF 循环：逐个 apply → render → blit 到各自的 2D canvas
const instances = new Set();
let rafId = 0;
let lastNow = 0;

function frame(now) {
  rafId = requestAnimationFrame(frame);
  const dt = Math.min(0.05, lastNow ? (now - lastNow) / 1000 : 0.016);
  lastNow = now;
  const s = getShared();
  if (!s) return;
  instances.forEach((inst) => {
    if (!inst.visible) return;
    inst.step(now, dt);
    s.apply(inst.state);
    s.renderer.render(s.scene, s.camera);
    inst.ctx.clearRect(0, 0, inst.w, inst.h);
    inst.ctx.drawImage(s.canvas, 0, 0, inst.w, inst.h);
  });
}

function ensureLoop() {
  if (rafId || instances.size === 0) return;
  lastNow = 0;
  rafId = requestAnimationFrame(frame);
}

export default function RankMedal({ tier = 0, stars = 1, size = 96, className = '' }) {
  const hostRef = useRef(null);
  const canvasRef = useRef(null);
  const [fallback] = useState(() => getShared() === null);
  const index = Math.max(0, Math.min(RANK_TIERS.length - 1, Number(tier) || 0));
  const meta = RANK_TIERS[index];
  const safeStars = Math.max(1, Math.min(5, Number(stars) || 1));

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return undefined;
    const s = getShared();
    if (!s) return undefined;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.max(24, Math.round(size * dpr));
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.imageSmoothingQuality = 'high';

    const entry = textureFor(meta);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const state = {
      texture: entry.tex,
      backTexture: backFor(meta),
      metal: meta.metal,
      color: meta.color,
      stars: safeStars,
      angle: -0.42,
      tiltX: -0.16,
      glow: 0.75,
    };
    let hovered = false;
    let spin = 0;
    const t0 = performance.now();

    const inst = {
      ctx,
      w: px,
      h: px,
      visible: true,
      state,
      step(now, dt) {
        state.texture = entry.tex;
        const still = Boolean(host.closest('.is-static-motion')) || reduce.matches;
        if (still) {
          spin = 0;
          state.angle = -0.42;
          state.glow = 0.55;
          return;
        }
        const t = (now - t0) / 1000;
        if (hovered) {
          spin += dt * 3.4;
          if (spin > Math.PI * 2) spin -= Math.PI * 2;
        } else if (spin !== 0) {
          const target = spin > Math.PI ? Math.PI * 2 : 0;
          spin += (target - spin) * Math.min(1, dt * 6);
          if (Math.abs(target - spin) < 0.01) spin = 0;
        }
        state.angle = Math.sin(t * 0.9) * 0.62 + spin;
        state.glow = 0.72 + Math.sin(t * 1.7) * 0.16;
      },
    };
    instances.add(inst);
    ensureLoop();

    const onEnter = () => { hovered = true; };
    const onLeave = () => { hovered = false; };
    host.addEventListener('pointerenter', onEnter);
    host.addEventListener('pointerleave', onLeave);

    let io = null;
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((entries) => {
        entries.forEach((e) => { inst.visible = e.isIntersecting; });
      }, { rootMargin: '120px' });
      io.observe(host);
    }

    return () => {
      instances.delete(inst);
      host.removeEventListener('pointerenter', onEnter);
      host.removeEventListener('pointerleave', onLeave);
      if (io) io.disconnect();
      if (instances.size === 0 && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
  }, [meta, safeStars, size]);

  return (
    <div
      ref={hostRef}
      className={('rank-medal ' + className).trim()}
      style={{ width: size, height: size }}
      role="img"
      aria-label={meta.name + ' ' + safeStars + ' 星'}
    >
      {fallback ? (
        <img className="rank-medal-fallback" src={ART[meta.key]} alt="" />
      ) : (
        <canvas ref={canvasRef} aria-hidden="true" />
      )}
    </div>
  );
}
