/**
 * 2026-12-17 之前「流水灯」例程的电路：VCC → 电阻 → 灯 → P1，8 根线用 CircuitBuilder.fan 扇形走，都是手排拐点。
 * 例程本身已经改成照木西教材板接线（app/src/examples/muxi.ts，元件里还有接线点），
 * 但有几条回归测试当初是对着这张电路写的（circuit-edit 的「翻转元件时线怎么改」、circuit-history 的
 * 「已撤销怎么说」：p2 是竖着的灯、w5 / w6 / w42 是它旁边三根带拐点的线），把它留在这里当夹具。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { CircuitBuilder } from '../../src/examples/build';
import { mcu } from '../../src/examples/shared';

export function legacyFlowLedCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 100);
  const leds: PartInst[] = [];
  for (let i = 0; i < 8; i++) leds.push(b.ledToVcc(170, 160 + 84 * i, ['red', 'yellow', 'green', 'blue'][i % 4]));
  b.fan(
    leds.map((led) => ({ part: led, pin: 'k' })),
    leds.map((_, i) => ({ part: u, pin: `P1${i}` })),
    30,
  );
  return b.doc();
}
