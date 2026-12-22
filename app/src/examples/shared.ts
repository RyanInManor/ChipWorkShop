/**
 * 例程公用的小工具：晶振频率、摆单片机、算口线位置、延时函数、几张常用的小电路。
 * 电路用 CircuitBuilder 按元件库里引脚的实际坐标摆，元件外观微调也不会错位。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { CircuitBuilder } from './build';

export const CLOCK = 11059200;

export function mcu(b: CircuitBuilder, x: number, y: number): PartInst {
  return b.add('stc89c52rc', x, y, { clockHz: CLOCK }, 'U1');
}

// STC89C52RC 的引脚位置（来自元件库）：左侧 P1、P3，右侧 P0、P2，每个口 8 个脚，间距 20
export const P = (u: PartInst, port: 1 | 3, bit: number) => ({ x: u.x, y: u.y + 20 + 20 * bit + (port === 3 ? 160 : 0) });
export const N = (u: PartInst, port: 0 | 2, bit: number) => ({ x: u.x + 140, y: u.y + 20 + 20 * bit + (port === 2 ? 160 : 0) });

/** 一盏灯 + 一个按键的电路：灯在 P1.0（低电平点亮），按键在 P3.2（另一头接地） */
export function ledButtonCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 140);
  const led = b.ledToVcc(170, 200);
  b.wire(led, 'k', u, 'P10');
  const k = P(u, 3, 2);
  // 轻触按键：1、2 脚内部相通，3、4 脚内部相通。一边接 P3.2，另一边接地
  const btn = b.place('button', '3', k.x - 80, k.y, undefined, 'KEY1');
  b.wire(btn, '3', u, 'P32');
  // 地符号放在按键 2 脚（左下）的正下方，线从 2 脚向左引出再下去（自动走线会向右
  // 穿过按键自己的外框，点不到）
  const g = b.gndAt(k.x - 160, k.y + 50);
  b.wireVia(btn, '2', g, 'gnd', [[g.x, b.pin(btn, '2').y]]);
  return b.doc();
}

export function onlyLedCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 140);
  const led = b.ledToVcc(170, 200);
  b.wire(led, 'k', u, 'P10');
  return b.doc();
}

export const DELAY = `// 延时大约 t 毫秒（晶振 11.0592MHz；里面的数字是按仿真器实测校准的）
void delay_ms(unsigned int t)
{
    unsigned int i, j;
    for (i = 0; i < t; i++)
        for (j = 0; j < DELAY_K; j++);
}
`;

/**
 * 延时函数里内层循环的次数。实测依据：SDCC 4.4.0 把这个函数编成
 * “外圈 13 个机器周期 + 内圈每圈 7 个”，1 毫秒 = 11059200 ÷ 12 ÷ 1000 = 921.6 个机器周期，
 * 所以 (921.6 − 13) ÷ 7 ≈ 130。实测 K=112 时 delay_ms(500) 是 431.8ms（内核周期数与 ucsim 逐拍一致），
 * K=130 时是 500.8ms。改动这个函数的写法（比如把 j 换成 unsigned char）周期数就变了，要重新量。
 */
export const DELAY_K = 130;

export const withDelay = (body: string): string => body.replace('DELAY_K', String(DELAY_K));
