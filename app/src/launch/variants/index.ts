/**
 * 主界面的几套样子：app/src/launch/variants/Launch<名字>.tsx 一个文件是一套（都收 LaunchPageProps，接口见 ../LaunchPage.tsx）。
 * 选哪套：网址 ?launch=<小写名字>，或者本机存储 sncc.launch=<小写名字>；都没写、或者写的名字没有，就用原来的启动页。
 * （几套同时在做、给作者挑的时候用；定稿以后把选中的那套设成默认。）
 */
import type { ComponentType } from 'react';
import type { LaunchPageProps } from '../LaunchPage';

const modules = import.meta.glob<{ default: ComponentType<LaunchPageProps> }>('./Launch*.tsx', { eager: true });

export const LAUNCH_VARIANTS: Record<string, ComponentType<LaunchPageProps>> = {};
for (const [file, m] of Object.entries(modules)) {
  const name = /Launch([A-Za-z0-9]+)\.tsx$/.exec(file)?.[1]?.toLowerCase();
  if (name && m?.default) LAUNCH_VARIANTS[name] = m.default;
}

/** 没指定时用哪套。作者 12-17 选了「主界面 A 继续优化」（= aplus）。以前默认是原来的启动页，
 *  而小游戏这些功能的卡片只挂在新主界面上——他找了一圈「没看到你的小游戏」，所以从这版起默认就是新主界面 */
export const DEFAULT_LAUNCH = 'aplus';

/** 现在该用哪套（网址优先，其次本机存储）；都没写就用默认那套。想临时回原来的启动页：网址 ?launch=orig */
export function launchStyle(): string {
  try {
    const q = new URLSearchParams(location.search).get('launch');
    if (q && q.trim()) return q.trim().toLowerCase();
    return (localStorage.getItem('sncc.launch') ?? '').trim().toLowerCase() || DEFAULT_LAUNCH;
  } catch {
    return DEFAULT_LAUNCH;
  }
}

/** 按名字拿那一套主界面；没指定、或者指定的那套不存在，回 undefined（调用方用原来的启动页） */
export function launchComponent(style: string = launchStyle()): ComponentType<LaunchPageProps> | undefined {
  return style ? LAUNCH_VARIANTS[style] : undefined;
}
