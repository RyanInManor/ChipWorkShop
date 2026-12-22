/**
 * 界面皮肤：app/src/skins/skin-<名字>.css 一份文件就是一套，里面的规则都挂在 html[data-skin="<名字>"] 下面。
 * 这里把所有皮肤文件引进来——往这个文件夹里放一份就生效，不用改别的文件（几个子智能体各做各的，互不踩）。
 *
 * 哪一套生效：网址带 ?skin=<名字>（开发预览），或者本机存储里 sncc.skin=<名字>
 * （ui-shot：--preset "sncc.skin=<名字>"）。都没指定就不挂 data-skin，界面走原来那套样式。
 * 这段在界面脚本之前跑（main.tsx 先 import 这一个），所以不会先闪一下原样再换皮肤。
 *
 * 学生换皮肤：设置弹层里的「外观」（SkinPicker.tsx），点一下当场换、记进本机存储，不用重开软件。
 */
const skins = import.meta.glob('./skin-*.css', { eager: true });
void skins; // 只要它的副作用（样式被注入），不用导出的东西

/**
 * 每套皮肤在设置里显示的名字和一句话说明；键＝文件名里 skin- 后面那一段。新放的皮肤文件没写在这里就只显示名字。
 * preview: true ＝ 只是候选，只给开发预览（网址 ?skin=<名字>、ui-shot 的 preset），不出现在设置的「外观」里——等作者挑完再合进默认或删掉
 */
const SKIN_INFO: Record<string, { name: string; hint: string; preview?: boolean }> = {
  // 下面两套是「默认皮肤继续优化」的候选（12-17，等作者挑；挑定后合进默认、把文件删掉）。没挑之前不进设置
  'a-glass': { name: '默认 · 更透（候选）', hint: '玻璃更通透、层次更多，风景从面板后面透出来', preview: true },
  'a-detail': { name: '默认 · 更精工（候选）', hint: '强调色的用法和控件状态更分明，像一台仪器', preview: true },
  cyber: { name: '赛博工坊', hint: '机器操作台：实心深色面板，一种发光色' },
  retro: { name: '复古实验室', hint: '八十年代的仪器：琥珀色按键、磷光屏' },
  line: { name: '极简线框', hint: '摊在桌上的一张工程图纸' },
};

/** 能选的皮肤：第一套是默认（不挂皮肤），其余按 SKIN_INFO 里写的顺序排，没写进去的新皮肤排在最后；标了 preview 的候选不进这个名单 */
export const SKIN_LIST: ReadonlyArray<{ id: string; name: string; hint: string }> = [
  { id: '', name: '默认', hint: '深色半透明面板压在每日风景上' },
  ...Object.keys(skins)
    .map((file) => /^\.\/skin-([\w-]+)\.css$/.exec(file)?.[1] ?? '')
    .filter((id) => Boolean(id) && !SKIN_INFO[id]?.preview)
    .sort((a, b) => {
      const ka = Object.keys(SKIN_INFO).indexOf(a);
      const kb = Object.keys(SKIN_INFO).indexOf(b);
      return (ka < 0 ? 999 : ka) - (kb < 0 ? 999 : kb) || a.localeCompare(b);
    })
    .map((id) => ({ id, name: SKIN_INFO[id]?.name ?? id, hint: SKIN_INFO[id]?.hint ?? '' })),
];

/** 现在挂的是哪一套（空串＝默认） */
export function currentSkin(): string {
  return document.documentElement.dataset.skin ?? '';
}

/** 只把皮肤挂到 <html> 上（不记）。名字不合法就当默认 */
function applySkin(name: string): void {
  if (/^[\w-]{1,24}$/.test(name)) document.documentElement.dataset.skin = name;
  else delete document.documentElement.dataset.skin;
}

/** 换皮肤：当场换，并记进本机存储（下次打开还是这套）。传空串＝回到默认 */
export function setSkin(id: string): void {
  const name = SKIN_LIST.some((s) => s.id === id) ? id : '';
  applySkin(name);
  try {
    if (name) localStorage.setItem('sncc.skin', name);
    else localStorage.removeItem('sncc.skin');
  } catch {
    /* 本机存储不让用：这次打开期间有效就行 */
  }
}

let wanted = '';
try {
  wanted = new URLSearchParams(location.search).get('skin') ?? '';
  if (!wanted) wanted = localStorage.getItem('sncc.skin') ?? '';
} catch {
  wanted = '';
}
applySkin(wanted.trim());
