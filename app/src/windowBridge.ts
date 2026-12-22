/**
 * 和桌面窗口（desktop\SnccWindow.cs）之间的几句话。只用到收发文字消息这两样。
 * 在普通浏览器 / 备用窗口（Edge 的应用窗口）里没有这条通道：hostBridge() 返回 null，全屏走浏览器自己的接口。
 */
export interface WebViewBridge {
  addEventListener(type: string, fn: (e: { data: unknown }) => void): void;
  removeEventListener(type: string, fn: (e: { data: unknown }) => void): void;
  postMessage(text: string): void;
}

type BridgeHost = { chrome?: { webview?: WebViewBridge } };

const fsPreview = (): boolean => typeof location !== 'undefined' && /[?&]fspreview\b/.test(location.search);

/**
 * 开发预览用（地址后面加 ?fspreview）：在没有桌面窗口的浏览器里（无头浏览器、内置浏览器）也能看到
 * 全屏时右上角的那几颗按钮（点它们走 toggleFullscreen；F11 被拦掉了，App.tsx 只挡浏览器默认行为，不挂动作）。
 * 只是看布局用的，消息发出去由它自己回。
 */
const previewBridge: WebViewBridge = {
  addEventListener: (type, fn) => window.addEventListener(type, fn as unknown as EventListener),
  removeEventListener: (type, fn) => window.removeEventListener(type, fn as unknown as EventListener),
  postMessage: (text) => {
    if (text !== 'sncc:get-fullscreen' && text !== 'sncc:toggle-fullscreen') return;
    if (text === 'sncc:toggle-fullscreen') previewOn = !previewOn;
    setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: previewOn ? 'sncc:fullscreen-on' : 'sncc:fullscreen-off' })), 0);
  },
};
let previewOn = true;

export function hostBridge(): WebViewBridge | null {
  if (typeof window === 'undefined') return null;
  const real = (window as unknown as BridgeHost).chrome?.webview;
  if (real) return real;
  return fsPreview() ? previewBridge : null;
}

/** 一打开是不是全屏：窗口那头在页面脚本跑起来之前先写了这个标记（界面一起来就摆对右上角的按钮，不闪） */
export function bootFullscreen(): boolean {
  if (typeof window === 'undefined') return false;
  return (window as unknown as { __SNCC_FULLSCREEN?: boolean }).__SNCC_FULLSCREEN === true || fsPreview();
}

/** 全屏 ⇄ 小窗口。有桌面窗口时由它换窗口样式；没有（备用窗口 / 浏览器）就用浏览器自己的全屏 */
export function toggleFullscreen(): void {
  const bridge = hostBridge();
  if (bridge) {
    bridge.postMessage('sncc:toggle-fullscreen');
    return;
  }
  if (typeof document === 'undefined') return; // 不在页面里（Node 测试环境）
  const doc = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
  if (document.fullscreenElement || doc.webkitFullscreenElement) {
    if (document.exitFullscreen) void document.exitFullscreen().catch(() => undefined);
    else doc.webkitExitFullscreen?.();
    return;
  }
  void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

/** 最小化到任务栏（全屏时窗口没有标题栏，这个按钮由界面给）。没有桌面窗口时什么都不做 */
export function minimizeWindow(): void {
  hostBridge()?.postMessage('sncc:minimize');
}

/** 关窗口：桌面窗口会先回来问一声“有没有没保存的改动”（和点标题栏的 × 一样）；没有桌面窗口就让浏览器关这个页 */
export function requestClose(): void {
  const bridge = hostBridge();
  if (bridge) bridge.postMessage('sncc:close');
  else window.close();
}

let exitApproved = false;

/**
 * 「设置 → 退出芯工坊」：学生已经明确要走了，窗口立刻关，不再问“有没有没保存的改动”
 * （草稿每半秒自动存一次，没什么可丢的——作者 12-17：「建议是立刻关闭，还整个过程干什么」）
 */
export function requestExit(): void {
  exitApproved = true;
  requestClose();
}

/** 窗口问“能不能关”的时候用：是「退出芯工坊」发起的就直接回可以关 */
export function isExitApproved(): boolean {
  return exitApproved;
}
