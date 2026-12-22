/**
 * 例程：PCF8591 AD/DA（应用板课程 50 章「PCF8591 的读写」，B 站 BV1otzYBSEBu P95~P97）。
 * 接线照 work/BOARD/B2/muxi-app-spec.md：和 24C02 共用同一条 I2C 总线（SCL=P0.2、SDA=P0.3，各 10kΩ 上拉）；
 * A0=VCC、A1=VSS、A2=VCC → 器件地址写 0x9A、读 0x9B（课件红字一致，无两说）；
 * AIN0←电位器、AIN1←热敏电阻分压（VCC→NTC→AIN1→10kΩ→VSS）、AIN2←光敏电阻分压（VCC→RL→AIN2→10kΩ→VSS）；
 * AOUT→10kΩ→LED→VSS（DA「呼吸灯」）；VREF=VCC、AGND=VSS、EXT=VSS（用片内时钟）。
 * 注：仿真里 LED 只有亮 / 灭两档，「呼吸灯」看到的是亮灭的节奏（DA 值过半灯亮）。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, mcu, withDelay } from '../shared';

/**
 * PCF8591 例程的公共电路：单片机居中，PCF8591 在右，同一条 I2C 总线（SCL/SDA 各 10kΩ 上拉），
 * 三路模拟输入照应用板的接法：AIN0←电位器、AIN1←热敏分压、AIN2←光敏分压。
 * daLed=true 时再加 AOUT→10kΩ→LED→地（DA 呼吸灯），不加 LCD；ad 例程带 1602（板上现成的座）。
 *
 * 摆法与走线（2026-12-19 重排，量着摆的，别凭感觉挪）：
 *  - 导线全部横平竖直（q29 斜段守卫）；接 VCC 的符号摆在车道上方（线升进底边脚），
 *    接地的符号摆在车道下方（线降进顶边脚），反着摆整段线会被符号自己的外框挡住。
 *  - I2C 总线（R301/R302 和接线点）和 chip-24c02.ts 是同一条总线，坐标一模一样。
 *  - AIN0 的电位器滑动端引线走 x890/x1120 的竖道；AIN1/AIN2 的分压节点在 x940，
 *    各自的读数线走 x1070/x1150 升到芯片左沿。地址脚的符号在 x1020~1130 一列。
 *  - DA 链照板上方向：AOUT → R601 → LED 正极 → 负极 → 地（2026-12-19 前负极接在 R601 那头，
 *    LED 反偏永远不亮，端到端抓到后才改）。
 *  - 走线体检口径见 app/tests/wire-health.ts（60% 点得到、不穿非两端元件、异网不共线重叠）。
 */
function appBoardAdcCircuit(daLed: boolean): CircuitDoc {
  const b = new CircuitBuilder();
  // 单片机 x530（比 chip-24c02.ts 靠左 30）：右边那一列电源符号（框左沿 x724）旁边要给液晶三根控制线
  // 让出三条车道（x684/698/712），不然它们只能贴着单片机边沿挤，挪元件时自动走线走不通（2026-12-19 主会话）。
  const u = mcu(b, 530, 140);
  // P0.2=(670,200) SCL、P0.3=(670,220) SDA

  const pcf = b.add('pcf8591', 1160, 260, undefined, 'U601');
  // 盒 1160-1260,260-420。左列：AIN0(1160,270) AIN1(1160,290) AIN2(1160,310) AIN3(1160,330)
  // A0(1160,350) A1(1160,370) A2(1160,390) VSS(1160,410)
  // 右列：VDD(1260,270) AOUT(1260,290) VREF(1260,310) AGND(1260,330) EXT(1260,350)
  // OSC(1260,370) SCL(1260,390) SDA(1260,410)

  // ── LCD1602（ad 例程显示三路读数要用；板上 1602 座：D0~D7=P1、RS/RW/E=P2.0/1/2）。
  //    液晶摆法和 chip-24c02.ts 一样；单片机这边靠左 30（见上）。da 例程程序不用液晶就不摆。
  //    RS/RW/E 三根照「上面的脚走里侧车道 + 高横道、下面的脚走外侧车道 + 低横道」嵌套，互不交叉。
  if (!daLed) {
    const lcd = b.add('lcd1602', 60, 260, undefined, 'LCD1'); // 16 个脚在底边 y=340
    for (let i = 0; i < 8; i++) {
      const turnX = 490 - 12 * i;
      const busY = 460 + 12 * i;
      b.wireVia(u, `P1${i}`, lcd, `d${i}`, [
        [turnX, 160 + 20 * i],
        [turnX, busY],
        [142 + 12 * i, busY],
      ]);
    }
    b.wireVia(u, 'P20', lcd, 'rs', [
      [684, 320],
      [684, 570],
      [106, 570],
    ]);
    b.wireVia(u, 'P21', lcd, 'rw', [
      [698, 340],
      [698, 582],
      [118, 582],
    ]);
    b.wireVia(u, 'P22', lcd, 'e', [
      [712, 360],
      [712, 594],
      [130, 594],
    ]);
    const gLcd = b.gndAt(70, 410);
    b.wire(lcd, 'vss', gLcd, 'gnd');
    const vLcd = b.vccAt(40, 300);
    b.wireVia(lcd, 'vdd', vLcd, 'vcc', [
      [82, 356],
      [40, 356],
    ]);
  }

  // ── I2C 总线：和 24C02 例程（chip-24c02.ts）同一条总线，上拉电阻、接线点坐标一模一样
  const jScl = b.junction(780, 200);
  const jSda = b.junction(780, 220);
  b.wire(u, 'P02', jScl, 'pin');
  b.wire(u, 'P03', jSda, 'pin');
  const r301 = b.add('resistor', 820, 100, { resistance: 10000 }, 'R301'); // a(820,120) b(900,120)
  const v301 = b.vccAt(740, 120);
  b.wire(r301, 'a', v301, 'vcc');
  b.wireVia(r301, 'b', jScl, 'pin', [
    [940, 120],
    [940, 185],
    [780, 185],
    [780, 200],
  ]);
  const r302 = b.add('resistor', 820, 40, { resistance: 10000 }, 'R302'); // a(820,60) b(900,60)
  const v302 = b.vccAt(700, 20);
  b.wireVia(r302, 'a', v302, 'vcc', [
    [700, 60],
    [700, 20],
  ]);
  b.wireVia(r302, 'b', jSda, 'pin', [
    [980, 60],
    [980, 220],
    [780, 220],
  ]);

  // ── 总线下到 PCF8591：SCL 贴着电位器上沿（y235，盒顶 240）走 x1470 竖道（DA 链右边），
  //    从右进 scl(1260,390)；SDA 在接线点底下兜到 x790 竖道（电位器盒 800~880 左侧的空档），
  //    y500 横道绕过芯片底下，x1370 升到 sda(1260,410) 的高度进脚
  b.wireVia(jScl, 'pin', pcf, 'scl', [
    [790, 200],
    [790, 235],
    [1470, 235],
    [1470, 390],
  ]);
  b.wireVia(jSda, 'pin', pcf, 'sda', [
    [780, 260],
    [790, 260],
    [790, 500],
    [1370, 500],
    [1370, 410],
  ]);

  // ── 地址脚：A0=VCC、A1=VSS、A2=VCC（板上原样 → 地址 0x9A/0x9B）；电源、基准、模拟地、时钟
  //    左列的脚先横出来再竖走；VCC 符号在车道上方（升进底边脚）、地符号在车道下方（降进顶边脚）
  // A0 的 5V 符号摆远一点（x1000 一列）：出口横道 y350 上竖车道太密（AIN1 x1070、AIN0 x1100、
  // AIN2 x1150 都要过），贴着芯片走会被来回穿。先横 20 降到 y420，从车道下面绕到左边再升上去。
  b.wireVia(pcf, 'a0', b.vccAt(1000, 310), 'vcc', [
    [1140, 350],
    [1140, 420],
    [1000, 420],
    [1000, 310],
  ]);
  b.wireVia(pcf, 'a1', b.gndAt(1080, 450), 'gnd', [
    [1080, 370],
    [1080, 450],
  ]);
  b.wireVia(pcf, 'a2', b.vccAt(1130, 340), 'vcc', [
    [1130, 390],
    [1130, 340],
  ]);
  b.wireVia(pcf, 'vss', b.gndAt(1200, 510), 'gnd', [
    [1200, 410],
    [1200, 510],
  ]);
  b.wireVia(pcf, 'vdd', b.vccAt(1300, 190), 'vcc', [
    [1300, 270],
    [1300, 190],
  ]);
  b.wireVia(pcf, 'vref', b.vccAt(1340, 270), 'vcc', [
    [1340, 310],
    [1340, 270],
  ]);
  b.wireVia(pcf, 'agnd', b.gndAt(1290, 440), 'gnd', [
    [1290, 330],
    [1290, 440],
  ]);
  b.wireVia(pcf, 'ext', b.gndAt(1340, 440), 'gnd', [
    [1340, 350],
    [1340, 440],
  ]);

  // ── AIN0 ← 电位器（板上 R602 10K：VCC~VSS 分压，旋钮调 AIN0 电压）。
  //    滑动端引线从盒底下横出去，沿 x890（盒 800~880 右侧、SCL 竖道 900 靠不着是不行——
  //    这里走 x890，SCL 在 x790/y235，不相挤）下到 y545，再沿 x1120 升到 ain0(1160,270) 的高度进脚
  const pot = b.add('pot', 800, 240, { resistance: 10000 }, 'R602'); // a(800,272) w(840,304) b(880,272)
  const vPot = b.vccAt(760, 470);
  b.wireVia(pot, 'a', vPot, 'vcc', [
    [770, 272],
    [770, 470],
    [760, 470],
  ]);
  const gPot = b.gndAt(940, 330);
  b.wireVia(pot, 'b', gPot, 'gnd', [
    [940, 272],
    [940, 330],
  ]);
  b.wireVia(pot, 'w', pcf, 'ain0', [
    [890, 304],
    [890, 545],
    [1100, 545],
    [1100, 270],
  ]);

  // ── AIN1 ← 热敏电阻分压（VCC→NTC→AIN1→10kΩ→VSS，板上 R603/R604）
  const ntc = b.add('ntc', 800, 370, { temp: 25 }, 'R603'); // a(800,394) b(880,394)
  const vNtc = b.vccAt(744, 350);
  b.wireVia(ntc, 'a', vNtc, 'vcc', [
    [744, 394],
    [744, 350],
  ]);
  const jAin1 = b.junction(940, 394);
  b.wire(ntc, 'b', jAin1, 'pin');
  const r604 = b.add('resistor', 800, 450, { resistance: 10000 }, 'R604'); // a(800,470) b(880,470)
  b.wireVia(r604, 'a', jAin1, 'pin', [
    [800, 520],
    [960, 520],
    [960, 394],
  ]);
  // R604 下端的地符号摆在 x900（光敏盒 800~880 右侧留 20px，引线贴着盒边走会被挡）
  const g604 = b.gndAt(900, 640);
  b.wireVia(r604, 'b', g604, 'gnd', [
    [900, 470],
    [900, 640],
  ]);
  b.wireVia(jAin1, 'pin', pcf, 'ain1', [
    [1070, 394],
    [1070, 290],
  ]);

  // ── AIN2 ← 光敏电阻分压（VCC→光敏→AIN2→10kΩ→VSS，板上 R605/R606）
  const ldr = b.add('ldr', 800, 560, { brightness: 50 }, 'R605'); // a(800,584) b(880,584)
  const vLdr = b.vccAt(744, 530);
  b.wireVia(ldr, 'a', vLdr, 'vcc', [
    [744, 584],
    [744, 530],
  ]);
  const jAin2 = b.junction(940, 584);
  b.wire(ldr, 'b', jAin2, 'pin');
  // R606 这一行比上面几行再低 40（y680）：它的 b 脚正对 R604 地符号的左沿，挨着摆的话手排的线贴着符号外框
  // 还能过体检，可自动走线一重走（挪元件）就只能从符号身上穿过去。挪开后 b 脚 (880,700) 离符号外框底边 24px。
  const r606 = b.add('resistor', 800, 680, { resistance: 10000 }, 'R606'); // a(800,700) b(880,700)
  b.wireVia(r606, 'a', jAin2, 'pin', [
    [800, 750],
    [960, 750],
    [960, 584],
  ]);
  const g606 = b.gndAt(880, 764);
  b.wire(r606, 'b', g606, 'gnd');
  b.wireVia(jAin2, 'pin', pcf, 'ain2', [
    [1150, 584],
    [1150, 310],
  ]);

  // ── DA 呼吸灯（只 pcf8591-da 例程要）：AOUT → 10kΩ → LED 正极 → 负极 → 地（板上 R601/D601）。
  //    电阻接正极、负极接地，电流从 AOUT 流向地——接反了 LED 反偏永远不亮（2026-12-19 端到端抓到）。
  //    灯横放，两个脚在同一行：电阻的线从灯底下 y345 绕过去（直着走会压过负极的脚），
  //    负极的地符号在左边 x1500，线先横出灯外再降进顶边脚（贴着灯盒边下降整段被灯自己挡住）
  if (daLed) {
    const r601 = b.add('resistor', 1380, 290, { resistance: 10000 }, 'R601'); // a(1380,310) b(1460,310)
    b.wireVia(pcf, 'aout', r601, 'a', [
      [1380, 290],
      [1380, 310],
    ]);
    const d601 = b.add('led', 1520, 290, { color: 'red' }, 'D601');
    d601.rot = 1; // 横放：负极 k 在左 (1520,310)、正极 a 在右 (1584,310)
    b.wireVia(r601, 'b', d601, 'a', [
      [1460, 345],
      [1584, 345],
      [1584, 310],
    ]);
    const gLed = b.gndAt(1500, 380);
    b.wireVia(d601, 'k', gLed, 'gnd', [
      [1500, 310],
      [1500, 380],
    ]);
  }

  return b.doc();
}

/** 软件 I2C + PCF8591 + LCD1602 的公共驱动（和 24C02 例程同一套 I2C 写法） */
const I2C_PCF_DRIVER = `#include <reg52.h>

sbit I2C_SCL = P0^2;    // I2C 时钟线：和 24C02 共用同一条总线
sbit I2C_SDA = P0^3;    // I2C 数据线

/* ── PCF8591 的器件地址：1001 A2 A1 A0 R/W。
   应用板上 A2=VCC、A1=VSS、A0=VCC → 1001 101 R/W：写 0x9A、读 0x9B（课件红字一致）──*/
#define PCF8591_WRITE 0x9A
#define PCF8591_READ  0x9B

void I2CDelay(void)         // 一小段空等，给总线一个稳定的节拍
{
    unsigned char t = 3;
    while (t--);
}

void I2CStart(void)         // 起始：SCL 高电平时 SDA 由高变低
{
    I2C_SDA = 1;
    I2C_SCL = 1;
    I2CDelay();
    I2C_SDA = 0;
    I2CDelay();
    I2C_SCL = 0;
}

void I2CStop(void)          // 停止：SCL 高电平时 SDA 由低变高
{
    I2C_SCL = 0;
    I2C_SDA = 0;
    I2CDelay();
    I2C_SCL = 1;
    I2CDelay();
    I2C_SDA = 1;
    I2CDelay();
}

void I2CSendByte(unsigned char dat)    // 发一个字节（高位在前）
{
    unsigned char i;
    for (i = 0; i < 8; i++)
    {
        I2C_SCL = 0;
        I2C_SDA = (dat & 0x80) ? 1 : 0;
        dat <<= 1;
        I2CDelay();
        I2C_SCL = 1;
        I2CDelay();
    }
    I2C_SCL = 0;
}

unsigned char I2CWaitAck(void)         // 收应答位：返回 0 = 从机应答了
{
    unsigned char ack;
    I2C_SDA = 1;
    I2CDelay();
    I2C_SCL = 1;
    I2CDelay();
    ack = I2C_SDA;
    I2C_SCL = 0;
    return ack;
}

unsigned char I2CReceiveByte(void)     // 收一个字节（从机送数，高位在前）
{
    unsigned char i, dat = 0;
    I2C_SDA = 1;
    for (i = 0; i < 8; i++)
    {
        I2C_SCL = 0;
        I2CDelay();
        I2C_SCL = 1;
        I2CDelay();
        dat <<= 1;
        if (I2C_SDA) dat |= 0x01;
    }
    I2C_SCL = 0;
    return dat;
}

void I2CAck(void)        // 主机应答（还要接着读）
{
    I2C_SCL = 0;
    I2C_SDA = 0;
    I2CDelay();
    I2C_SCL = 1;
    I2CDelay();
    I2C_SCL = 0;
    I2C_SDA = 1;
}

void I2CNotAck(void)     // 主机不应答（读完收工）
{
    I2C_SCL = 0;
    I2C_SDA = 1;
    I2CDelay();
    I2C_SCL = 1;
    I2CDelay();
    I2C_SCL = 0;
}

/* 写方向发一个字节并等应答。first=1 表示这是一次传输的第一个字节，先发起始；
   后面的字节（控制字节、DA 数据）在同一个传输里接着发，不再起始——再起始的话，
   PCF8591 会把下一个字节当成新的器件地址 */
void I2CWriteByte(unsigned char dat, unsigned char first)
{
    do
    {
        if (first) I2CStart();
        I2CSendByte(dat);
    } while (I2CWaitAck());
}

/* 读一路 AD：先写控制字节选通道 → 停止 → 再发起始转读方向。
   手册说读到的是“上一次转换的结果”，所以连读两个字节：第二个才是现在的电压 */
unsigned char PCF8591Read(unsigned char ch)
{
    unsigned char dat;

    I2CWriteByte(PCF8591_WRITE, 1);  // 起始 + 器件地址（写）
    I2CWriteByte(ch, 0);             // 控制字节：选通道（不自动增量、关 DA 输出）
    I2CStop();
    I2CWriteByte(PCF8591_READ, 1);   // 重新起始，转读方向
    dat = I2CReceiveByte();          // 这一个是上一次的结果（开机头一回是空的）
    I2CAck();                        // 主机应答：芯片开始新一次转换
    dat = I2CReceiveByte();          // 这一个就是刚才采下的当前电压
    I2CNotAck();
    I2CStop();
    return dat;
}

/* 把 0~255 送进 DA：AOUT 输出 dat/255 × 5V。控制字节的 bit6 要置 1（允许模拟输出） */
void PCF8591Write(unsigned char dat)
{
    I2CWriteByte(PCF8591_WRITE, 1);  // 起始 + 器件地址（写）
    I2CWriteByte(0x40, 0);           // 控制字节：bit6=1 允许模拟输出
    I2CWriteByte(dat, 0);            // DA 数据
    I2CStop();
}

/* ── LCD1602（应用板 1602 座：D0~D7=P1、RS=P2.0、RW=P2.1、E=P2.2）──────────*/

sbit LCD_RS = P2^0;
sbit LCD_RW = P2^1;
sbit LCD_E  = P2^2;
#define LCD_DATA P1

void LcdCmd(unsigned char cmd)
{
    LCD_RS = 0;
    LCD_RW = 0;
    LCD_DATA = cmd;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
    delay_ms(2);
}

void LcdDat(unsigned char dat)
{
    LCD_RS = 1;
    LCD_RW = 0;
    LCD_DATA = dat;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
    delay_ms(2);
}

void LcdInit(void)
{
    delay_ms(20);
    LcdCmd(0x38);
    LcdCmd(0x0C);
    LcdCmd(0x06);
    LcdCmd(0x01);
    delay_ms(2);
}

void LcdStr(unsigned char addr, unsigned char code *s)
{
    LcdCmd(addr);
    while (*s) LcdDat(*s++);
}

void LcdNum3(unsigned char n)     // 三位数一位一位显示（补零）
{
    LcdDat('0' + n / 100);
    LcdDat('0' + n / 10 % 10);
    LcdDat('0' + n % 10);
}
`;

const AD_MAIN = `
void main(void)
{
    unsigned char p, t, l;

    LcdInit();
    while (1)
    {
        p = PCF8591Read(0);    // AIN0 ← 电位器：改不了真件，在仿真里拖 R602 的滑块
        t = PCF8591Read(1);    // AIN1 ← 热敏电阻：改 R603 的温度参数，读数跟着变
        l = PCF8591Read(2);    // AIN2 ← 光敏电阻：改 R605 的亮度参数，读数跟着变
        LcdCmd(0x80);          // 第一行行首
        LcdDat('P'); LcdDat(':');
        LcdNum3(p);
        LcdDat(' ');
        LcdDat('T'); LcdDat(':');
        LcdNum3(t);
        LcdCmd(0xC0);          // 第二行行首
        LcdDat('L'); LcdDat(':');
        LcdNum3(l);
        delay_ms(500);
    }
}
`;

const DA_MAIN = `
/* 呼吸灯：DA 值从小到大再从大到小来回扫，AOUT 电压跟着爬。
   仿真里的 LED 只有亮 / 灭两档，所以看到的是「亮 — 灭」的节奏：
   DA 值过半（约 128）灯就亮，不到一半就灭。
   烧进真板，LED 的电流跟着电压连续变，看到的是真正的由暗渐亮 */
void main(void)
{
    unsigned char da = 0;
    bit up = 1;

    while (1)
    {
        PCF8591Write(da);
        if (up)
        {
            da += 5;
            if (da >= 250) up = 0;
        }
        else
        {
            da -= 5;
            if (da <= 5) up = 1;
        }
        delay_ms(5);
    }
}
`;

export const CHIP_PCF8591_EXAMPLES: Example[] = [
  {
    id: 'pcf8591-ad',
    name: 'PCF8591 三路 AD（电位器/热敏/光敏）',
    appBoard: true,
    boardPrep: '要用应用板（叠在基础板上）。PCF8591、电位器、热敏、光敏都是应用板上现成的，不用接线',
    desc: '轮流读 AIN0（电位器）、AIN1（热敏）、AIN2（光敏）三路，显示在 1602 上。拖电位器滑块，或改热敏、光敏的参数，读数会跟着变。这是 AD 转换的例子。',
    project: {
      name: 'PCF8591 三路 AD',
      clockHz: CLOCK,
      model: 'small',
      circuit: appBoardAdcCircuit(false),
      source: withDelay(`// 50 章：PCF8591 的读写。三路模拟输入轮流采，显示在 1602 上
${DELAY}
${I2C_PCF_DRIVER}
${AD_MAIN}
`),
    },
  },
  {
    id: 'pcf8591-da',
    name: 'PCF8591 DA 呼吸灯',
    appBoard: true,
    boardPrep: '要用应用板（叠在基础板上）。PCF8591 和 DA 呼吸灯（R601、D601）都是应用板上现成的，不用接线',
    desc: 'DA 值在 0 和 255 之间来回扫，AOUT 跟着变，D601 亮灭交替。仿真里灯只有亮、灭两档，看到的是节奏。烧进真板是由暗渐亮的呼吸灯。这是 DA 转换的例子。',
    project: {
      name: 'PCF8591 DA 呼吸灯',
      clockHz: CLOCK,
      model: 'small',
      circuit: appBoardAdcCircuit(true),
      source: withDelay(`// 50 章：DA 输出。往 AOUT 送 0~255 的电压，做呼吸灯
${DELAY}
${I2C_PCF_DRIVER}
${DA_MAIN}
`),
    },
  },
];
