/**
 * 演示模式对外的组件：主会话要挂的两样都在这里。
 *   - <PresentOverlay /> 挂到 App 最外层（App.tsx 返回的 <> 里、<ConfirmDialog /> 旁边）：浮层本体，
 *     开关状态变了它自己出现 / 收起，不占布局；
 *   - <PresentToggle /> 放进设置弹层（TopBar.tsx 的 SettingsPopover，排进设置项里）：就是一颗开关。
 * 挂上这两样之后，演示模式在正式软件里就全通了；面板卡片（老师工具 → 演示模式）走的是插座自己的路。
 */
export { PresentOverlay } from './PresentOverlay';
export { PresentToggle } from './PresentToggle';
export { presentOn, setPresent, togglePresent, usePresentOn, PRESENT_FONT_SIZE } from './present';
