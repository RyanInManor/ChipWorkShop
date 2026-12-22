/**
 * Q44：红外遥控解码例程（appBoard 例程）。
 * 真用 SDCC 编译（和界面同一份编译管线），再在仿真里跑：
 * 仿真里直接调遥控器元件的 control()（不走界面），等几帧后 LCD1602 上
 * 应该出现课件演示帧同款的两行：Address:00 / Command:45（键值是课件帧 k131/k132
 * 核过的那套 NEC 遥控器表）。期望值写死，不现算。
 */
import { describe, expect, it } from 'vitest';
import { hasSdcc, runExample } from './harness';
import { EXAMPLES } from '../src/examples';
import type { Example } from '../src/examples';

const EX = EXAMPLES.find((e) => e.id === 'ir-decode');

interface LcdView {
  lines: string[];
}

function lcdLines(run: Awaited<ReturnType<typeof runExample>>, ms?: number): LcdView['lines'] {
  const id = run.partsByLabel.LCD1;
  expect(id, '电路里要有 LCD1').toBeTruthy();
  const frames = run.frames;
  const f = ms ? frames.find((x) => x.parts[id]) : frames[frames.length - 1];
  const view = (f ?? frames[frames.length - 1]).parts[id]?.view as LcdView | null;
  expect(view, 'LCD 没有运行态（例程没跑起来？）').toBeTruthy();
  return view!.lines;
}

describe('红外遥控解码例程：标注和电路（Q44）', () => {
  it('例程在清单里：appBoard=true、写了 boardPrep、不标 offboard（主会话定的口径）', () => {
    expect(EX, '找不到 ir-decode 例程').toBeTruthy();
    expect(EX!.appBoard).toBe(true);
    expect(EX!.offboard).toBeUndefined();
    expect(EX!.boardPrep).toBe('要用应用板，叠在基础板上。接收头是应用板上现成的。用遥控器对着板上接收头按。');
  });

  it('电路：HS0038 的 OUT 接 P3.2、R701 10kΩ 上拉、遥控器和 LCD1602 都在场', () => {
    const doc = EX!.project.circuit;
    const types = doc.parts.map((p) => p.type);
    expect(types).toContain('hs0038');
    expect(types).toContain('ir_remote');
    expect(types).toContain('lcd1602');
    const hs = doc.parts.find((p) => p.label === 'HS1');
    const r701 = doc.parts.find((p) => p.label === 'R701');
    const mcu = doc.parts.find((p) => p.type === 'stc89c52rc');
    expect(hs, '接收头 HS1 不在').toBeTruthy();
    expect(r701, '上拉电阻 R701 不在').toBeTruthy();
    expect(r701!.props?.resistance).toBe(10000);
    const ends = doc.wires.map((w) => [`${w.a.part}.${w.a.pin}`, `${w.b.part}.${w.b.pin}`].sort().join('|'));
    expect(ends.filter((e) => e.includes(`${r701!.id}.a`)).some((e) => e.includes(`${hs!.id}.out`)), 'R701.a 要搭在 OUT 上').toBe(true);
    expect(ends.filter((e) => e.includes(`${mcu!.id}.P32`)).some((e) => e.includes(`${hs!.id}.out`)), 'P3.2 要接到 OUT 上').toBe(true);
    // 遥控器不接任何导线
    const rc = doc.parts.find((p) => p.label === 'RC1')!;
    expect(ends.every((e) => !e.includes(`${rc.id}.`)), '遥控器不该有接线').toBe(true);
  });
});

describe.skipIf(!hasSdcc())('红外遥控解码例程：真编译 + 真仿真（Q44）', () => {
  it('SDCC 编译通过', async () => {
    const r = await runExample(EX!.project, { ms: 1 });
    expect(r.compile.ok, `编译失败：${r.compile.log ?? ''}`).toBe(true);
    expect(r.compile.hex).toBeTruthy();
  });

  it('不按键：LCD 停在 Address:00 / Command:00', async () => {
    const r = await runExample(EX!.project, { ms: 260, sampleMs: 40 });
    expect(r.compile.ok).toBe(true);
    const lines = lcdLines(r);
    expect(lines[0].startsWith('Address:00'), `第一行是「${lines[0]}」`).toBe(true);
    expect(lines[1].startsWith('Command:00'), `第二行是「${lines[1]}」`).toBe(true);
  });

  it('按一下遥控器 CH−（键码 0x45）：LCD 出 Address:00 / Command:45（课件 k128/k131 同款）', async () => {
    const r = await runExample(EX!.project, {
      ms: 600,
      sampleMs: 50,
      steps: [
        { atMs: 200, partLabel: 'RC1', control: 'key:ch-down', value: true },
        { atMs: 290, partLabel: 'RC1', control: 'key:ch-down', value: false },
      ],
    });
    expect(r.compile.ok).toBe(true);
    const lines = lcdLines(r);
    expect(lines[0].startsWith('Address:00'), `第一行是「${lines[0]}」`).toBe(true);
    expect(lines[1].startsWith('Command:45'), `第二行是「${lines[1]}」，键码 0x45 没解出来`).toBe(true);
    // 诊断：帧发没发出去
    const lastF = r.frames[r.frames.length - 1];
    const rcV = lastF.parts[r.partsByLabel.RC1]?.view as { bytes?: number[]; lastKey?: string } | undefined;
    expect(rcV?.lastKey, '遥控器没收到按键').toBe('ch-down');
    expect(rcV?.bytes, '遥控器没发帧').toEqual([0, 255, 0x45, 0xba]);
  });

  it('按数字 5（键码 0x1C）：Command:1C —— 键值表换键也对', async () => {
    const r = await runExample(EX!.project, {
      ms: 600,
      steps: [
        { atMs: 200, partLabel: 'RC1', control: 'key:k5', value: true },
        { atMs: 290, partLabel: 'RC1', control: 'key:k5', value: false },
      ],
    });
    expect(r.compile.ok).toBe(true);
    const lines = lcdLines(r);
    expect(lines[1].startsWith('Command:1C'), `第二行是「${lines[1]}」`).toBe(true);
    expect(lines[0].startsWith('Address:00')).toBe(true);
  });

  it('遥控器地址码改成 0x5A：Address 显示 5A、Command 照常出 45（地址只是内容，不拦键码）', async () => {
    const ex: Example = EX!;
    const project = {
      ...ex.project,
      circuit: {
        ...ex.project.circuit,
        parts: ex.project.circuit.parts.map((p) =>
          p.label === 'RC1' ? { ...p, props: { ...(p.props ?? {}), address: 0x5a } } : p,
        ),
      },
    };
    const r = await runExample(project, {
      ms: 600,
      steps: [
        { atMs: 200, partLabel: 'RC1', control: 'key:ch-down', value: true },
        { atMs: 290, partLabel: 'RC1', control: 'key:ch-down', value: false },
      ],
    });
    expect(r.compile.ok).toBe(true);
    const lines = lcdLines(r);
    expect(lines[0].startsWith('Address:5A'), `第一行是「${lines[0]}」`).toBe(true);
    expect(lines[1].startsWith('Command:45'), `第二行是「${lines[1]}」`).toBe(true);
  });
});

describe.skipIf(!hasSdcc())('红外遥控解码例程：什么时候按都要解出来（Q44 续）', () => {
  it('16 个不同时刻按 CH−，每次都是 Command:45（读 T1 不许撞上低字节进位）', async () => {
    // 老写法边跑边读 T1：读完 TH1 隔 3 个机器周期再读 TL1，中间低字节正好进位就少 256，这一帧作废
    // （2026-12-19 实测：这 16 个时刻全没解出来）。现在读之前先停表。换 16 个时刻按、每个都要解出键码，
    // 是怕修法刚好蒙对了时间。
    const bad: string[] = [];
    for (let k = 0; k < 16; k++) {
      const at = 200 + k * 0.1;
      const r = await runExample(EX!.project, {
        ms: at + 130,
        steps: [
          { atMs: at, partLabel: 'RC1', control: 'key:ch-down', value: true },
          { atMs: at + 90, partLabel: 'RC1', control: 'key:ch-down', value: false },
        ],
      });
      expect(r.compile.ok, `编译失败：${r.compile.log ?? ''}`).toBe(true);
      const lines = lcdLines(r);
      if (!lines[1].startsWith('Command:45')) bad.push(`${at.toFixed(1)}ms 按下去显示「${lines[1]}」`);
    }
    expect(bad, `这些时刻按下去没解出键码：\n${bad.join('\n')}`).toEqual([]);
  }, 180000);
});
