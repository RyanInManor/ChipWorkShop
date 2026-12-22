/**
 * 芯片养成的对外接口（主界面 / 工作台要挂的都在这里，主会话来挂）：
 *   <PetOverlay />  挂在 App 最外层：听学习事件给经验、发成就惊喜卡片（不占布局）
 *   <PetMini />     小挂件（宠物 + 等级 + 经验条，约 120×120；props { onClick?, size?: 'sm' | 'md' }）
 *   petBadge()      主界面卡片角标：「3 级」
 *   petLevel()      现在几级（1~6）
 * 数值规则 / 成就判断 / 存档引擎都在同目录的 rules.ts / achievements.ts / state.ts。
 */
export { PetMini } from './PetMini';
export { PetOverlay } from './PetOverlay';
export { petBadge, petLevel } from './state';
