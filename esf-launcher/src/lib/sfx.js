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

export default { playSfx, playResultSfx, setSoundEnabled, isSoundEnabled, bindUiSfx };
