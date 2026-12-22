/**
 * 你画我猜 · 词库（同屏轮流模式的画题）。全是你画我猜里画得出来的元件 / 工具 / 概念，
 * 分三档：好画（照着样子画就行）/ 中等（得想一下怎么画）/ 抽象（多半得画意思）。
 * 纯数据 + 纯挑选逻辑，不碰界面，测试直接测。
 */

export type WordTier = 'easy' | 'mid' | 'abstract';

export const TIER_NAME: Record<WordTier, string> = { easy: '好画', mid: '中等', abstract: '抽象' };

/** 画对了加几分：越抽象越值钱 */
export const TIER_POINTS: Record<WordTier, number> = { easy: 1, mid: 2, abstract: 3 };

export interface DrawWord {
  word: string;
  tier: WordTier;
}

export const DRAW_WORDS: DrawWord[] = [
  // ── 好画：有具体样子，照着画就行 ──
  { word: '电阻', tier: 'easy' },
  { word: '电容', tier: 'easy' },
  { word: 'LED', tier: 'easy' },
  { word: '灯泡', tier: 'easy' },
  { word: '电池', tier: 'easy' },
  { word: '开关', tier: 'easy' },
  { word: '电线', tier: 'easy' },
  { word: '插头', tier: 'easy' },
  { word: '螺丝刀', tier: 'easy' },
  { word: '电烙铁', tier: 'easy' },
  { word: '面包板', tier: 'easy' },
  { word: '电机', tier: 'easy' },
  { word: '风扇', tier: 'easy' },
  { word: '喇叭', tier: 'easy' },
  { word: '手电筒', tier: 'easy' },
  { word: '信号灯', tier: 'easy' },
  { word: '遥控器', tier: 'easy' },
  { word: '闹钟', tier: 'easy' },
  { word: '温度计', tier: 'easy' },
  { word: '计算器', tier: 'easy' },
  { word: '门铃', tier: 'easy' },
  { word: '充电器', tier: 'easy' },
  // ── 中等：见过才画得出 ──
  { word: '三极管', tier: 'mid' },
  { word: '二极管', tier: 'mid' },
  { word: '蜂鸣器', tier: 'mid' },
  { word: '数码管', tier: 'mid' },
  { word: '按键', tier: 'mid' },
  { word: '电位器', tier: 'mid' },
  { word: '拨码开关', tier: 'mid' },
  { word: '矩阵键盘', tier: 'mid' },
  { word: '点阵屏', tier: 'mid' },
  { word: '液晶屏', tier: 'mid' },
  { word: '晶振', tier: 'mid' },
  { word: '示波器', tier: 'mid' },
  { word: '万用表', tier: 'mid' },
  { word: '电路板', tier: 'mid' },
  { word: '焊接', tier: 'mid' },
  { word: '步进电机', tier: 'mid' },
  { word: '舵机', tier: 'mid' },
  { word: '传感器', tier: 'mid' },
  { word: '排阻', tier: 'mid' },
  { word: '保险丝', tier: 'mid' },
  { word: '变压器', tier: 'mid' },
  { word: '天线', tier: 'mid' },
  // ── 抽象：多半得画意思 ──
  { word: '单片机', tier: 'abstract' },
  { word: '定时器', tier: 'abstract' },
  { word: '中断', tier: 'abstract' },
  { word: '串口', tier: 'abstract' },
  { word: 'PWM', tier: 'abstract' },
  { word: '流水灯', tier: 'abstract' },
  { word: '地线', tier: 'abstract' },
  { word: '电源', tier: 'abstract' },
  { word: '电流', tier: 'abstract' },
  { word: '电压', tier: 'abstract' },
  { word: '信号', tier: 'abstract' },
  { word: '程序', tier: 'abstract' },
  { word: '代码', tier: 'abstract' },
  { word: '编译', tier: 'abstract' },
  { word: '烧录', tier: 'abstract' },
  { word: '复位', tier: 'abstract' },
  { word: '死循环', tier: 'abstract' },
  { word: '寄存器', tier: 'abstract' },
  { word: '二进制', tier: 'abstract' },
  { word: '仿真', tier: 'abstract' },
  { word: '时序', tier: 'abstract' },
  { word: '调试', tier: 'abstract' },
];

/** 按档位过滤（tier 不给 = 全部），洗一次牌当一局的题堆 */
export function buildWordQueue(tier?: WordTier, rnd: () => number = Math.random): string[] {
  const pool = tier ? DRAW_WORDS.filter((w) => w.tier === tier) : DRAW_WORDS.slice();
  return shuffle(pool.map((w) => w.word), rnd);
}

/** 洗牌（Fisher–Yates，不改原数组） */
export function shuffle<T>(list: T[], rnd: () => number = Math.random): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    const t = out[i];
    out[i] = out[j];
    out[j] = t;
  }
  return out;
}

/** 一个词的档位（不在词库里按中等算） */
export function tierOf(word: string): WordTier {
  return DRAW_WORDS.find((w) => w.word === word)?.tier ?? 'mid';
}
