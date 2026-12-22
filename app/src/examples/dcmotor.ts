/**
 * 例程：直流电机 PWM 调速。
 *
 * 电路是开发板的典型接法：P1.0 经 1kΩ 电阻接 NPN（Q1）基极，电机（M1）接在 VCC 和
 * 集电极之间，发射极接地，KEY 接 P3.2（另一头接地）。口线只出 0/1，让三极管当开关：
 * 给 1 电机通电、给 0 断电，通电时间占的比例（占空比）越高，平均电压越高，转得越快。
 * T0 方式 2 每 101 个机器周期一拍（约 0.11ms），10 拍拼成约 1.1ms（约 910Hz，接近 1kHz）
 * 的 PWM 周期，按键在 30% / 90% 两档间切换。节拍特意不取整毫秒：电机模型每 0.5ms 量一次
 * 两端电压，节拍和量测的步子错开，量出来的平均电压才准，转速读数更平稳（实测见报告）。
 *
 * 元件库没有单独的二极管元件，续流二极管省略了（引擎里的电机模型也不含电感，本就不需要）。
 * 电机模型按「两端电压 ÷ 额定电压」定转速：三极管导通时集电极约 0.2V，电机两端约 4.8V，
 * 转速约 96%；截止时两端 0V，停转。
 */
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, P, mcu, withDelay } from './shared';

export const DCMOTOR_EXAMPLE: Example = {
  id: 'dcmotor',
  name: '直流电机 PWM 调速',
  offboard: true,
  desc: '按键在 30%/90% 两档占空比间切换电机转速。T0 每 0.11ms 一拍，拼出约 1kHz 的 PWM。看「运行情况」里电机的转速。电机和驱动电路不在教学板上，烧进真板要自己外接。',
  project: {
    name: '直流电机PWM调速',
    clockHz: CLOCK,
    model: 'small',
    circuit: (() => {
      const b = new CircuitBuilder();
      const u = mcu(b, 420, 140); // 单片机居中偏左

      // 驱动级在右侧：VCC → 电机(+) → 电机(−) → NPN 集电极，发射极 → 地
      const m = b.place('dcmotor', '-', 770, 240, undefined, 'M1'); // 电机 − 脚落在 (770,240)，+ 脚在它左边 (720,240)
      // 电源符号挪到电机左下（脚在 (690,276)），线从下面绕上来进电机正极
      const vcc = b.vccAt(690, 276);
      b.wireVia(vcc, 'vcc', m, '+', [[690, 290], [720, 290]]);
      const q = b.place('npn', 'c', 770, 300, undefined, 'Q1'); // NPN 集电极落在电机负极正下方
      b.wire(m, '-', q, 'c');
      const g2 = b.gndAt(770, 440); // 发射极（770,344）往下接地（挪远一点，线长一点才点得到）
      b.wire(q, 'e', g2, 'gnd');
      // 1kΩ 基极限流电阻挪到 (580..660)，b 脚和三极管基极 (720,322) 之间留出
      // 60px 的实线——原来电阻 b 脚和基极在同一坐标上，这根线长度为 0，完全点不到
      const r = b.place('resistor', 'b', 660, 322, { resistance: 1000 }, 'R1');
      b.wire(r, 'b', q, 'b');
      // P1.0 在芯片左上角，线从芯片左边出来、贴着芯片上方（y=110，视野之内）
      // 绕到右侧，在电阻列左边 566 落下来进电阻 a 端
      b.wireVia(u, 'P10', r, 'a', [[400, 160], [400, 110], [570, 110], [570, 322]]);

      // 按键 KEY 在左侧：一头接 P3.2，另一头接地（按下读 0）
      const k = P(u, 3, 2);
      const btn = b.place('button', '3', k.x - 80, k.y, undefined, 'KEY'); // 轻触按键 3 脚对着 P3.2
      b.wire(btn, '3', u, 'P32');
      const g1 = b.gndAt(k.x - 160, k.y + 50);
      // 拐点对齐地符号的引脚（外框左上角右边 20px）：写 g1.x（外框角）尾段就是斜的
      b.wireVia(btn, '2', g1, 'gnd', [[b.pin(g1, 'gnd').x, b.pin(btn, '2').y]]);
      return b.doc();
    })(),
    source: withDelay(`#include <reg52.h>

${DELAY}
sbit PWM = P1^0;          // P1.0 经 1kΩ 电阻接 NPN 基极：给 1 三极管导通（电机通电），给 0 截止（断电）
sbit KEY = P3^2;          // KEY 接 P3.2，另一头接地：按下读 0，松开读 1

unsigned char tick = 0;   // 数到第几个 0.11ms 了（0~9，10 格拼成 1 个 PWM 周期）
unsigned char width = 3;  // 一个周期里高电平占几格：3 格 = 30%（慢档），9 格 = 90%（快档）

// PWM 为什么能调速：电机转多快，看的是两端的“平均电压”。
// 一个周期里，前 width/10 的时间通电、其余时间断电，平均电压约等于 5V × width/10：
// 30% → 平均 1.5V，转得慢；90% → 平均 4.5V，转得快。
// 切换得够快（1 秒约 900 轮），电机转子有惯性，转速是平滑的，只会快慢不同，不会一顿一顿。

// T0 中断服务程序：每 0.11ms 自动进来一次（方式 2 自动重装初值，不用再给 TH0/TL0 赋值）
void timer0_isr(void) interrupt 1 using 1
{
    tick++;                    // 又过了 0.1ms
    if (tick >= 10) tick = 0;  // 数满 10 格：一个 PWM 周期结束，从头再数
    PWM = (tick < width);      // 前 width 格输出高电平（通电），其余输出低电平（断电）
}

void main(void)
{
    TMOD = 0x02;    // T0 用方式 2：8 位自动重装，节拍最稳
    TH0 = 0x9B;     // 重装值 155：每 256-155=101 个机器周期溢出一次 ≈ 0.11ms（晶振 11.0592MHz）
    TL0 = 0x9B;     // TL0 是当前计数值，也从 155 开始数
    ET0 = 1;        // 允许 T0 中断
    EA = 1;         // 打开中断总开关
    TR0 = 1;        // 启动定时器，PWM 从这一刻开始输出

    while (1)
    {
        if (KEY == 0)              // 按键按下：那根线被接到地上，读出来是 0
        {
            delay_ms(10);          // 等 10ms，躲过触点刚闭合时“哆嗦”的那几下（按键抖动）
            if (KEY == 0)          // 抖动过去还是 0，确认是真的按下了
            {
                if (width == 3) width = 9;   // 慢档(30%) → 快档(90%)
                else            width = 3;   // 再按一下换回慢档(30%)
                while (KEY == 0);          // 手没松开就在这儿等，免得按住不放一直换挡
            }
        }
    }
}
`),
  },
};
