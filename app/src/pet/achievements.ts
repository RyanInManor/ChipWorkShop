/**
 * 芯片养成 · 成就清单。
 * 只写能从学习事件（app/src/home/learnEvents.ts）判断出来的——学生在软件里真的做过什么，就有什么。
 * 判断用的数字都在宠物存档里（state.ts 每来一笔事件就加一加），不回头翻整份学习记录。
 * check 是纯函数：给它一份计数快照，它只回答「够不够」。
 */

/** 判断成就用的计数快照（state.ts 存档里攒出来的数字 + 现在的等级） */
export interface AchvCounters {
  quizOk: number;
  quizDone: number;
  buildOk: number;
  buildFail: number;
  runCount: number;
  /** 跑自己的工程（不带例程编号的运行）的次数 */
  ownRuns: number;
  flashOk: number;
  /** 跑起来过的不同例程个数 */
  examplesRunCount: number;
  gamesPlayed: number;
  gamesWon: number;
  tasksSubmitted: number;
  /** 来过的天数（每天第一次打开算一天） */
  visitTotal: number;
  /** 连续来访天数（从最近往回数） */
  visitStreak: number;
  /** 连着答对题的天数（state.ts 每答对一天数一天） */
  quizStreak: number;
  /** 现在几级（1~6） */
  level: number;
  /** 跑起来过的例程编号（流水灯这类「点名」成就用它） */
  seenExamples: readonly string[];
}

export type AchvKind = 'build' | 'run' | 'flash' | 'quiz' | 'streak' | 'game' | 'task' | 'visit' | 'grow';

export interface AchvDef {
  id: string;
  title: string;
  /** 卡片和列表里的一句话 */
  desc: string;
  kind: AchvKind;
  check: (c: AchvCounters) => boolean;
}

/** 流水灯例程的编号（app/src/examples/basic.ts），点亮它算一件大事 */
export const FLOW_LED_ID = 'flow-led';

export const ACHIEVEMENTS: AchvDef[] = [
  { id: 'first-build', title: '动手编译', desc: '第一次把代码编译成了 HEX', kind: 'build', check: (c) => c.buildOk >= 1 },
  { id: 'first-run', title: '跑起来了', desc: '第一次让程序运行起来', kind: 'run', check: (c) => c.runCount >= 1 },
  { id: 'first-flash', title: '装进真芯片', desc: '第一次烧录成功', kind: 'flash', check: (c) => c.flashOk >= 1 },
  { id: 'flow-led', title: '点亮流水灯', desc: '跑通了流水灯例程', kind: 'run', check: (c) => c.seenExamples.includes(FLOW_LED_ID) },
  { id: 'examples-5', title: '例程常客', desc: '跑过 5 个不同的例程', kind: 'run', check: (c) => c.examplesRunCount >= 5 },
  { id: 'examples-10', title: '博览群程', desc: '跑过 10 个不同的例程', kind: 'run', check: (c) => c.examplesRunCount >= 10 },
  { id: 'run-own', title: '自己的程序', desc: '第一次运行自己写的实验', kind: 'run', check: (c) => c.ownRuns >= 1 },
  { id: 'run-10', title: '跑了个痛快', desc: '程序运行满 10 次', kind: 'run', check: (c) => c.runCount >= 10 },
  { id: 'quiz-1', title: '第一题', desc: '答对第一道题', kind: 'quiz', check: (c) => c.quizOk >= 1 },
  { id: 'quiz-10', title: '小题库', desc: '答对 10 道题', kind: 'quiz', check: (c) => c.quizOk >= 10 },
  { id: 'quiz-50', title: '答题高手', desc: '答对 50 道题', kind: 'quiz', check: (c) => c.quizOk >= 50 },
  { id: 'quizdone-20', title: '敢于下笔', desc: '答满 20 道题，对错都算数', kind: 'quiz', check: (c) => c.quizDone >= 20 },
  { id: 'streak-3', title: '三日温故', desc: '连着 3 天都答对过题', kind: 'streak', check: (c) => c.quizStreak >= 3 },
  { id: 'streak-7', title: '一周不断', desc: '连着 7 天都答对过题', kind: 'streak', check: (c) => c.quizStreak >= 7 },
  { id: 'game-1', title: '课间十分钟', desc: '玩了一局小游戏', kind: 'game', check: (c) => c.gamesPlayed >= 1 },
  { id: 'game-win-1', title: '第一场胜利', desc: '小游戏赢了一局', kind: 'game', check: (c) => c.gamesWon >= 1 },
  { id: 'task-1', title: '交作业啦', desc: '交了第一份作业', kind: 'task', check: (c) => c.tasksSubmitted >= 1 },
  { id: 'task-3', title: '作业熟手', desc: '交满 3 份作业', kind: 'task', check: (c) => c.tasksSubmitted >= 3 },
  { id: 'build-10', title: '编译熟手', desc: '编译成功满 10 次', kind: 'build', check: (c) => c.buildOk >= 10 },
  { id: 'build-grit', title: '越挫越勇', desc: '编译失败过 5 次还是成功了', kind: 'build', check: (c) => c.buildFail >= 5 && c.buildOk >= 1 },
  { id: 'flash-3', title: '烧录老手', desc: '烧录成功满 3 次', kind: 'flash', check: (c) => c.flashOk >= 3 },
  { id: 'visit-3', title: '常来常往', desc: '连着 3 天打开芯工坊', kind: 'visit', check: (c) => c.visitStreak >= 3 },
  { id: 'visit-7', title: '七日之约', desc: '连着 7 天打开芯工坊', kind: 'visit', check: (c) => c.visitStreak >= 7 },
  { id: 'visit-10', title: '老朋友', desc: '来过 10 天', kind: 'visit', check: (c) => c.visitTotal >= 10 },
  { id: 'level-3', title: '长大了些', desc: '小芯片长到了 3 级', kind: 'grow', check: (c) => c.level >= 3 },
  { id: 'level-max', title: '芯灵诞生', desc: '小芯片满级了', kind: 'grow', check: (c) => c.level >= 6 },
];
