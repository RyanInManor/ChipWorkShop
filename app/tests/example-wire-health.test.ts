/**
 * 内置例程走线体检（A4）：对全部内置例程跑 app/tests/wire-health.ts 里的算法（点中率 / 穿件 / 异网共线重叠 / 中心可点中），
 * 并用 computeNets 校验电气结构（元件数 / 导线数 / 网络数）和基线一致。算法在 wire-health.ts（公共函数，例程自己的测试也调它）。
 */
import { describe, expect, test } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { computeNets } from '../src/circuitUtil';
import { analyzeCircuit as analyze, MIN_RATIO } from './wire-health'; // 公共的体检函数（2026-12-17 抽出来的），只收电路文档

const SNAP = {
  // 2026-12-17：例程改照木西教材板接线（muxi.ts / muxi-io.ts），元件里含接线点 junction；「8×8 点阵（板载直驱）」是新例程
  '流水灯': { parts: 44, wires: 50, nets: 63 },
  '按键控制 LED': { parts: 46, wires: 52, nets: 65 },
  // 2026-12-18 Q29 新增的三个台阶例程（电路和对应的现有例程同用一块公共搭板）：
  // 一位数码管=四位数码管的电路（只动程序）、定时器查询=定时器中断的电路、按键消抖=外部中断的电路
  '一位数码管（静态显示）': { parts: 45, wires: 62, nets: 63 },
  '定时器查询闪灯': { parts: 44, wires: 50, nets: 63 },
  '按键消抖（按一下翻转）': { parts: 46, wires: 52, nets: 65 },
  '定时器中断闪灯': { parts: 44, wires: 50, nets: 63 },
  '外部中断（按一下翻转）': { parts: 46, wires: 52, nets: 65 },
  '串口通信（和电脑对话）': { parts: 3, wires: 3, nets: 39 },
  '蜂鸣器（滴 — 滴 —）': { parts: 6, wires: 5, nets: 42 },
  '舵机来回扫': { parts: 4, wires: 3, nets: 40 },
  '步进电机转动': { parts: 4, wires: 6, nets: 40 },
  '四位数码管（动态扫描）': { parts: 45, wires: 62, nets: 63 },
  'LCD1602 液晶': { parts: 16, wires: 32, nets: 42 },
  '8×8 点阵（74HC595 驱动）': { parts: 8, wires: 26, nets: 58 },
  '4×4 矩阵键盘': { parts: 46, wires: 70, nets: 63 },
  '8×8 点阵（板载直驱）': { parts: 45, wires: 66, nets: 63 },
  '直流电机 PWM 调速': { parts: 8, wires: 7, nets: 44 },
  '拨码开关选花样（按键暂停）': { parts: 29, wires: 34, nets: 50 },
  // 2026-12-19 Q42 新增的应用板例程（DS18B20 温度采集 / 声光报警，课程 47 章）：
  'DS18B20 温度采集': { parts: 13, wires: 22, nets: 42 },
  'DS18B20 声光报警': { parts: 21, wires: 30, nets: 45 },
  // 2026-12-18 Q23 新增的看门狗例程：电路和按键控制 LED 同一块公共搭板（8 灯 + SW1 + S17）
  '看门狗': { parts: 46, wires: 52, nets: 65 },
  // 2026-12-18 Q44 新增的红外遥控解码例程（应用板：LCD1602 数据=P1、控制=P2.0~2.2，
  // HS0038 OUT=P3.2 + R701 上拉，遥控器不接线摆在旁边；数字 2026-12-18 用 wire-health 实测算出）
  '红外遥控解码': { parts: 12, wires: 21, nets: 43 },
  // 2026-12-19 Q45 新增的四个应用板例程（AT24C02 / PCF8591，课程 49、50 章）。
  // 数字 2026-12-19 用 wire-health 实测算出（work/Q/q45-i2c/log-probe5.txt：四条走线体检全绿）；
  // PCF8591 三路 AD 带 1602（板上现成的座，程序要显示读数），DA 呼吸灯程序不用液晶就不摆
  'AT24C02 读写（开机计数）': { parts: 17, wires: 27, nets: 43 },
  'AT24C02 存设定值（报警阈值）': { parts: 19, wires: 29, nets: 45 },
  'PCF8591 三路 AD（电位器/热敏/光敏）': { parts: 32, wires: 42, nets: 49 },
  'PCF8591 DA 呼吸灯': { parts: 32, wires: 32, nets: 47 },
  // 2026-12-18 Q32 新增的六个例程（数码管 / 点阵方向）：前三个和定时器中断 / 外部中断 / 流水灯同一块公共搭板（只动程序）
  '一位数码管（静态显示）': { parts: 45, wires: 62, nets: 63 },
  '定时器查询闪灯': { parts: 44, wires: 50, nets: 63 },
  '延时函数闪烁（不用定时器）': { parts: 44, wires: 50, nets: 63 },
  '外中断脉冲计数（8 个灯看二进制）': { parts: 46, wires: 52, nets: 65 },
  '定时器方式 2（自动重装）流水灯': { parts: 44, wires: 50, nets: 63 },
  '秒表（数码管 + 定时器）': { parts: 48, wires: 66, nets: 67 },
  '电子时钟（数码管 + 定时器）': { parts: 45, wires: 62, nets: 63 },
  '点阵滚动（从右往左）': { parts: 45, wires: 66, nets: 63 },
  // 2026-12-18 Q34 新增的五个例程（按键 / 蜂鸣器）：前两个是 8 灯板加两颗私有摆位的按键，计算器和 4×4 键盘同一块板
  '按键消抖（按一下翻转）': { parts: 46, wires: 52, nets: 65 },
  '按键单击改变状态（两盏灯各自翻转）': { parts: 48, wires: 54, nets: 67 },
  '双按键控制流水灯（启停 + 快中慢）': { parts: 48, wires: 54, nets: 67 },
  '简易计算器（矩阵键盘 + 数码管）': { parts: 46, wires: 70, nets: 63 },
  '蜂鸣器播放音乐（小星星）': { parts: 6, wires: 5, nets: 42 },
  '简易电子琴（四个键四个音）': { parts: 16, wires: 15, nets: 50 },
  // 2026-12-19 Q43 新增的两个应用板例程（DS1302 时钟芯片）
  'DS1302 电子钟（读秒）': { parts: 11, wires: 22, nets: 44 },
  'DS1302 可调电子钟': { parts: 15, wires: 26, nets: 48 },
  // 2026-12-20 0.4.5 新加的例程
  '排阻上拉点灯': { parts: 19, wires: 25, nets: 40 },
  '晶振最小系统和流水灯': { parts: 28, wires: 28, nets: 46 },
  '去耦电容和流水灯': { parts: 19, wires: 16, nets: 44 },
  'RGB LED 七彩循环': { parts: 6, wires: 7, nets: 42 },
  '按键控制继电器（三极管驱动）': { parts: 15, wires: 14, nets: 48 },
  '74HC138 流水灯': { parts: 33, wires: 35, nets: 58 },
  'ULN2003 驱动灯和电机': { parts: 10, wires: 11, nets: 55 },
  // 网络数按这条测试自己的量法（computeNets().nets.length）是 42；Q59 报告里写的 66 是按 netOf.size 数的，口径不同
  '超声波测距（1602 显示距离）': { parts: 10, wires: 20, nets: 42 },
  'ADC0832 读电位器（1602 显示）': { parts: 10, wires: 23, nets: 44 },
};

describe('内置例程走线体检（A4）', () => {
  for (const ex of EXAMPLES) {
    test(`${ex.name}：每根导线 ≥60% 点得到、无穿件、无异网重叠、元件中心可点中`, () => {
      const r = analyze(ex.project.circuit);
      const bad = [...r.ratios.entries()].filter(([, v]) => v < MIN_RATIO);
      expect(bad, `以下导线点中率低于 ${MIN_RATIO * 100}%：${bad.map(([id, v]) => `${id}:${Math.round(v * 100)}%`).join('、')}`).toEqual([]);
      expect(r.through, `导线穿过非两端元件：${r.through.map((t) => `${t.wire}穿${t.type} ${t.len}px`).join('、')}`).toEqual([]);
      expect(r.overlapDiff, `不同网络导线共线重叠：${r.overlapDiff.map((o) => `${o.a}×${o.b} ${o.len}px`).join('、')}`).toEqual([]);
      expect(r.unclickable, `元件外框中心点不中：${r.unclickable.join('、')}`).toEqual([]);
    });

    test(`${ex.name}：电气结构不变（元件数/导线数/网络数与基线一致）`, () => {
      const snap = SNAP[ex.name as keyof typeof SNAP];
      expect(ex.project.circuit.parts.length, '元件数量').toBe(snap.parts);
      expect(ex.project.circuit.wires.length, '导线数量').toBe(snap.wires);
      const nets = computeNets(ex.project.circuit);
      expect(nets.nets.length, '网络数量').toBe(snap.nets);
    });
  }

  test('全部例程逐根导线的点中率汇总（不低于 60%）', () => {
    const lines: string[] = [];
    for (const ex of EXAMPLES) {
      const r = analyze(ex.project.circuit);
      const min = Math.round(Math.min(...[...r.ratios.values()]) * 100);
      lines.push(`${ex.name}: 最低 ${min}%（${r.ratios.size} 根线）`);
    }
    // 汇总信息打出来便于人工核对（不作为断言）
    console.log(lines.join('\n'));
    expect(lines.length).toBe(EXAMPLES.length);
  });
});
