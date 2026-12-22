/**
 * 例程：4 位拨码开关选花样 + 按键暂停。
 * 拨码开关的每一位把 P3.0~P3.3 里的一个脚拉到低电平（合上 = 0），程序读进来
 * 用 15 一减得到花样号，从 9 种灯光花样里选一种；KEY 接 P3.4，在主循环里
 * 用查询方式看着，按一下就暂停 / 继续流水。
 */
import { CircuitBuilder } from './build';
import type { PartInst } from '@sncc/circuit';
import type { Example } from './types';
import { CLOCK, DELAY, P, mcu, withDelay } from './shared';

/** 一盏"低电平点亮"的灯：VCC → 470Ω → LED → (kx, ky)。
 * 电阻放在比 ledToVcc 更靠左的位置（kx-50，而不是 kx-30）：
 * 电阻 → 灯的连线有 50px 的实线，逐点都能点到（kx-30 时只有 40px，
 * 两头的引脚圆点一挡就掉到 50% 以下）。其余摆法和 ledToVcc 相同。 */
function ledRow(b: CircuitBuilder, kx: number, ky: number, color: string): PartInst {
  const led = b.place('led', 'k', kx, ky, { color });
  const a = b.pin(led, 'a');
  const r = b.place('resistor', 'b', kx - 50, a.y - 10, { resistance: 470 });
  const ra = b.pin(r, 'a');
  b.wireVia(b.vccAt(ra.x - 30, ra.y - 30), 'vcc', r, 'a', [[ra.x - 30, ra.y]]);
  b.wireVia(r, 'b', led, 'a', [[kx, a.y - 10]]);
  return led;
}

export const DIPFLOW_EXAMPLE: Example = {
  id: 'dip-flow',
  name: '拨码开关选花样（按键暂停）',
  offboard: true,
  desc: '拨 4 位拨码换花样，共 9 种。全拨 OFF 是单灯流水。拨到 ON 的那位算 1，全拨 ON 是「间隔亮」。按一下 KEY，暂停或继续。这个电路的灯 0 = 亮。教学板的灯给 1 亮，烧进真板亮灭反过来。板上的拨码开关没接单片机。例程的 4 位拨码要自己另接到 P3.0~P3.3。',
  project: {
    name: '拨码选花样',
    clockHz: CLOCK,
    model: 'small',
    circuit: (() => {
      const b = new CircuitBuilder();
      const u = mcu(b, 420, 120);

      // 左侧：8 个 LED 竖排（VCC → 470Ω → LED → 口线，低电平点亮）
      for (let i = 0; i < 8; i++) {
        const led = ledRow(b, 240, 180 + 76 * i, ['red', 'yellow', 'green', 'blue'][i % 4]);
        led.label = `D${i + 1}`;
        const k = b.pin(led, 'k');
        const p = P(u, 1, i);
        // 走线：横着出来 → 竖着对齐口线（越靠下的灯走越靠右的竖线：300+8i，
        // 互相不交叉）→ 横着进单片机
        b.wireVia(led, 'k', u, `P1${i}`, [[300 + 8 * i, k.y], [300 + 8 * i, p.y]]);
      }

      // 右上：4 位拨码开关 SW1。左列脚 1~4 接 P3.0~P3.3，右列脚 5~8 一起接地；
      // 第 i 位开关合上 = 脚 i+1 和脚 i+5 接通 = P3.i 被拉到低电平（合上读 0）。
      // 脚在拨码外框的左边缘，而目标 P3.0~P3.3 在单片机的左边缘——从脚上出来向左
      // 一段、沿单片机底下（y 560~596 的四根总线）走到左边 362~380、再上去进脚。
      // （原来的拐点坐标是按别的引脚位置写的，首尾都是斜线，还整段穿过单片机。）
      const sw = b.add('dip4', 700, 240, undefined, 'SW1');
      for (let i = 0; i < 4; i++) {
        const fp = b.pin(sw, String(i + 1));
        const p = P(u, 3, i);
        b.wireVia(sw, String(i + 1), u, `P3${i}`, [
          [570 + 7 * i, fp.y],
          [570 + 7 * i, 560 + 12 * i],
          [362 + 7 * i, 560 + 12 * i],
          [362 + 7 * i, p.y],
        ]);
      }
      // 右列脚 5~8 一起接地：地符号挂在正下方，脚 8 直落进地，5~7 依次向右
      // 绕一个小圈接到下一根（一根根短跳会整段被引脚圆点挡住）。
      const g1 = b.gndAt(830, 325);
      b.wireVia(sw, '8', g1, 'gnd', [[880, b.pin(sw, '8').y], [880, 325], [830, 325]]);
      b.wireVia(sw, '7', sw, '8', [
        [880, b.pin(sw, '7').y],
        [880, 288],
        [784, 288],
        [784, b.pin(sw, '8').y],
      ]);
      b.wireVia(sw, '6', sw, '7', [
        [880, b.pin(sw, '6').y],
        [880, 273],
        [777, 273],
        [777, b.pin(sw, '7').y],
      ]);
      b.wireVia(sw, '5', sw, '6', [
        [880, b.pin(sw, '5').y],
        [880, 258],
        [770, 258],
        [770, b.pin(sw, '6').y],
      ]);

      // 右下：轻触按键 KEY 接 P3.4。按键 1、2 脚内部相通，3、4 脚内部相通，
      // 所以必须一边（3 脚）接口线、另一边（2 脚）接地——同一边的两脚是不能
      // 一个接口线一个接地的（那样没按也等于一直按住）
      const btn = b.place('button', '3', 820, 400, undefined, 'KEY');
      // 走线：3 脚向右引出、沿最下面一根（y=608，在拨码总线 560~596 之下）走到
      // 左边 410、再上去进 P3.4
      b.wireVia(btn, '3', u, 'P34', [
        [860, b.pin(btn, '3').y],
        [860, 608],
        [410, 608],
        [410, P(u, 3, 4).y],
      ]);
      const g2 = b.gndAt(740, 450);
      // 拐点对齐地符号的引脚（外框左上角右边 20px）：写 g2.x（外框角）尾段就是斜的
      b.wireVia(btn, '2', g2, 'gnd', [[b.pin(g2, 'gnd').x, b.pin(btn, '2').y]]);

      return b.doc();
    })(),
    source: withDelay(`#include <reg52.h>

sbit KEY = P3^4;     // 暂停/继续键，接 P3.4，另一头接地：按下是 0，松开是 1
                     // 说明：INT0（P3.2）、INT1（P3.3）都被拨码开关占了，P3.4 又
                     // 不是外部中断脚，所以这里用查询方式——主循环里时不时看一眼

// 几种花样用的灯位表（0 = 亮，1 = 灭）
unsigned char code INOUT[8] = {0x7E, 0xBD, 0xDB, 0xE7, 0xE7, 0xDB, 0xBD, 0x7E};       // 两边向中间再张开
unsigned char code FILLUP[9] = {0xFF, 0xFE, 0xFC, 0xF8, 0xF0, 0xE0, 0xC0, 0x80, 0x00}; // 从全灭逐个点亮
unsigned char code FILLDN[9] = {0x00, 0x01, 0x03, 0x07, 0x0F, 0x1F, 0x3F, 0x7F, 0xFF}; // 从全亮逐个熄灭

${DELAY}
// 按花样号 m 算第 s 步该送什么给 P1（值为 0 的位 = 灯亮）
unsigned char led_pattern(unsigned char m, unsigned char s)
{
    unsigned char k;
    switch (m)
    {
        case 0:  return ~(0x01 << (s % 8));      // 单灯 D1 -> D8（从左到右流水）：上电什么都不拨（全 OFF）一运行就能看到
        case 1:  return 0xFF;                    // 全灭（只合上接 P3.0 的那一位）
        case 2:  return ~(0x80 >> (s % 8));      // 单灯 D8 -> D1（从右到左流水）
        case 3:  return INOUT[s % 8];            // 两边向中间，再向两边张开
        case 4:  return (s % 2) ? 0xFF : 0x00;   // 8 个灯一起闪
        case 5:  return (s % 2) ? 0xAA : 0x55;   // 隔一个亮，两组轮流闪
        case 6:  k = s % 9;  return FILLUP[k];   // 从 D1 开始逐个点亮，全亮后重来
        case 7:  k = s % 9;  return FILLDN[k];   // 从 D1 开始逐个熄灭，全灭后重来
        case 8:                                  // 单灯来回跑：去 8 步、回 6 步，到头折返
            k = s % 14;
            return (k < 8) ? ~(0x01 << k) : ~(0x80 >> (k - 7));
        default: return 0xAA;                    // 花样号 9~15：用固定的间隔亮当默认花样
    }
}

void main(void)
{
    unsigned char mode = 0;      // 花样号 0~15
    unsigned char last = 0xFF;   // 上次的花样号（换了花样就从第 0 步重新走）
    unsigned char step = 0;      // 花样走到第几步
    unsigned char pause = 0;     // 1 = 暂停

    while (1)
    {
        mode = 15 - (P3 & 0x0F); // 拨码合上的位读进来是 0：用 15 一减，合上的开关正好算 1
        if (mode != last)
        {
            last = mode;
            step = 0;
        }

        if (KEY == 0)            // 查到按键按下：按一下，暂停 <-> 继续 切换一次
        {
            pause = !pause;
            while (KEY == 0)     // 等手松开（松开才算按完一次，免得一连翻好几轮）
                ;
        }

        if (pause == 0)
        {
            P1 = led_pattern(mode, step);   // 把这一步的灯位送到 P1 口
            step++;
            delay_ms(60);               // 每步停 60ms，流水速度正好看得清
        }
        else
        {
            delay_ms(10);               // 暂停时也别睡死：快点儿回头查按键和拨码
        }
    }
}
`),
  },
};
