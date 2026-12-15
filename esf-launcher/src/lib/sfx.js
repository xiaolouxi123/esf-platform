/**
 * 界面音效：合成音，随包发布，无版权负担。
 *
 * 原则：
 *  - 悬停、点击这类高频声音必须极短（< 120ms），否则会烦
 *  - 同一个动作只响一次，连续悬停同一个元素不重复播
 *  - 总开关在设置里（settings.soundEnabled），默认开
 */

import hoverUrl from '../assets/sfx/ui-hover.wav';
import clickUrl from '../assets/sfx/ui-click.wav';
import tabUrl from '../assets/sfx/ui-tab.wav';
import matchUrl from '../assets/sfx/ui-match.wav';
import winUrl from '../assets/sfx/ui-win.wav';
import loseUrl from '../assets/sfx/ui-lose.wav';
import errorUrl from '../assets/sfx/ui-error.wav';

const SOURCES = {
  hover: hoverUrl,
  click: clickUrl,
  tab: tabUrl,
  match: matchUrl,
  win: winUrl,
  lose: loseUrl,
  error: errorUrl,
};

const VOLUME = {
  hover: 0.22,
  click: 0.5,
  tab: 0.42,
  match: 0.55,
  win: 0.6,
  lose: 0.55,
  error: 0.45,
};

const pool = new Map();
let enabled = true;
let lastPlayedAt = 0;
let lastPlayedName = '';

/** 由 App 在启动/设置变更时调用 */
export function setSoundEnabled(value) {
  enabled = value !== false;
}

export function isSoundEnabled() {
  return enabled;
}

function audioFor(name) {
  let audio = pool.get(name);
  if (!audio) {
    audio = new Audio(SOURCES[name]);
    audio.preload = 'auto';
    audio.volume = VOLUME[name] ?? 0.5;
    pool.set(name, audio);
  }
  return audio;
}

/**
 * 播放一个音效。
 * @param {'hover'|'click'|'tab'|'match'|'win'|'lose'|'error'} name
 */
export function playSfx(name) {
  if (!enabled || !SOURCES[name]) return;
  const now = Date.now();
  // 悬停与点击都是高频动作：同一个音效 60ms 内只响一次
  if ((name === 'hover' || name === 'click') && lastPlayedName === name && now - lastPlayedAt < 60) return;
  lastPlayedAt = now;
  lastPlayedName = name;

  try {
    const audio = audioFor(name);
    audio.currentTime = 0;
    const playing = audio.play();
    if (playing && typeof playing.catch === 'function') playing.catch(() => {});
  } catch {
    /* 音频失败不影响功能 */
  }
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'summary',
  '[role="button"]',
  '[role="tab"]',
  '[role="menuitem"]',
  'label.switch',
  'input[type="checkbox"]',
  'input[type="radio"]',
  '.nav-item',
  '.seg-btn',
  '.game-tile',
  '.room-card',
].join(',');

let releaseUiSfx = null;

/**
 * 界面音效只挂一次：悬停可点元素响 hover，点击按 data-sfx 决定。
 * 默认 click；导航/切页的元素标 data-sfx="tab"，需要别的音效就标对应名字，静音标 none。
 */
export function bindUiSfx() {
  if (releaseUiSfx) return releaseUiSfx;

  const interactiveOf = (target) =>
    target instanceof Element ? target.closest(INTERACTIVE_SELECTOR) : null;
  const isDisabled = (el) => el.matches(':disabled, [aria-disabled="true"]');
  let hovered = null;

  const onPointerOver = (event) => {
    const el = interactiveOf(event.target);
    if (!el || el === hovered || isDisabled(el)) return;
    hovered = el;
    playSfx('hover');
  };

  const onPointerOut = (event) => {
    if (!hovered) return;
    const next = event.relatedTarget;
    if (next instanceof Node && hovered.contains(next)) return;
    hovered = null;
  };

  const onClick = (event) => {
    const el = interactiveOf(event.target);
    if (!el || isDisabled(el)) return;
    const declared = el.closest('[data-sfx]')?.getAttribute('data-sfx');
    if (declared === 'none') return;
    playSfx(declared || 'click');
  };

  document.addEventListener('pointerover', onPointerOver, true);
  document.addEventListener('pointerout', onPointerOut, true);
  document.addEventListener('click', onClick, true);

  releaseUiSfx = () => {
    document.removeEventListener('pointerover', onPointerOver, true);
    document.removeEventListener('pointerout', onPointerOut, true);
    document.removeEventListener('click', onClick, true);
    hovered = null;
    releaseUiSfx = null;
  };
  return releaseUiSfx;
}

/** 结算用：赢了放 win，输了放 lose */
export function playResultSfx(won) {
  playSfx(won ? 'win' : 'lose');
}


// 九段段位各有自己的晋级音序：波形、节奏、音高都随段位变化，不依赖外部音频文件。
export const RANK_UP_SOUNDS = [
  { name: '初醒', wave: 'sine', notes: [392, 523.25], step: 0.13, hold: 0.45, vol: 0.1, bass: 98 },
  { name: '拳劲', wave: 'triangle', notes: [261.63, 329.63, 392], step: 0.1, hold: 0.32, vol: 0.13, bass: 130.81 },
  { name: '赤焰', wave: 'sawtooth', notes: [196, 246.94, 293.66, 392], step: 0.075, hold: 0.3, vol: 0.055, bass: 98 },
  { name: '气水', wave: 'sine', notes: [523.25, 587.33, 783.99, 1046.5], step: 0.095, hold: 0.45, vol: 0.12, bass: 130.81 },
  { name: '螺旋', wave: 'triangle', notes: [440, 554.37, 659.25, 880, 1108.73], step: 0.085, hold: 0.38, vol: 0.1, bass: 110 },
  { name: '雷光', wave: 'sawtooth', notes: [523.25, 659.25, 783.99, 1046.5, 1318.51], step: 0.062, hold: 0.26, vol: 0.05, bass: 164.81 },
  { name: '神境', wave: 'sine', notes: [659.25, 783.99, 987.77, 1174.66, 1567.98], step: 0.1, hold: 0.55, vol: 0.12, bass: 146.83 },
  { name: '星临', wave: 'sine', notes: [783.99, 987.77, 1174.66, 1567.98, 1975.53], step: 0.09, hold: 0.55, vol: 0.11, bass: 196 },
  { name: '破坏', wave: 'square', notes: [55, 110, 146.83, 220, 293.66, 440], step: 0.085, hold: 0.5, vol: 0.055, bass: 41.2 },
];

let rankAudioContext = null;

function rankTone(ctx, freq, at, dur, wave, vol) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(Math.max(20, freq), at);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(at);
  osc.stop(at + dur + 0.03);
}

/** 晋级演出触发：0..8 对应九个段位；总开关关闭时静默。 */
export function playRankUpSfx(tierIndex = 0) {
  if (!enabled) return;
  const Ctor = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
  if (!Ctor) return;
  try {
    if (!rankAudioContext || rankAudioContext.state === 'closed') rankAudioContext = new Ctor();
    const ctx = rankAudioContext;
    if (ctx.state === 'suspended') {
      const resumed = ctx.resume();
      if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
    }
    const def = RANK_UP_SOUNDS[Math.max(0, Math.min(RANK_UP_SOUNDS.length - 1, Number(tierIndex) || 0))];
    const start = ctx.currentTime + 0.03;
    rankTone(ctx, def.bass, start, def.hold * 1.25, 'sine', def.vol * 0.85);
    def.notes.forEach((note, i) => {
      const at = start + i * def.step;
      rankTone(ctx, note, at, def.hold, def.wave, def.vol);
      rankTone(ctx, note * 2, at, def.hold * 0.65, 'sine', def.vol * 0.24);
    });
  } catch {
    /* WebAudio 不可用或仍被浏览器拦截时静默，不影响晋级流程 */
  }
}

export default { playSfx, playResultSfx, playRankUpSfx, setSoundEnabled, isSoundEnabled, bindUiSfx };
