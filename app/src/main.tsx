/**
 * 界面入口。启动顺序要害：
 * ① 先问本机服务「现在是不是 U 盘模式（便携）」——是就把档案（进度）装进本机存储（app/src/sync/boot.ts）；
 * ② 然后才按老顺序加载界面模块：皮肤 → 趣味 → 样式 → 音效 → 界面本体。
 *    皮肤、状态仓库这些模块一加载就读本机存储，顺序反了会先闪一下默认的样子；
 *    档案装完才加载它们，画出来的第一帧就是档案里的皮肤 / 主题。
 * ③ 等不到服务（5 秒）或答了「普通模式」：直接走 ②③，一切照旧；之后后台扫一遍 U 盘存档，
 *    找到就用提示条说一声（不弹窗，合并入口在 设置 →「存档与 U 盘」）。
 */
import { createRoot } from 'react-dom/client';

// 浏览器的「后退 / 前进」在这里没有意义（软件只有一页）：把当前页钉在前进后退记录的最上面，
// 按了后退（鼠标侧键、Alt+←）也留在原地。走桌面窗口时窗口程序另外把记录清空了（desktop\SnccWindow.cs 的 ClearHistory），
// 这条给备用窗口（Edge 应用窗口）兜底。作者 12-17 按鼠标侧键，工作台一下退回了启动画面
try {
  history.pushState(null, '', location.href);
  window.addEventListener('popstate', () => history.pushState(null, '', location.href));
} catch {
  /* 个别环境不让动历史记录：那就只能靠窗口那头 */
}

async function boot(): Promise<void> {
  const { profileBoot, startupScan } = await import('./sync/boot');
  // 便携模式：先把档案装进本机存储、挂上写回；普通模式这里什么也不动（等不到服务也不拖启动，最多 5 秒）
  const profile = await profileBoot().catch(() => null);
  // 界面模块按打包时的老顺序一个个来（都在本机，连着加载也快；顺序影响样式的先后，别改成并行）
  await import('./skins'); // 皮肤要在界面之前定好（它读本机存储里要哪一套），不然会先闪一下原样
  await import('./fun'); // 趣味功能：默认关着（什么都不加载），开着时等界面画完再装
  await import('./styles.css');
  await import('./sfx');
  const { default: App } = await import('./App');
  createRoot(document.getElementById('root')!).render(<App />);
  // U 盘存档的寻找不挡启动：界面先出来，普通模式下扫到了用提示条说一声
  if (!profile) void startupScan();
}

void boot();
