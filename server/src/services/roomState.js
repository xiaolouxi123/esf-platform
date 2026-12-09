'use strict';

/**
 * 房态版本号（A1）。
 *
 * /api/servers 的短缓存要跟着「房态变化」一起失效，否则会出现
 * 「服务端已经锁服/开房，客户端还能看到可加入」的陈旧窗口。
 *
 * 做法：任何会影响服务器列表的写操作（开房、开始、结束、结算、
 * 票据状态变化……）都调一次 bumpRoomState()，版本号 +1；
 * 缓存条目记下自己是在哪个版本下算出来的，版本对不上就直接作废。
 *
 * 只在进程内计数：多实例部署时各算各的，缓存不共享，语义仍然正确
 * （写操作发生在哪个实例，那个实例的缓存就失效；其它实例最多多等一个 TTL）。
 */

let version = 0;

function bumpRoomState() {
  version += 1;
  return version;
}

function getRoomStateVersion() {
  return version;
}

module.exports = { bumpRoomState, getRoomStateVersion };
