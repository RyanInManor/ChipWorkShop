/**
 * 待机风景：长时间不操作，淡入全屏风景 + 大时钟 + 每日一句；动一下就回来。
 * 主会话要挂的两样都从这里拿：
 *   - <IdleScenery />：不占布局，挂最外层（App 里包一层即可）；
 *   - <IdleSettingRow />：一行设置控件，放进设置弹层。
 * 等待档位用 idleMinutes() / setIdleMinutes()（本机存储 sncc.idle.v1）。
 */
export { IdleScenery } from './IdleScenery';
export { IdleSettingRow } from './IdleSettingRow';
export { idleMinutes, setIdleMinutes, IDLE_CHOICES, DEFAULT_IDLE_MINUTES } from './idleLogic';
