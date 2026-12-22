/**
 * 界面和桌面窗口之间那几句话（windowBridge.ts）：全屏切换、最小化、关闭都走同一条通道。
 * 没有桌面窗口（备用窗口 / 浏览器）时不许出错、不许乱发。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootFullscreen, hostBridge, isExitApproved, minimizeWindow, requestClose, requestExit, toggleFullscreen, type WebViewBridge } from '../src/windowBridge';

const g = globalThis as { window?: unknown; document?: unknown };

const fakeBridge = (): WebViewBridge & { sent: string[] } => {
  const sent: string[] = [];
  return { sent, addEventListener: () => undefined, removeEventListener: () => undefined, postMessage: (t: string) => sent.push(t) };
};

afterEach(() => {
  delete g.window;
  delete g.document;
});

describe('桌面窗口的通道', () => {
  it('没有 window（Node 测试环境）/ 没有桌面窗口：hostBridge() 是 null，一打开不算全屏', () => {
    delete g.window;
    expect(hostBridge()).toBeNull();
    expect(bootFullscreen()).toBe(false);
    expect(() => toggleFullscreen()).not.toThrow();
    expect(() => minimizeWindow()).not.toThrow();
  });

  it('一打开是不是全屏：看窗口那头提前写的标记', () => {
    g.window = { __SNCC_FULLSCREEN: true };
    expect(bootFullscreen()).toBe(true);
    g.window = {};
    expect(bootFullscreen()).toBe(false);
  });

  it('F11 / 按钮：把“切换全屏”告诉窗口；最小化、关闭各是一句话', () => {
    const b = fakeBridge();
    g.window = { chrome: { webview: b } };
    expect(hostBridge()).toBe(b);
    toggleFullscreen();
    minimizeWindow();
    requestClose();
    expect(b.sent).toEqual(['sncc:toggle-fullscreen', 'sncc:minimize', 'sncc:close']);
  });

  it('没有桌面窗口的页（备用窗口 / 浏览器）：F11 用浏览器自己的全屏，关窗口用 window.close', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const exitFullscreen = vi.fn(() => Promise.resolve());
    const close = vi.fn();
    g.window = { close };
    g.document = { fullscreenElement: null, documentElement: { requestFullscreen }, exitFullscreen };
    toggleFullscreen();
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    g.document = { ...g.document, fullscreenElement: {} };
    toggleFullscreen();
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    requestClose();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('「退出芯工坊」：直接让窗口关，并记下“这是明确要退出”——窗口再问“能不能关”时界面直接回可以关（不再弹确认框）', () => {
    const b = fakeBridge();
    g.window = { chrome: { webview: b } };
    expect(isExitApproved()).toBe(false);
    requestExit();
    expect(b.sent).toEqual(['sncc:close']);
    expect(isExitApproved()).toBe(true);
  });
});
