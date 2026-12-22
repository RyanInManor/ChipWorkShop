/**
 * 例程：按键控制继电器（三极管驱动）。
 *
 * 电路是课本上的标准接法：P1.0 经 1kΩ 电阻接 NPN（Q1，β=200，S8050 一档）基极，继电器线圈
 * 接在电源和集电极之间，发射极接地；按键 KEY1 接 P3.2（另一头接地）。口线只出 0/1，让三极管
 * 当开关：给 1 线圈得电（约 4.7V，过吸合值 3.75V，约 10ms 后吸合），给 0 线圈断电（约 5ms 后释放）。
 * 继电器的转换触点同时接了两盏灯：COM 接 5V，常开 NO 经 470Ω 接 D1（吸合才亮），
 * 常闭 NC 经 470Ω 接 D2（松开时亮）——按下按键 D1 亮、D2 灭，松开反过来。
 *
 * 为什么必须加三极管：继电器线圈电流约 71mA，51 的口线锁存 1 只是 10kΩ 内部上拉，
 * 供不了这么大的电流（仿真实测：线圈直接接口线时，引脚电压塌到 0.03V、线圈只有 0.5mA，
 * 吸不动；三极管把口线的 0/1 放大成线圈的通/断）。基极电流约 0.39mA 是口线 10kΩ 上拉的极限，
 * β=100 时 β·ib≈39mA 撑不住 66mA，三极管停在放大区、线圈只有 2.7V——所以这里把三极管的
 * β 属性设成 200（S8050 的典型值），仿真和真板才都是「饱和导通、可靠吸合」。
 * 元件库没有单独的二极管元件，线圈两端的续流二极管省略了（引擎的线圈模型是纯电阻，不含电感，
 * 本就不需要；真板要并上 1N4007 保护三极管，见继电器帮助页）。
 */
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, P, mcu, withDelay } from '../shared';

export const RELAY_EXAMPLES: Example[] = [
  {
    id: 'relay-button',
    name: '按键控制继电器（三极管驱动）',
    offboard: true,
    desc: '按下按键，继电器吸合。常开那一路的灯亮，常闭那一路的灯灭。松开按键就弹回来。线圈由 P1.0 经 1kΩ 电阻和 NPN 三极管驱动。51 的引脚直接带不动 71mA 的线圈，要让三极管当开关。继电器和三极管不在教学板上，烧进真板要自己外接。',
    project: {
      name: '按键控制继电器',
      clockHz: CLOCK,
      model: 'small',
      circuit: (() => {
        const b = new CircuitBuilder();
        const u = mcu(b, 420, 140); // P1 在左上（P1.0 在 (420,160)），P3 在左下（P3.2 在 (420,360)）

        // 按键 KEY1 在左侧：3 脚对 P3.2，2 脚经地符号接地（按下读 0）
        const k = P(u, 3, 2);
        const btn = b.place('button', '3', k.x - 80, k.y, undefined, 'KEY1');
        b.wire(btn, '3', u, 'P32');
        const g1 = b.gndAt(k.x - 160, k.y + 50);
        b.wireVia(btn, '2', g1, 'gnd', [[b.pin(g1, 'gnd').x, b.pin(btn, '2').y]]);

        // 驱动级：P1.0 → 1kΩ(R1) → NPN(Q1) 基极；线圈接在 5V 和集电极之间；发射极接地
        const r1 = b.place('resistor', 'b', 660, 462, { resistance: 1000 }, 'R1'); // a(580,462) b(660,462)
        const q1 = b.place('npn', 'c', 760, 440, { beta: 200 }, 'Q1'); // c(760,440) b(710,462) e(760,484)
        b.wire(r1, 'b', q1, 'b');
        // P1.0 在芯片左上角：线贴着芯片上方（y=110）绕到右侧，570 的竖道落下来进电阻 a 端
        b.wireVia(u, 'P10', r1, 'a', [[400, 160], [400, 110], [570, 110], [570, 462]]);
        const vcc1 = b.vccAt(760, 232); // 5V 给线圈（继电器 A 脚在 (760,292)；摆高一点，这根线长一点才点得到）
        const rly = b.place('relay', 'b', 760, 380, undefined, 'RLY1'); // 原点 (730,292)：a(760,292) b(760,380) com(850,308) no(850,332) nc(850,356)
        b.wire(vcc1, 'vcc', rly, 'a');
        b.wire(rly, 'b', q1, 'c');
        const g2 = b.gndAt(760, 560);
        b.wire(q1, 'e', g2, 'gnd');

        // 触点侧：COM 接 5V；常开 NO → 470Ω(R2) → D1 → 地（吸合才亮）；
        // 常闭 NC → 470Ω(R3) → D2 → 地（松开就亮）。LED 从正极上方竖着进（照 ledToVcc 的走法）
        const vcc2 = b.vccAt(950, 200); // COM 的 5V（VCC 符号彼此相通，这颗摆在触点上方）
        b.wireVia(rly, 'com', vcc2, 'vcc', [[860, 308], [860, 200]]);
        const r2 = b.place('resistor', 'b', 970, 240, { resistance: 470 }, 'R2'); // a(890,240) b(970,240)
        const d1 = b.place('led', 'a', 1000, 250, undefined, 'D1'); // a(1000,250) k(1000,314)
        b.wireVia(r2, 'b', d1, 'a', [[1000, 240]]);
        b.wireVia(rly, 'no', r2, 'a', [[870, 332], [870, 240]]);
        const gnd1 = b.gndAt(1000, 350);
        b.wire(d1, 'k', gnd1, 'gnd');
        const r3 = b.place('resistor', 'b', 970, 440, { resistance: 470 }, 'R3'); // a(890,440) b(970,440)
        const d2 = b.place('led', 'a', 1000, 450, undefined, 'D2'); // a(1000,450) k(1000,514)
        b.wireVia(r3, 'b', d2, 'a', [[1000, 440]]);
        b.wireVia(rly, 'nc', r3, 'a', [[880, 356], [880, 440]]);
        const gnd2 = b.gndAt(1000, 550);
        b.wire(d2, 'k', gnd2, 'gnd');

        return b.doc();
      })(),
      source: withDelay(`#include <reg52.h>

${DELAY}
sbit KEY = P3^2;   // 按键 KEY1 接 P3.2，另一头接地：按下读 0，松开读 1
sbit RLY = P1^0;   // P1.0 经 1kΩ 电阻接 NPN 基极：给 1 线圈得电，给 0 断电

/* ── 为什么中间要隔一个三极管？────────────────────
   继电器线圈要 71mA 才吸得动，51 的口线锁存 1 时
   内部只有一个约 10kΩ 的上拉电阻，供不出这么大的
   电流（直接接，引脚电压会塌到 0.03V，线圈只有
   0.5mA，继电器纹丝不动）。
   三极管在这里当开关：口线给 1，基极有零点几 mA，
   集电极—发射极就通，线圈经它接到地，得电吸合；
   口线给 0，三极管截止，线圈断电，触点弹回。
   真板还要在线圈两端并一个续流二极管（如 1N4007），
   断电瞬间给线圈里的储能一条泄放的路，保护三极管。 ──*/

void main(void)
{
    while (1)
    {
        if (KEY == 0)
            RLY = 1;        // 按下：三极管导通，线圈得电，约 10ms 后吸合（NO 灯亮、NC 灯灭）
        else
            RLY = 0;        // 松开：线圈断电，约 5ms 后触点弹回（NC 灯亮、NO 灯灭）
        delay_ms(2);        // 查一轮歇 2ms
    }
}
`),
    },
  },
];
