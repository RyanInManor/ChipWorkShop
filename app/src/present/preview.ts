/**
 * 【只给开发验证用】网址带 ?presentpreview=1 时，把 <PresentOverlay /> 挂到一个临时 div 里，
 * 无头截图就能不开窗口看到演示模式的效果（正式版由主会话把这两个组件挂到 App / 设置弹层）。
 * 平时（网址没带这个参数）只有一次字符串查找的开销，什么都不加载。
 * 接线：home/panels/present-mode.tsx（开机就随面板名单加载的登记文件）import 本文件；
 * 主会话挂上正式组件后这行 import 留着也不影响。注意：正式挂载以后，别再带 ?presentpreview=1
 * 打开正式软件——会挂出第二套浮层（两个圆环）。
 */
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';

if (typeof location !== 'undefined' && location.search.indexOf('presentpreview') !== -1) {
  void import('./index').then((m) => {
    const host = document.createElement('div');
    host.id = 'pm-preview';
    document.body.appendChild(host);
    createRoot(host).render(createElement(m.PresentOverlay));
  });
}
