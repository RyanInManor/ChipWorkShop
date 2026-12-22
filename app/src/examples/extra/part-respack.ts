/**
 * 例程：排阻上拉点灯（P0 口为什么要接排阻）。
 * P0 是开漏的：写 1 时口线悬着，自己拉不出高电平。排阻（10kΩ）把 8 根口线拉到 5V，
 * 写 1 灯才亮。灯的电流走排阻，只有 0.3mA，是暗的——真电路也这样，课本里 P0 都这么接。
 * 程序用课本写法：P0 全写 1 亮半秒、全写 0 灭半秒。
 *
 * 元件（排阻）不在木西教学板上，标 offboard：烧进真板要自己接排阻和灯。
 * 摆线规矩（照 wire-health 的算法留的间距）：排阻在单片机右上，8 路各自一条竖线（x=700+18i）
 * 下到 P0；灯在右边一列（x=1100，阳极朝上），每盏从排阻同一路（x=844+18i）绕过去，
 * 横线走在自己那盏灯的高度上（y=阳极高度，8 条各占一行）从左边进阳极；
 * 阴极从灯底下 6px 的空档（下一盏外框上沿还有 6px）绕到左边的地符号。
 * 两组竖线相距 144px，跟别的线都不沾；走线次序从第 8 路往第 1 路建，先接 P0、再接灯
 * （wire-health 只算「排在后面的线挡不挡」，这个次序下后建的线的横竖线都不会扫到先建的线）。
 */
import type { Example } from '../types';
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, N, mcu, withDelay } from '../shared';

/** 搭电路：单片机居中，排阻在右上（公共端朝 5V），8 盏灯在右边一列（阳极接 P0 的网，阴极接地） */
function buildCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 340, 260); // P0 在右：N(u,0,i) = (480, 280+20i)

  const rn = b.place('respack', 'com', 560, 110, undefined, 'RN1'); // com(560,110)，1~8 脚在 (660, 40~180)

  // 公共端接 5V：vcc 符号在排阻左上角，线横着出来、竖着从符号下面进脚（不贴外框）
  const v = b.vccAt(520, 70);
  b.wireVia(v, 'vcc', rn, 'com', [[520, 110]]);

  // 8 盏灯（阳极朝上）一列，行距 76（灯 64 + 空隙 12，照 dipflow 的行距）
  const leds: PartInst[] = [];
  const gnds: PartInst[] = [];
  for (let i = 0; i < 8; i++) {
    const ky = 320 + 76 * i;
    const led = b.place('led', 'a', 1100, ky - 64, { color: ['red', 'yellow', 'green', 'blue'][i % 4] }, `D${i + 1}`);
    const g = b.gndAt(1040, ky + 20);
    leds.push(led);
    gnds.push(g);
  }

  // 走线：从第 8 路往第 1 路建，先接灯、再接 P0（wire-health 只算排在后面的线挡前面的线，
  // 这个次序下后建的线的竖线都在左边、横线都在更低的行，不会挡先建的线）
  for (let i = 7; i >= 0; i--) {
    const ch = String(i + 1);
    const chY = b.pin(rn, ch).y;
    const ky = 320 + 76 * i;
    // 上拉：沿 x=700+18i 的竖线下去，横着进 P0.i（先建，让后建的灯线来挡它这一段公用出口）
    b.wireVia(rn, ch, u, `P0${i}`, [
      [700 + 18 * i, chY],
      [700 + 18 * i, N(u, 0, i).y],
    ]);
    // 灯：从通道横着出来，沿 x=844+18i 的竖线下去，横线走在自己那盏灯的高度上，从左边进阳极
    b.wireVia(rn, ch, leds[i], 'a', [
      [844 + 18 * i, chY],
      [844 + 18 * i, ky - 64],
      [1100, ky - 64],
    ]);
  }
  // 阴极接地：地符号挂在灯左侧，线从灯底下 6px 的空档绕过去再落进地脚
  for (let i = 7; i >= 0; i--) {
    const ky = 320 + 76 * i;
    b.wireVia(leds[i], 'k', gnds[i], 'gnd', [
      [1100, ky + 6],
      [1040, ky + 6],
    ]);
  }

  return b.doc();
}

export const RESPACK_EXAMPLES: Example[] = [
  {
    id: 'p0-respack-led',
    name: '排阻上拉点灯',
    offboard: true,
    desc: 'P0 写 1 灯才亮。P0 是开漏的，自己拉不出高电平，靠排阻把 8 根口线拉到 5V。8 个灯一起亮半秒、灭半秒。电流只有 0.3mA，灯是暗的，真电路也这样。把排阻删掉再跑，灯就不亮了。',
    project: {
      name: '排阻上拉点灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: buildCircuit(),
      source: withDelay(`#include <reg52.h>

/* P0 和别的口不一样：它是开漏的。
   写 1 = 这根口线悬空（里面没有上拉），写 0 = 管子导通拉到地。
   所以 P0 要接排阻做上拉：写 1 时排阻把口线拉到 5V，灯才亮。
   灯的电流从 5V 走排阻（10k）进来，只有 0.3mA，比 P1 直接驱动的暗，
   这是真电路的样子，不是仿真画错了。 */

${DELAY}

void main(void)
{
    while (1)
    {
        P0 = 0xFF;   // 全写 1：排阻把 8 根口线拉到 5V，8 个灯一起亮（偏暗）
        delay_ms(500);
        P0 = 0x00;   // 全写 0：口线拉到地，灯灭
        delay_ms(500);
    }
}
`),
    },
  },
];
