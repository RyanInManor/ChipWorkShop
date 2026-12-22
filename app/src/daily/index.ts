/**
 * 今日速览面板（启动页左下角）：AI 资讯 / 每日一题 / 开始实验 + 今日知识卡。
 * 接口：主会话在 App.tsx 里把 <DailyPanel /> 放进 LaunchPage 的 daily 槽。
 */
import { DailyPanel } from './DailyPanel';
import type { DailyPanelProps } from './DailyPanel';
import { useNews, formatFetchedAt } from './useNews';
import type { NewsState } from './useNews';
import { QUIZ, QUIZ_COUNT, dailyQuizIndex, dailyTipIndex, dayOfYear, pickAnother } from './quiz';
import type { QuizQuestion, QuizTag } from './quiz';
import { TIPS, TIP_COUNT } from './tips';
import type { Tip } from './tips';

export { DailyPanel };
export type { DailyPanelProps };
export { useNews, formatFetchedAt };
export type { NewsState };
export { QUIZ, QUIZ_COUNT, dailyQuizIndex, dailyTipIndex, dayOfYear, pickAnother };
export type { QuizQuestion, QuizTag };
export { TIPS, TIP_COUNT };
export type { Tip };
