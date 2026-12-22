/** 音乐播放器统一出口：App.tsx 只要 import 这一个入口就够 */
export { player } from './engine';
export type { PlayerState } from './engine';
export { PlayerDock } from './PlayerDock';
export type { PlayerDockVariant } from './PlayerDock';
