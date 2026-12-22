/**
 * 趣味功能（可选）：app/src/fun/fun-*.tsx 一份文件是一个，默认导出 install()。
 * 放进这个文件夹就生效，不用改别的文件（几个子智能体各做各的，互不踩）。
 *
 * 开不开：网址 ?fun=1，或者本机存储 sncc.fun=1（ui-shot：--preset "sncc.fun=1"）。默认不开——
 * 作者看过、挑了以后再定哪几个默认开。关着的时候这些文件根本不加载，不影响启动。
 * 开着的时候也等界面画完、浏览器闲下来再装，别拖慢打开和进出工作台。
 */
let wanted = '';
try {
  wanted = new URLSearchParams(location.search).get('fun') ?? '';
  if (!wanted) wanted = localStorage.getItem('sncc.fun') ?? '';
} catch {
  wanted = '';
}
if (wanted.trim() === '1' || wanted.trim() === 'true') {
  const modules = import.meta.glob<{ default: () => void }>('./fun-*.tsx');
  const install = () => {
    for (const [file, load] of Object.entries(modules)) {
      load()
        .then((m) => m.default())
        .catch((e) => console.error('[趣味功能] ' + file + ' 没装上', e));
    }
  };
  if (document.readyState === 'complete') window.setTimeout(install, 300);
  else window.addEventListener('load', () => window.setTimeout(install, 300), { once: true });
}
