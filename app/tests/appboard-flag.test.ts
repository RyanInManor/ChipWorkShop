import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { APPBOARD_TEXT, OFFBOARD_TEXT, boardPrepLine } from '../src/flashText';

// 应用板例程的标注（12-18 主会话加的字段）：应用板上的器件不是「自己外接」，
// 下拉框和烧录提醒要说「要应用板」，不能借用 offboard 那句「要自己外接」。

describe('例程的 appBoard 标注', () => {
  it('标了 appBoard、没写 boardPrep → 「要用应用板」那一句', () => {
    expect(boardPrepLine({ appBoard: true })).toBe(APPBOARD_TEXT);
  });

  it('标了 appBoard、写了 boardPrep → 用例程自己那句（里面写了怎么叠板、看哪里）', () => {
    expect(boardPrepLine({ appBoard: true, boardPrep: ' 把应用板叠到基础板上 ' })).toBe('把应用板叠到基础板上');
  });

  it('offboard 那句不受影响（不在基础板上的元件才是「要自己外接」）', () => {
    expect(boardPrepLine({ offboard: true })).toBe(OFFBOARD_TEXT);
    expect(boardPrepLine({ offboard: true, appBoard: true })).toBe(OFFBOARD_TEXT);
  });

  it('内置例程里 appBoard 和 offboard 不能同时标（两句话互相矛盾）', () => {
    const both = EXAMPLES.filter((ex) => ex.appBoard && ex.offboard).map((ex) => ex.id);
    expect(both).toEqual([]);
  });
});
