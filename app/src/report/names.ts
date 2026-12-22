/**
 * 学情报告里「编号 → 人话名字」的两个小转换（学生侧和老师侧都用）。
 */
import { EXAMPLES } from '../examples';
import { HOME_PANELS } from '../home/panels';

/** 例程编号 → 名字（没登记过的显示编号本身） */
export function exampleName(id: string): string {
  return EXAMPLES.find((x) => x.id === id)?.name ?? id;
}

/** 小游戏（功能面板）编号 → 名字（功能没登记的显示编号本身） */
export function gameName(id: string): string {
  return HOME_PANELS.find((p) => p.id === id)?.title ?? id;
}
