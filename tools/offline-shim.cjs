// 断网模拟：让本机服务“以为没联网”，用来验证断网可用——不用真的去禁用电脑的网卡。
// 用法（Git Bash）：
//   SNCC_PORT=47999 SNCC_OFFLINE=1 NODE_OPTIONS="--require <仓库目录>/tools/offline-shim.cjs" node service/dist/main.js --no-open
// 然后访问 http://127.0.0.1:47999/api/scenery 、/api/news?cat=ai ，应该分别拿到内置风景包里的图、上次的新闻缓存（或空列表 + 中文提示）。
// 原理：服务里所有联网都走全局 fetch；这里把全局 fetch 换成“立刻失败”，并把 DNS 解析也拦掉（双保险）。
'use strict';
if (process.env.SNCC_OFFLINE !== '1') return;

const err = () => Object.assign(new Error('断网模拟：SNCC_OFFLINE=1'), { code: 'ENOTFOUND', cause: undefined });

globalThis.fetch = function offlineFetch() {
  return Promise.reject(err());
};

const dns = require('node:dns');
const net = require('node:net');
const realLookup = dns.lookup;
for (const name of ['lookup', 'resolve4', 'resolve6', 'resolve']) {
  if (typeof dns[name] === 'function') {
    dns[name] = function offlineDns(...args) {
      // IP 字面量（127.0.0.1 这类）本来就不走网络，必须放行：服务监听 127.0.0.1 时内部也会经过 dns.lookup，
      // 一起拦掉的话服务一起来就因为“解析不了 127.0.0.1”悄悄退出（2026-12-16 踩过）
      if (name === 'lookup' && typeof args[0] === 'string' && net.isIP(args[0]) > 0) return realLookup.apply(this, args);
      const cb = args.find((a) => typeof a === 'function');
      if (cb) process.nextTick(() => cb(err()));
      else return Promise.reject(err());
    };
  }
}
process.stderr.write('[SNCC] 断网模拟已开启（SNCC_OFFLINE=1）：所有联网请求都会立刻失败\n');
