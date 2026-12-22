/**
 * Q47：资料速查「定时器初值」表的最长定时数字，要跟公式对得上。
 *
 * 起因（Q10 审计）：12MHz 列的「方式 0 约 9.83 毫秒」「方式 1 约 78.6 毫秒」是按 10MHz
 * 的机器周期（1.2µs）算出来的；12MHz 一个机器周期是 1µs，方式 0 应约 8.19 毫秒、
 * 方式 1 应约 65.5 毫秒。这个测试把整张表（两个晶振列 × 三种方式）全部按
 * 「周期数 × 12 ÷ 晶振频率」重算一遍，格子里的数和算出来的对不上就红。
 */
import { describe, expect, test } from 'vitest';
import { REF_SECTIONS, type RefBlock } from '../src/reference/data';

/** 表里每一种方式的机器周期数（和表格第二列、公式一致） */
const CYCLES: Array<{ label: string; cycles: number }> = [
  { label: '方式 0', cycles: 8192 },
  { label: '方式 1', cycles: 65536 },
  { label: '方式 2', cycles: 256 },
];

/** 晶振列头 → 频率（Hz） */
const COLUMNS: Array<{ head: string; fosc: number }> = [
  { head: '11.0592MHz 最长', fosc: 11_059_200 },
  { head: '12MHz 最长', fosc: 12_000_000 },
];

/** 把秒数按表格的口吻写成「约 8.19 毫秒」这种话（和手写格子的精度规矩一致：10 以下两位小数，往上一位小数） */
function fmt(sec: number): string {
  if (sec >= 0.001) {
    const ms = sec * 1000;
    const s = ms < 10 ? ms.toFixed(2) : ms < 100 ? ms.toFixed(1) : String(Number(ms.toPrecision(4)));
    return `约 ${trimZeros(s)} 毫秒`;
  }
  const us = sec * 1_000_000;
  return `约 ${trimZeros(us.toFixed(us >= 100 ? 1 : 2))} 微秒`;
}

/** 尾部的 0 不写（256.0 → 256），和「约 256 微秒」的写法对齐 */
function trimZeros(s: string): string {
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

function calcTable(): { head: string[]; rows: string[][] } {
  const section = REF_SECTIONS.find((s) => s.id === 'calc');
  expect(section, '资料速查里应有「计算器」一节').toBeTruthy();
  const blocks = (section!.blocks as RefBlock[]).filter((b) => (b as { type: string }).type === 'table');
  const table = blocks.find((b) => (b as { head: string[] }).head.includes('12MHz 最长'));
  expect(table, '计算器一节里应有带 12MHz 列的定时器表').toBeTruthy();
  return table as unknown as { head: string[]; rows: string[][] };
}

describe('资料速查：定时器最长定时表（按 周期数×12÷晶振 重算）', () => {
  const table = calcTable();

  test('表头就是两种晶振列', () => {
    expect(table.head).toEqual(['方式', '最长能数', '11.0592MHz 最长', '12MHz 最长']);
  });

  for (const col of COLUMNS) {
    for (const row of CYCLES) {
      test(`${row.label} @ ${col.head}：${row.cycles} 个机器周期`, () => {
        const r = table.rows.find((cells) => cells[0] === row.label);
        expect(r, `表里应有 ${row.label} 这一行`).toBeTruthy();
        const colIdx = table.head.indexOf(col.head);
        const cell = r![colIdx];
        const expect_ = fmt((row.cycles * 12) / col.fosc);
        expect(cell, `${row.label} 的 ${col.head} 应是「${expect_}」`).toBe(expect_);
      });
    }
  }
});
