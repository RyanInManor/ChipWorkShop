/**
 * Q42：DS18B20 应用级测试——一段课本 / 课程风格（木西教学板 47 章）的 51 单总线驱动，
 * SDCC 真编译 + 真仿真（跑法照 examples.test.ts / harness.ts）：
 * 单片机经 DQ（P0.1，开漏 + 10kΩ 上拉，照木西应用板接线 muxi-app-spec.md）读 DS18B20，
 * 温度显示在 LCD1602 上（应用板课程里显示全走 LCD1602：数据=P1、RS=P2.0、RW=P2.1、E=P2.2）。
 * 断言：读出来的温度 = 元件参数设的温度（25.0 / −10.0625 / 85.0 各测一次）；换了参数再跑，读数跟着变。
 */
import { describe, expect, test } from 'vitest';
import { runExample, hasSdcc, type ExampleProject, type RunResult } from './harness';
import { CircuitBuilder } from '../src/examples/build';
import { mcu } from '../src/examples/shared';
import { EXAMPLES } from '../src/examples';
import { SimEngine } from '../src/sim/engine';
import { compile } from '../../service/src/compile';
import type { CircuitDoc } from '@sncc/circuit';

const CLOCK = 11_059_200;

/** 课本 / 课程风格的 DS18B20 驱动（木西教学板 47 章，和 app/src/examples/extra/chip-ds18b20.ts 的驱动
 *  同一段 C）：时序按 SDCC 在本仿真器里逐周期实测校准——存在脉冲等够 60µs、在放开后 60~75µs
 *  的保证窗里采样，读槽 15µs 内采样（_nop_() 来自 intrins.h，Keil / SDCC 都认）；
 *  没接传感器时 ds_reset 没有应答，液晶写 No DS18B20，不出假读数。 */
const SOURCE = `#include <reg52.h>
#include <intrins.h>        /* _nop_() 在这里（Keil / SDCC 都认） */

/* ── DS18B20 单总线（47 章）：一根 DQ 线上“说好了时间”就算数据 ──
   DQ 接 P0.1（P0 是开漏口：写 0 = 自己拉低，写 1 = 松手靠 10kΩ 上拉变高）。
   时间都用空循环耗出来，晶振 11.0592MHz；只有读时隙的采样等待用 NOP（原因见 rd_bit）。 ──*/

sbit DS18B20DQ = P0^1;      // DQ 数据线

sbit LCD_RS = P2^0;         // LCD1602：0=命令 1=数据
sbit LCD_RW = P2^1;         // 0=写 1=读
sbit LCD_EN = P2^2;         // 使能，下降沿锁存
#define LCD_BUS P1          // 数据口 D0~D7

/* 空循环延时：实测一圈 2 个机器周期、进出函数约 9 个
   （dly(250)=509 周期≈552µs，dly(30)=71 周期≈77µs；一圈 = 宽度减去进出，单位是机器周期不是圈） */
void dly(unsigned char n)
{
    do { ; } while (--n != 0);
}

/* 延时 t 毫秒（内圈圈数按仿真器实测校准，照课本 delay 写法） */
void delay_ms(unsigned int t)
{
    unsigned int i, j;
    for (i = 0; i < t; i++)
        for (j = 0; j < 130; j++);
}

/* 复位 + 存在检测：拉低 480µs 以上再放开，等够 60µs 再采样。返回 1 = 有器件应答 */
bit ds_reset(void)
{
    bit ack;
    DS18B20DQ = 0;
    dly(250);               /* 实测 509 机器周期 ≈552µs（手册要 480µs 以上） */
    DS18B20DQ = 1;          /* 放开总线 */
    dly(26);                /* 手册：存在脉冲在放开后 15~60µs 才来、至少停 60µs，
                               60~75µs 这一段采样才保证读得到。实测采样落在放开后 ≈66µs */
    ack = (DS18B20DQ == 0) ? 1 : 0;
    dly(120);               /* 等存在脉冲走完（最迟 60µs 来 + 240µs = 放开后 300µs） */
    return ack;
}

/* 写一位：拉低发起；写 1 马上松手（手册 tLOW1：15µs 内），写 0 拉住 60µs 以上（tLOW0） */
void wr_bit(bit b)
{
    DS18B20DQ = 0;
    if (b) DS18B20DQ = 1;
    dly(30);                /* 槽长实测 71 周期 ≈77µs（手册 tSLOT：60µs 以上） */
    DS18B20DQ = 1;
    dly(2);
}

void wr_byte(unsigned char b)
{
    unsigned char k;
    for (k = 0; k < 8; k++)
    {
        wr_bit(b & 1);      /* 低位先发 */
        b >>= 1;
    }
}

/* 读一位：拉低 1µs 以上就松手，然后在 15µs 内采样（手册 tRDV=15µs：超窗读 0 会变 1）。
   采样前的等待用 4 个 _nop_()（intrins.h，Keil / SDCC 都认）。空循环最快一圈也要
   11 个机器周期 ≈12µs，贴着窗边，换个编译器就出窗；4 个 NOP 实测落在下降沿后 6.5µs，
   在窗中间，稳。 */
bit rd_bit(void)
{
    bit b;
    DS18B20DQ = 0;          /* 写口本身就要 2~4 个机器周期 ≈ 2~4µs，够 ≥1µs 的拉低 */
    DS18B20DQ = 1;          /* 放开总线 */
    _nop_(); _nop_(); _nop_(); _nop_();     /* 等 4 个机器周期 ≈4.3µs */
    b = (DS18B20DQ == 1) ? 1 : 0;   /* 实测 6.5µs 采样（手册 tRDV=15µs 内） */
    dly(30);                /* 把时隙凑够 60µs（实测 ≈77µs） */
    return b;
}

unsigned char rd_byte(void)
{
    unsigned char k, v = 0;
    for (k = 0; k < 8; k++)
    {
        if (rd_bit()) v |= (1 << k);
    }
    return v;
}

/* ── LCD1602（应用板课程库的接法）── */
void lcd_cmd(unsigned char c)
{
    LCD_RS = 0;
    LCD_RW = 0;
    LCD_BUS = c;
    LCD_EN = 1;
    delay_ms(1);
    LCD_EN = 0;             /* 下降沿，LCD 收走这条命令 */
    delay_ms(1);
}

void lcd_dat(unsigned char d)
{
    LCD_RS = 1;
    LCD_RW = 0;
    LCD_BUS = d;
    LCD_EN = 1;
    delay_ms(1);
    LCD_EN = 0;
    delay_ms(1);
}

void lcd_init(void)
{
    delay_ms(40);           /* 上电先等它自己复位（HD44780 手册要 >40ms） */
    lcd_cmd(0x38);          /* 8 位两行：按手册连发三条，第一条最容易被吞 */
    delay_ms(5);            /* 手册：第二条 0x38 前等 >4.1ms */
    lcd_cmd(0x38);
    lcd_cmd(0x38);          /* 第三条前等 >100µs（lcd_cmd 里已有 2ms，够） */
    lcd_cmd(0x0C);          /* 开显示 */
    lcd_cmd(0x06);          /* 写一个字符地址自动 +1 */
    lcd_cmd(0x01);          /* 清屏 */
    delay_ms(2);
}

/* 写一串字（ASCII）。要盖掉整行时，字面量末尾补空格凑满 16 个 */
void lcd_str(char *s)
{
    while (*s != 0) lcd_dat(*s++);
}

/* 读温度：启动转换 → 等 750ms → 读暂存器前两字节，返回 16 位补码的温度码（LSB=0.0625°C）。
   返回 0xFFFF = 总线上没有 DS18B20 应答（没器件时读回来全是 1，正好是这个数），主程序照实说 */
unsigned int ds_read_temp(void)
{
    unsigned char lsb, msb;
    if (ds_reset() == 0) return 0xFFFF;     /* 没有应答：不发命令，直接把实话报回去 */
    wr_byte(0xCC);          /* 跳过 ROM：总线上就它一个 */
    wr_byte(0x44);          /* 启动温度转换 */
    delay_ms(760);          /* 12 位最长 750ms，多等一点 */
    if (ds_reset() == 0) return 0xFFFF;     /* 读之前再确认一次，中途掉了也说实话 */
    wr_byte(0xCC);
    wr_byte(0xBE);          /* 读暂存器 */
    lsb = rd_byte();        /* 温度低 8 位 */
    msb = rd_byte();        /* 温度高 8 位 */
    return ((unsigned int)msb << 8) | lsb;
}

/* 没器件时液晶说这两句（整行 16 个字符，把上一回的字盖掉） */
void show_no_sensor(void)
{
    lcd_cmd(0x80);          /* 第一行行首 */
    lcd_str("No DS18B20      ");
    lcd_cmd(0xC0);          /* 第二行行首 */
    lcd_str("Check P0.1 +5V  ");
}

/* 温度码显示成 T= ±xx.xxxx C（负温先取补码变正数再拆位） */
void show_temp(unsigned int raw)
{
    bit neg;
    unsigned int ip, frac;
    neg = (raw & 0x8000) ? 1 : 0;
    if (neg) raw = (unsigned int)(~raw + 1);
    ip = raw >> 4;                          /* 整数部分 */
    frac = (raw & 0x0F) * 625;              /* 小数部分 ×10000（0.0625 步进） */
    lcd_cmd(0x80);          /* 回第一行行首 */
    lcd_dat('T');
    lcd_dat('=');
    if (neg) lcd_dat('-'); else lcd_dat(' ');
    if (ip >= 100) lcd_dat('0' + ip / 100);
    if (ip >= 10) lcd_dat('0' + ip / 10 % 10);
    lcd_dat('0' + ip % 10);
    lcd_dat('.');
    lcd_dat('0' + frac / 1000);
    lcd_dat('0' + frac / 100 % 10);
    lcd_dat('0' + frac / 10 % 10);
    lcd_dat('0' + frac % 10);
    lcd_dat('C');
}

void main(void)
{
    unsigned int raw;
    lcd_init();
    while (1)
    {
        raw = ds_read_temp();
        if (raw == 0xFFFF)
        {
            show_no_sensor();   /* 没有应答：液晶说实话，不往下读 */
        }
        else
        {
            lcd_cmd(0x01);      /* 清屏，盖掉上一回的「没找到」 */
            show_temp(raw);
        }
        delay_ms(200);
    }
}
`;

/** 测试电路：单片机 + DS18B20（DQ=P0.1，10kΩ 上拉）+ LCD1602（应用板课程接法） */
function buildTestCircuit(temp: number): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 140); // P0 在右侧 y 160~300，P1 在左侧 y 160~300，P2 在右侧 y 320~460

  const v1 = b.vccAt(700, 40);
  const g1 = b.gndAt(700, 560);

  // DS18B20：DQ=P0.1，10kΩ 上拉到 5V，VDD/GND 接电源
  const pull = b.add('resistor', 560, 40, { resistance: 10000 }, 'R201');
  const ds = b.add('ds18b20', 700, 60, { temp }, 'IC1');
  b.wire(v1, 'vcc', pull, 'a');
  b.wire(pull, 'b', ds, 'dq');
  b.wire(ds, 'dq', u, 'P01');
  b.wire(v1, 'vcc', ds, 'vdd');
  b.wire(ds, 'gnd', g1, 'gnd');

  // LCD1602：数据 D0~D7=P1.0~P1.7，RS=P2.0、RW=P2.1、E=P2.2，V0 悬空（对比度正常）
  const lcd = b.add('lcd1602', 620, 200, undefined, 'LCD1');
  for (let i = 0; i < 8; i++) b.wire(u, `P1${i}`, lcd, `d${i}`);
  b.wire(u, 'P20', lcd, 'rs');
  b.wire(u, 'P21', lcd, 'rw');
  b.wire(u, 'P22', lcd, 'e');
  b.wire(lcd, 'vss', g1, 'gnd');
  b.wire(v1, 'vcc', lcd, 'vdd');

  return b.doc();
}

function projectOf(temp: number): ExampleProject {
  return { source: SOURCE, circuit: buildTestCircuit(temp), clockHz: CLOCK, model: 'small' };
}

function expectCompileOk(r: RunResult): void {
  if (!r.compile.ok) {
    const errs = (r.compile.diagnostics ?? [])
      .filter((d) => d.severity === 'error')
      .map((d) => `行${d.line}: ${d.message}`)
      .join('；');
    throw new Error(`课程驱动编译失败：${errs || r.compile.rawOutput?.slice(0, 300)}`);
  }
}

/** 第一行显示的文字（T= 25.0000C 这种） */
function lcdLine0(r: RunResult): string | null {
  const lcdId = r.partsByLabel['LCD1'];
  if (!lcdId) return null;
  let last: string | null = null;
  for (const f of r.frames) {
    const v = (f.parts[lcdId]?.view ?? {}) as { lines?: string[] };
    const line = v.lines?.[0];
    if (line && /[0-9]/.test(line)) last = line;
  }
  return last;
}

describe.skipIf(!hasSdcc())('DS18B20 应用级：课程风格驱动真编译真仿真（Q42）', () => {
  test('25.0°C：LCD 显示 T= 25.0000C', async () => {
    const r = await runExample(projectOf(25), { ms: 1800, sampleMs: 100 });
    expectCompileOk(r);
    expect(r.stops, '程序不该中途停').toEqual([]);
    expect(lcdLine0(r), 'LCD 第一行').toContain('T= 25.0000C');
  }, 120000);

  test('−10.0625°C：负温补码读回来，LCD 显示 T=-10.0625C', async () => {
    const r = await runExample(projectOf(-10.0625), { ms: 1800, sampleMs: 100 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    expect(lcdLine0(r), 'LCD 第一行').toContain('T=-10.0625C');
  }, 120000);

  test('85.0°C（真板上电 POR 值）：LCD 显示 T= 85.0000C', async () => {
    const r = await runExample(projectOf(85), { ms: 1800, sampleMs: 100 });
    expectCompileOk(r);
    expect(r.stops).toEqual([]);
    expect(lcdLine0(r), 'LCD 第一行').toContain('T= 85.0000C');
  }, 120000);

  test('改元件参数（温度 25 → 85.0625）再跑：读数跟着变', async () => {
    const r1 = await runExample(projectOf(25), { ms: 1500, sampleMs: 100 });
    expectCompileOk(r1);
    expect(lcdLine0(r1)).toContain('T= 25.0000C');
    // 同一段程序，只改元件的 temp 参数（属性面板改参数 = 整份电路带新参数重建）
    const r2 = await runExample(projectOf(85.0625), { ms: 1800, sampleMs: 100 });
    expectCompileOk(r2);
    expect(r2.stops).toEqual([]);
    expect(lcdLine0(r2), '改参数后读数跟着变').toContain('T= 85.0625C');
  }, 180000);
});

// ───────────────────────── q53 修 bug 加的两条检查（2026-12-19） ─────────────────────────

const US_PER_CYCLE = (12 / CLOCK) * 1e6; // 1.0851
const CPMS = CLOCK / 12000; // 每毫秒的机器周期数 921.6
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** 无器件电路：单片机 + 10kΩ 上拉挂在 P0.1（R201 是板上现成的）+ LCD1602；报警例程再加 LED / 蜂鸣器 */
function sensorlessCircuit(withAlarm: boolean): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 300, 140);
  const v1 = b.vccAt(700, 40);
  const g1 = b.gndAt(700, 560);
  const pull = b.add('resistor', 560, 40, { resistance: 10000 }, 'R201');
  b.wire(v1, 'vcc', pull, 'a');
  b.wire(pull, 'b', u, 'P01'); // 传感器没插：线上只剩上拉，读回来全是 1
  const lcd = b.add('lcd1602', 620, 200, undefined, 'LCD1');
  for (let i = 0; i < 8; i++) b.wire(u, `P1${i}`, lcd, `d${i}`);
  b.wire(u, 'P20', lcd, 'rs');
  b.wire(u, 'P21', lcd, 'rw');
  b.wire(u, 'P22', lcd, 'e');
  b.wire(lcd, 'vss', g1, 'gnd');
  b.wire(v1, 'vcc', lcd, 'vdd');
  if (withAlarm) {
    const led = b.add('led', 400, 60, { color: 'red' }, 'D101');
    b.wire(u, 'P00', led, 'k');
    const r101 = b.add('resistor', 460, 60, { resistance: 3900 }, 'R101');
    b.wire(led, 'a', r101, 'a');
    b.wire(r101, 'b', v1, 'vcc');
    const r401 = b.add('resistor', 200, 420, { resistance: 1000 }, 'R401');
    b.wire(u, 'P35', r401, 'b');
    const q401 = b.add('pnp', 120, 420, undefined, 'Q401');
    b.wire(r401, 'a', q401, 'b');
    b.wire(q401, 'e', v1, 'vcc');
    const bz = b.add('buzzer_passive', 60, 480, undefined, 'BZ401');
    b.wire(q401, 'c', bz, '+');
    const g2 = b.gndAt(20, 560);
    b.wire(bz, '-', g2, 'gnd');
  }
  return b.doc();
}

/** 窗口里的低脉冲（at = 观察到低的那一拍的绝对周期） */
function pulsesOf(lv: Uint8Array, startCycle: number): Array<{ at: number; cycles: number }> {
  const out: Array<{ at: number; cycles: number }> = [];
  let i = 0;
  while (i < lv.length) {
    if (lv[i] === 0) {
      let j = i;
      while (j < lv.length && lv[j] === 0) j++;
      out.push({ at: startCycle + i + 1, cycles: j - i });
      i = j;
    } else i++;
  }
  return out;
}

describe.skipIf(!hasSdcc())('DS18B20 例程时序体检（q53：采样窗 + 无器件说实话）', () => {
  test('例程采样存在脉冲落在放开后 60~75µs（手册保证窗）；读槽采样 15µs 内；写时隙宽度都在手册范围', async () => {
    // 照 R2 审计（work/Q/r2-examples/summary.md 第 2 条）的手法：真编译 + 真仿真，逐周期记 DQ 电平
    // 和单片机读 P0 的时刻。存在脉冲在放开后 15~60µs 才来、至少停 60µs（手册 AC 表 p25），
    // 所以只有 60~75µs 这一段采样才保证读得到——原来 dly(10) 的写法 31.5µs 就采样，真板上要扑空。
    // 注意 runToCycle 只进不退：粗扫、窗 A、窗 B 按时间顺序各用一份引擎（或同一份往前跑）。
    const ex = EXAMPLES.find((e) => e.id === 'ds18b20-temp')!;
    const res = compile({ source: ex.project.source, model: ex.project.model });
    if (!res.ok || !res.hex) throw new Error('例程编译失败：' + JSON.stringify(res).slice(0, 300));
    const dsId = ex.project.circuit.parts.find((p) => p.type === 'ds18b20')!.id;
    const makeEngine = () => {
      const eng = new SimEngine({});
      eng.load({ hex: res.hex, circuit: ex.project.circuit, clockHz: ex.project.clockHz, xramSize: 0, addrLines: res.addrLines ?? [] });
      eng.run();
      const circ = (eng as Any).circuit as Any;
      const rd: number[] = [];
      const orig = circ.readMcuPort.bind(circ);
      circ.readMcuPort = (mid: string, port: number, cycle: number) => {
        if (port === 0) rd.push(cycle);
        return orig(mid, port, cycle);
      };
      return { eng, circ, rd };
    };
    const stepOn = (e: ReturnType<typeof makeEngine>, fromMs: number, n: number) => {
      e.rd.length = 0;
      e.eng.runToCycle(Math.round(fromMs * CPMS), 0);
      const start = e.eng.cycles;
      const bits = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        e.eng.runToCycle(start + i + 1, 0);
        bits[i] = e.circ.rawVoltage(dsId, 'dq') > 2.5 ? 1 : 0;
      }
      return { start, bits, reads: e.rd.slice() };
    };
    // 粗扫（隔 10 周期看一眼）找第一次复位（≥480µs 低）：改前 ~29.5ms、改后 ~61ms 都能找到
    const e1 = makeEngine();
    e1.eng.runToCycle(Math.round(20 * CPMS), 0);
    let lowRun = 0;
    let reset1Ms = -1;
    for (let c = e1.eng.cycles + 10; c <= Math.round(200 * CPMS); c += 10) {
      e1.eng.runToCycle(c, 0);
      lowRun = (e1.circ.rawVoltage(dsId, 'dq') > 2.5 ? 1 : 0) === 0 ? lowRun + 10 : 0;
      if (lowRun >= Math.round(470 / US_PER_CYCLE) && reset1Ms < 0) reset1Ms = (c - lowRun) / CPMS;
    }
    expect(reset1Ms, '20~200ms 里应找到第一次复位低脉冲（≥480µs）').toBeGreaterThan(0);
    // 窗 A：新引擎从头顺跑到窗口（复位 + 存在脉冲采样 + 0xCC/0x44 写时隙）
    const wa = stepOn(makeEngine(), reset1Ms - 0.05, 2600);
    const pa = pulsesOf(wa.bits, wa.start);
    const resetA = pa.find((p) => p.cycles >= Math.round(480 / US_PER_CYCLE));
    expect(resetA, '窗 A 里要有复位低脉冲').toBeDefined();
    expect(resetA!.cycles * US_PER_CYCLE, `复位低 ${(resetA!.cycles * US_PER_CYCLE).toFixed(0)}µs（手册 480~960µs）`).toBeLessThanOrEqual(960);
    const releaseA = resetA!.at + resetA!.cycles;
    const presenceReads = wa.reads.filter((r) => r >= releaseA);
    expect(presenceReads.length, '放开总线后到写时隙之前，只该有存在脉冲那一次采样').toBe(1);
    const sinceReleaseA = (presenceReads[0] - releaseA) * US_PER_CYCLE;
    expect(sinceReleaseA, `存在脉冲采样在放开后 ${sinceReleaseA.toFixed(1)}µs，要落在手册保证窗 60~75µs 里`).toBeGreaterThanOrEqual(60);
    expect(sinceReleaseA).toBeLessThanOrEqual(75);
    // 放开后的第一段低是存在脉冲（模型取窗内靠后的 45µs 应答，至少停 60µs）
    const afterRelease = pa.filter((p) => p.at > releaseA);
    const presencePulse = afterRelease[0];
    expect(presencePulse, '放开总线后应有存在脉冲').toBeDefined();
    const presenceStartUs = (presencePulse!.at - releaseA) * US_PER_CYCLE;
    expect(presenceStartUs, `存在脉冲 ${presenceStartUs.toFixed(1)}µs 才来（手册 tPDHIGH 15~60µs）`).toBeGreaterThanOrEqual(15);
    expect(presenceStartUs).toBeLessThanOrEqual(60);
    const presenceHoldUs = presencePulse!.cycles * US_PER_CYCLE;
    expect(presenceHoldUs, `存在脉冲停 ${presenceHoldUs.toFixed(0)}µs（手册 tPDLOW ≥60µs）`).toBeGreaterThanOrEqual(60);
    // 写时隙宽度：写 0 低电平 60~120µs（tLOW0）、写 1 ≤15µs（tLOW1）
    const writePulses = afterRelease.slice(1);
    expect(writePulses.length, '0xCC + 0x44 = 16 个写时隙').toBe(16);
    for (const p of writePulses) {
      const wUs = p.cycles * US_PER_CYCLE;
      if (wUs >= 50) expect(wUs, `写 0 低 ${wUs.toFixed(1)}µs（手册 tLOW0 60~120µs）`).toBeLessThanOrEqual(120);
      else expect(wUs, `写 1 低 ${wUs.toFixed(1)}µs（手册 tLOW1 ≤15µs）`).toBeLessThanOrEqual(15);
    }
    // 窗 B：粗扫引擎继续往前（760ms 转换之后的第二次复位 + 读暂存器 16 个读时隙）
    const wb = stepOn(e1, reset1Ms + 750, 30000);
    const pb = pulsesOf(wb.bits, wb.start);
    const resetB = pb.find((p) => p.cycles >= Math.round(480 / US_PER_CYCLE));
    expect(resetB, '窗 B 里要有第二次复位').toBeDefined();
    const releaseB = resetB!.at + resetB!.cycles;
    const readsB = wb.reads.filter((r) => r >= releaseB);
    const presenceB = readsB[0];
    const sinceReleaseB = (presenceB - releaseB) * US_PER_CYCLE;
    expect(sinceReleaseB, `第二次复位的采样也在窗里（实测 ${sinceReleaseB.toFixed(1)}µs）`).toBeGreaterThanOrEqual(60);
    expect(sinceReleaseB).toBeLessThanOrEqual(75);
    const rdReads = readsB.slice(1);
    expect(rdReads.length, '读 2 字节 = 16 个读时隙采样').toBe(16);
    for (const r of rdReads) {
      // 这次采样离它前面最近的低脉冲起点（读槽自己的拉低）要在 15µs 内（手册 tRDV）
      let fall = -1;
      const idx = r - wb.start;
      for (let i = Math.min(idx - 1, wb.bits.length - 1); i >= 0; i--) {
        if (wb.bits[i] === 0) {
          fall = wb.start + i + 1;
          break;
        }
      }
      expect(fall, '每个读采样前面都要有自己的拉低沿').toBeGreaterThan(0);
      const sinceFall = (r - fall) * US_PER_CYCLE;
      expect(sinceFall, `读槽采样在拉低后 ${sinceFall.toFixed(1)}µs（手册 tRDV=15µs 内）`).toBeLessThanOrEqual(15);
    }
  }, 300000);

  test('没有器件：液晶说实话（No DS18B20 / Check P0.1 +5V），不出 T= 读数，蜂鸣器不响', async () => {
    // 2026-12-19 q53 修：原来 ds_reset() 的返回值没人看，没器件时照样往下读，
    // 液晶显示 T=-0.0625C（全 1 补码）也不报错（改前实测见 work/Q/q53-ds18b20-fix/logs/q53-nodevice-before.json）。
    for (const id of ['ds18b20-temp', 'ds18b20-alarm'] as const) {
      const ex = EXAMPLES.find((e) => e.id === id)!;
      const r = await runExample(
        { source: ex.project.source, circuit: sensorlessCircuit(id === 'ds18b20-alarm'), clockHz: ex.project.clockHz, model: ex.project.model },
        { ms: 1300, sampleMs: 50 },
      );
      expectCompileOk(r);
      const lcdId = r.partsByLabel['LCD1'];
      const last = r.frames[r.frames.length - 1];
      const lines = ((last.parts[lcdId]?.view ?? {}) as { lines?: string[] }).lines ?? [];
      expect(lines[0], `${id} 第一行要写 No DS18B20`).toContain('No DS18B20');
      expect(lines[1], `${id} 第二行要写往哪查`).toContain('Check P0.1');
      for (const line of lines) {
        expect(line, `${id} 没有器件不该出 T= 读数（现在显示：${JSON.stringify(lines)}）`).not.toContain('T=');
      }
      const bz = r.partsByLabel['BZ401'];
      if (bz) {
        for (const f of r.frames) {
          expect((f.parts[bz]?.view as { on?: boolean } | undefined)?.on === true, `${id} 没器件蜂鸣器不该响`).toBe(false);
        }
      }
    }
  }, 180000);
});
