/**
 * 看门狗的引擎层测试（Q23）：内核会做看门狗复位，引擎要能说出「这次是看门狗咬的」，
 * 并且在复位发生时给一条人话提示。复位键（manual）关不掉看门狗、换程序（power）关得掉。
 *  - 前两个用例：手写机器码（开狗 + 不喂），不依赖 SDCC，任何环境都能跑；
 *  - 最后一组：真编译看门狗例程（examples/extra/wdt.ts），按键切换喂 / 不喂的对照。
 * 手册依据与内核层测试见 packages/mcs51/tests/q23-wdt.test.ts。
 */
import { describe, expect, test } from 'vitest';
import { SimEngine } from '../src/sim/engine';
import { WDT_EXAMPLES } from '../src/examples/extra/wdt';
import { compile } from '../../service/src/compile';
import { findSdcc } from '../../service/src/toolchain';

const CLOCK = 11059200;
/** 毫秒 → 机器周期（1 机器周期 = 12 个时钟） */
const ms = (n: number): number => Math.round((n * CLOCK) / 12000);

/** 最小的 Intel HEX 编码（从 0000H 开始一段机器码） */
function makeHex(bytes: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const addr = i;
    const rec = [chunk.length, (addr >> 8) & 0xff, addr & 0xff, 0x00, ...chunk];
    const sum = rec.reduce((a, b) => a + b, 0) & 0xff;
    out.push(':' + rec.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('') + ((0x100 - sum) & 0xff).toString(16).padStart(2, '0').toUpperCase());
  }
  out.push(':00000001FF');
  return out.join('\r\n') + '\r\n';
}

/** 手写的「开狗然后不喂」程序：LJMP 0040h → 0040h: MOV WDT_CONTR,#0x20（开狗，PS=0）→ SJMP 自旋 */
const HAND_HEX = makeHex([0x02, 0x00, 0x40, ...Array(0x40 - 3).fill(0), 0x75, 0xe1, 0x20, 0x80, 0xfe]);

const example = WDT_EXAMPLES[0];

function makeEngine(notices: string[]): SimEngine {
  return new SimEngine({
    onNotice: (t) => notices.push(t),
    onFrame: () => {},
    onWarning: () => {},
    onStopped: () => {},
  });
}

describe('看门狗复位原因（引擎层，不依赖 SDCC）', () => {
  test('不喂狗：到点自己复位并弹提示；复位键=manual 关不掉；换程序才归零', () => {
    const notices: string[] = [];
    const engine = makeEngine(notices);
    engine.load({ hex: HAND_HEX, circuit: example.project.circuit, clockHz: CLOCK, xramSize: 0, addrLines: [] });
    expect(engine.resetCause).toBe('power');
    expect(engine.wdtResets).toBe(0);
    engine.run();
    // 500ms ≈ 46 万拍 ≫ 65536 拍（PS=0 的溢出时间）：这个程序咬完又自己开狗，500ms 里会咬约 7 次。
    // 提示按「刀」弹（一刀里咬了几次都只算新咬了一轮）：至少弹过一次，每次都是同一句话
    expect(engine.runToCycle(ms(500))).toBe(true);
    expect(engine.resetCause).toBe('wdt');
    expect(engine.wdtResets, '被咬了不止一次（每次咬完程序又把狗打开）').toBeGreaterThanOrEqual(2);
    expect(notices.length, '咬了就弹提示').toBeGreaterThanOrEqual(1);
    expect(notices.length, '喂上狗之前每一刀都有提示（连续咬的时候提示一直在）').toBeGreaterThan(0);
    expect(notices[notices.length - 1]).toContain('看门狗');

    // 复位键 = 外部复位：看门狗关不掉，程序从头跑，过一会儿接着咬
    const beforeReset = engine.wdtResets;
    const noticesAfterReset = notices.length;
    engine.reset();
    expect(engine.resetCause).toBe('manual');
    expect(engine.runToCycle(ms(500))).toBe(true);
    expect(engine.wdtResets).toBeGreaterThan(beforeReset);
    expect(notices.length).toBeGreaterThan(noticesAfterReset);

    // 重新装载（冷启动）：看门狗复位次数归零
    engine.load({ hex: HAND_HEX, circuit: example.project.circuit, clockHz: CLOCK, xramSize: 0, addrLines: [] });
    expect(engine.resetCause).toBe('power');
    expect(engine.wdtResets).toBe(0);
    expect(notices.length).toBe(2); // 装载不弹提示
  });
});

const skipNoSdcc = !findSdcc().status.found;

describe.skipIf(skipNoSdcc)('看门狗例程：按键切换喂 / 不喂（对照）', () => {
  test('开机不喂被咬 → 按一下 S17 喂上就不咬 → 再按一下又被咬', () => {
    const notices: string[] = [];
    const engine = makeEngine(notices);
    const res = compile({ source: example.project.source, model: example.project.model });
    expect(res.ok, JSON.stringify(res.diagnostics ?? [])).toBe(true);
    engine.load({ hex: res.hex ?? '', circuit: example.project.circuit, clockHz: CLOCK, xramSize: 0, addrLines: res.addrLines ?? [] });
    const s17 = example.project.circuit.parts.find((p) => p.label === 'S17')?.id;
    expect(s17, '例程电路里有按键 S17').toBeTruthy();

    engine.run();
    // 3 秒：开机默认不喂，2.3 秒时被咬一次（咬完重启还是不喂，4.55 秒才咬第二次）
    engine.runToCycle(ms(3000));
    const firstBites = engine.wdtResets;
    expect(firstBites, '3 秒里应该被看门狗咬过（开机默认不喂）').toBeGreaterThanOrEqual(1);
    expect(notices.length).toBe(firstBites); // 每次咬都弹了提示

    // 按一下 S17（按住 100 毫秒再松开）：切到自动喂狗 → 接下来 3 秒不再被咬
    engine.setControl(s17!, 'press', true);
    engine.runToCycle(ms(3100));
    engine.setControl(s17!, 'press', false);
    engine.runToCycle(ms(6000));
    expect(engine.wdtResets).toBe(firstBites);

    // 再按一下：关掉喂狗 → 2.3 秒内又被咬
    engine.setControl(s17!, 'press', true);
    engine.runToCycle(ms(6100));
    engine.setControl(s17!, 'press', false);
    engine.runToCycle(ms(9000));
    expect(engine.wdtResets).toBeGreaterThan(firstBites);
  }, 120000);
});
