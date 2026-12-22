/**
 * 运行态保住（主会话，2026-12-19）：电路只是挪了位置 / 转了向 / 翻了面（元件、属性、接线都没变）时，
 * 仿真里的外围元件不许从头来：液晶上写好的字还在、电位器的位置还在、仿真时间接着走。
 *
 * 背景：CircuitSim.load 会把元件整个重建一遍。Q49 做了「运行态能拖能转能翻」以后，运行时挪一下任何元件，
 * 液晶就清空、电位器就回默认值（Q51 收尾时报的）。以前 setCircuit 一律重建，碰得少没人注意。
 * 真板子上挪一下元件不会把液晶上的字擦掉，所以这里要求保住。
 */
import { describe, expect, it } from 'vitest';
import { hasSdcc } from './harness';
import { SimEngine } from '../src/sim/engine';
import { compile } from '../../service/src/compile';
import { EXAMPLES } from '../src/examples';
import type { CircuitDoc, PartInst } from '@sncc/circuit';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const POT_ID = 'pPotKeep';

/** 液晶例程的电路，外加一只不接线的电位器（从 AD 例程里拿，换个独有编号），用来验「位置保住」 */
function buildProject(): { project: ReturnType<typeof makeProject>; lcdId: string } {
  const lcdEx = EXAMPLES.find((e) => e.id === 'lcd1602');
  const potSrc = EXAMPLES.find((e) => e.id === 'pcf8591-ad')!.project.circuit.parts.find((p) => p.type === 'pot');
  if (!lcdEx || !potSrc) throw new Error('找不到 lcd1602 例程或 pcf8591-ad 里的电位器');
  const circuit: CircuitDoc = clone(lcdEx.project.circuit);
  if (circuit.parts.some((p) => p.id === POT_ID)) throw new Error(`编号 ${POT_ID} 被占了`);
  const pot: PartInst = { ...clone(potSrc), id: POT_ID, x: 1100, y: 200, label: 'RP9' };
  circuit.parts.push(pot);
  return { project: makeProject(lcdEx.project, circuit), lcdId: circuit.parts.find((p) => p.type === 'lcd1602')!.id };
}
function makeProject(base: (typeof EXAMPLES)[number]['project'], circuit: CircuitDoc) {
  return { ...base, circuit };
}

describe.skipIf(!hasSdcc())('运行的时候挪元件：外围元件的运行态保住', () => {
  it('只挪位置 / 转向：液晶上的字、电位器的位置、仿真时间都保住', async () => {
    const { project, lcdId } = buildProject();
    const c = await compile({ source: project.source, clockHz: project.clockHz, model: project.model, name: 'keep' } as never);
    expect(c.ok, `编译失败：${c.log ?? ''}`).toBe(true);
    const engine = new SimEngine({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyEng = engine as any;
    anyEng.load({ hex: c.hex, circuit: project.circuit, clockHz: project.clockHz, xramSize: 0, addrLines: c.addrLines ?? [] });
    engine.run();
    const cpMs = project.clockHz / 12 / 1000;
    const lcdLines = (): string[] =>
      (engine.frame().parts[lcdId]?.view as { lines?: string[] } | undefined)?.lines ?? [];
    const potRatio = (): number | undefined =>
      (engine.frame().parts[POT_ID]?.view as { ratio?: number } | undefined)?.ratio;

    engine.runToCycle(Math.round(1500 * cpMs));
    expect(lcdLines()[0]?.startsWith('Hello SNCC!'), `液晶第一行是「${lcdLines()[0]}」`).toBe(true);
    engine.setControl(POT_ID, 'drag', 0.9);
    engine.runToCycle(Math.round(1560 * cpMs));
    expect(potRatio()).toBeCloseTo(0.9, 2);

    const cyclesBefore = engine.frame().snapshot?.cycles ?? 0;
    expect(cyclesBefore).toBeGreaterThan(0);

    // 只挪位置、只转向：元件、属性、接线一个没动
    const moved = clone(project.circuit);
    const lcd = moved.parts.find((p) => p.id === lcdId)!;
    lcd.x += 30;
    const aResistor = moved.parts.find((p) => p.type === 'resistor');
    if (aResistor) aResistor.rot = ((aResistor.rot ?? 0) + 1) as 0 | 1 | 2 | 3;
    engine.setCircuit(moved, project.clockHz);
    engine.runToCycle(Math.round(1700 * cpMs));

    expect(lcdLines()[0]?.startsWith('Hello SNCC!'), `挪完液晶第一行成了「${lcdLines()[0]}」`).toBe(true);
    expect(potRatio(), '挪完电位器回了默认值').toBeCloseTo(0.9, 2);
    const cyclesAfter = engine.frame().snapshot?.cycles ?? 0;
    // 仿真时间接着走：1700ms 处的周期数要大于挪之前（1560ms 处）的，没有归零重来
    expect(cyclesAfter, `周期数从 ${cyclesBefore} 变成了 ${cyclesAfter}`).toBeGreaterThan(cyclesBefore);
  }, 60000);

  it('真改了接线（拔掉一根线）：照旧从头来，不能把旧运行态硬留在新电路上', async () => {
    const { project, lcdId } = buildProject();
    const c = await compile({ source: project.source, clockHz: project.clockHz, model: project.model, name: 'keep2' } as never);
    const engine = new SimEngine({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyEng = engine as any;
    anyEng.load({ hex: c.hex, circuit: project.circuit, clockHz: project.clockHz, xramSize: 0, addrLines: c.addrLines ?? [] });
    engine.run();
    const cpMs = project.clockHz / 12 / 1000;
    engine.runToCycle(Math.round(1500 * cpMs));
    const first = (): string =>
      ((engine.frame().parts[lcdId]?.view as { lines?: string[] } | undefined)?.lines ?? [])[0] ?? '';
    expect(first().startsWith('Hello SNCC!')).toBe(true);

    const rewired = clone(project.circuit);
    const lcdWire = rewired.wires[0];
    expect(lcdWire, '液晶例程里要有导线').toBeTruthy();
    rewired.wires = rewired.wires.filter((w) => w.id !== lcdWire!.id);
    engine.setCircuit(rewired, project.clockHz);
    engine.runToCycle(Math.round(1700 * cpMs));
    // 拔了一根线：整份电路重建，元件从头来。程序只在开机写一次第一行，所以这一行空了。
    // 这里钉的是「换了电路就要重建、不许把旧运行态硬留下」；以后要是做成只重建接线变了的元件，这条跟着改。
    expect(first().startsWith('Hello SNCC!'), `拔了线液晶第一行还是「${first()}」`).toBe(false);
  }, 60000);

  it('全部内置例程：只挪位置 / 转向 / 翻面，仿真里的电路不重建（外围运行态保住）；拔一根线才重建', () => {
    // 一条只含 1 个字节 00（NOP）的 HEX：不用编译，CPU 空转就行——这里只看「电路有没有被重建」，不看程序跑成什么
    const NOP_HEX = ':0100000000FF\n:00000001FF';
    const engine = new SimEngine({});
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const anyEng = engine as any;
    expect(EXAMPLES.length).toBeGreaterThan(30);
    for (const ex of EXAMPLES) {
      const doc = clone(ex.project.circuit);
      anyEng.load({ hex: NOP_HEX, circuit: doc, clockHz: ex.project.clockHz, xramSize: 0, addrLines: [] });
      // 判「重建没重建」看设备表：load() 会把它换成新数组，retarget() 原样保留（CircuitSim 对象本身前后是同一个，比它没用）
      const devicesBefore = anyEng.circuit.devices;
      const moved = clone(doc);
      for (const p of moved.parts) {
        p.x += 17;
        p.y += 23;
        p.rot = (((p.rot ?? 0) + 1) % 4) as 0 | 1 | 2 | 3;
        p.flip = { h: !(p.flip?.h ?? false), v: false };
      }
      engine.setCircuit(moved, ex.project.clockHz);
      expect(anyEng.circuit.devices, `${ex.name}：只挪了位置 / 转向 / 翻面，电路却被重建了`).toBe(devicesBefore);
      const cut = clone(moved);
      expect(cut.wires.length, `${ex.name}：例程里要有导线`).toBeGreaterThan(0);
      cut.wires = cut.wires.slice(1);
      engine.setCircuit(cut, ex.project.clockHz);
      expect(anyEng.circuit.devices, `${ex.name}：拔了一根线，电路却没重建`).not.toBe(devicesBefore);
    }
  }, 30000);
});
