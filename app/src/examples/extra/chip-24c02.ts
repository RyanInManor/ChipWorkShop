/**
 * 例程：AT24C02 E2PROM（应用板课程 49 章「I2C 通信 + 24C02 的读写」，B 站 BV1otzYBSEBu P92~P94）。
 * 接线照 work/BOARD/B2/muxi-app-spec.md：SCL=P0.2、SDA=P0.3（各 10kΩ 上拉）、WP=VSS；
 * 电路图上 A2=VCC、A1/A0=VSS → 按数据手册器件地址是 1010 100 R/W，写 0xA8、读 0xA9
 * （仿真里实测：0xA8 应答、0xA4 不应答——0xA4 是 A2=0、A1=1、A0=0 那种接法的地址）。
 * ★课件代码写的是 0xA0/0xA1——那是三个地址脚全接地时的地址，和这张电路图对不上。
 *   元件按真芯片做（地址由 A0~A2 脚的电平决定），例程电路照电路图画（A2=VCC），
 *   代码里的地址写成有名字的常量 0xA8，并在注释里直说差别。
 */
import type { CircuitDoc, PartInst } from '@sncc/circuit';
import type { Example } from '../types';
import { CircuitBuilder } from '../build';
import { CLOCK, DELAY, mcu, withDelay } from '../shared';

/**
 * 应用板 I2C 显示例程的公共电路：单片机居中，LCD1602 在左（D0~D7=P1.0~P1.7、RS/RW/E=P2.0/1/2，
 * 板上 1602 座就是这么接的），AT24C02 在右（SCL=P0.2、SDA=P0.3 各带 10kΩ 上拉，A2=VCC、A0/A1/WP=VSS）。
 * eepromId 用来给 24C02 的元件定一个稳定的编号——它的「断电不丢」内容按编号缓存在元件模块里，
 * 两个例程要各有各的编号，不然会共用同一份内容。
 *
 * 摆法与走线（2026-12-19 重排，量着摆的，别凭感觉挪）：
 *  - 导线全部横平竖直（q29 斜段守卫）；每根从引脚出来先贴着引脚的行/列走正交段。
 *  - 上拉电阻区照 chip-pcf8591.ts 的同一条总线（R301 820,100 / R302 820,40），两个例程共用一套坐标。
 *  - 芯片左列的脚先横着出来再竖走；接 VCC 的符号摆在车道上方（线从下往上升进底边脚），
 *    接地的符号摆在车道下方（线从上往下降进顶边脚）——反着摆整段线会被符号自己的外框挡住点不到。
 *  - 走线体检的口径见 app/tests/wire-health.ts（每根线 60% 点得到、不穿非两端元件、异网不共线重叠）。
 */
function appBoardI2cCircuit(eepromId: string): CircuitDoc {
  const b = new CircuitBuilder();
  const u = mcu(b, 560, 140);
  // P1.0~P1.7 在左沿 (560,160..300)，P0 在右沿上方（P0.2=(700,200) SCL、P0.3=(700,220) SDA），
  // P2.0~P2.2 在右沿下方 ((700,320/340/360) = LCD 的 RS/RW/E)

  const lcd = b.add('lcd1602', 60, 260, undefined, 'LCD1'); // 16 个脚在底边 y=340
  const e2p = b.add('at24c02', 1000, 160, undefined, 'U301'); // 盒 1000-1100,160-256
  // 左列 a0(1000,172) a1(1000,191) a2(1000,210) gnd(1000,229)；右列 vcc(1100,172) wp(1100,191) scl(1100,210) sda(1100,229)

  // ── LCD 数据线 D0~D7 ← P1.0~P1.7：横着出去 → 竖车道（越靠上的线拐得越靠右）→ 数据电平带 →
  //    走到 d 脚正下方 → 从底下竖直进脚。8 根互不交叉。
  for (let i = 0; i < 8; i++) {
    const turnX = 520 - 12 * i;
    const busY = 460 + 12 * i;
    b.wireVia(u, `P1${i}`, lcd, `d${i}`, [
      [turnX, 160 + 20 * i],
      [turnX, busY],
      [142 + 12 * i, busY],
    ]);
  }

  // ── LCD 控制线：RS=P2.0、RW=P2.1、E=P2.2。各自先走一条竖车道（712/706/700，互不重叠），
  //    下到 570/582/594 三条横道往左，再从底下竖直进脚（E 的竖道要从 RS/RW 的横道底下穿过，交叉 2 处）
  b.wireVia(u, 'P20', lcd, 'rs', [
    [712, 320],
    [712, 570],
    [106, 570],
  ]);
  b.wireVia(u, 'P21', lcd, 'rw', [
    [706, 340],
    [706, 582],
    [118, 582],
  ]);
  b.wireVia(u, 'P22', lcd, 'e', [
    [700, 360],
    [700, 594],
    [130, 594],
  ]);

  // ── LCD 电源：VSS 接地（下面）、VDD 接 5V（上面，符号脚朝下）；V0 对比度悬空即可
  const gLcd = b.gndAt(70, 410);
  b.wire(lcd, 'vss', gLcd, 'gnd');
  // VDD 的 5V 从下面绕到左边（从引脚往上走会整段穿进液晶自己的外框，点中率不够）
  const vLcd = b.vccAt(40, 300);
  b.wireVia(lcd, 'vdd', vLcd, 'vcc', [
    [82, 356],
    [40, 356],
  ]);

  // ── I2C 总线：P0.2/P0.3 → 接线点 → 各带一只 10kΩ 上拉（P0 开漏，松手后靠上拉保持高）。
  //    上拉区和 PCF8591 例程（chip-pcf8591.ts）是同一条总线，坐标一模一样。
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

  // ── 总线下到芯片：SCL 走 x770 竖道 → y240 横道 → x1330 升上来从右边进 scl(1100,210)；
  //    SDA 先在接线点底下兜到 x830，走 y450 横道绕过芯片底下，x1370 升到 sda(1100,229) 的高度进脚
  b.wireVia(jScl, 'pin', e2p, 'scl', [
    [770, 200],
    [770, 240],
    [1330, 240],
    [1330, 210],
  ]);
  b.wireVia(jSda, 'pin', e2p, 'sda', [
    [780, 260],
    [830, 260],
    [830, 450],
    [1370, 450],
    [1370, 229],
  ]);

  // ── 24C02 的地址脚 / 写保护 / 电源：左列的脚先横出来再竖走；
  //    a2 的 VCC 摆在车道上方（线升进底边脚），其余地符号摆在车道下方（线降进顶边脚）
  b.wireVia(e2p, 'a0', b.gndAt(900, 300), 'gnd', [
    [900, 172],
    [900, 300],
  ]);
  b.wireVia(e2p, 'a1', b.gndAt(860, 350), 'gnd', [
    [880, 191],
    [880, 350],
  ]);
  b.wireVia(e2p, 'a2', b.vccAt(760, 170), 'vcc', [
    [760, 210],
    [760, 170],
  ]);
  b.wireVia(e2p, 'wp', b.gndAt(1200, 250), 'gnd', [
    [1200, 191],
    [1200, 250],
  ]);
  b.wireVia(e2p, 'vcc', b.vccAt(1120, 150), 'vcc', [
    [1120, 172],
    [1120, 150],
  ]);
  b.wireVia(e2p, 'gnd', b.gndAt(740, 290), 'gnd', [
    [740, 229],
    [740, 290],
  ]);

  const doc = b.doc();
  // 24C02 的内容按元件编号记住（断电不丢）。搭板工具自动编号两个例程会撞号，这里改成各自的稳定编号
  renamePartId(doc, e2p, eepromId);
  return doc;
}

/** 把某个元件的 id（和所有指向它的导线）改成新编号 */
function renamePartId(doc: CircuitDoc, part: PartInst, newId: string): void {
  const old = part.id;
  part.id = newId;
  for (const w of doc.wires) {
    if (w.a.part === old) w.a.part = newId;
    if (w.b.part === old) w.b.part = newId;
  }
}

/** 软件 I2C + 24C02 + LCD1602 的公共驱动（照课件 I2C.c 的函数名和写法） */
const I2C_24C02_DRIVER = `#include <reg52.h>

sbit I2C_SCL = P0^2;    // I2C 时钟线：应用板上 24C02（和 PCF8591）共用这条线
sbit I2C_SDA = P0^3;    // I2C 数据线

/* ── 器件地址：课件和电路图的两说 ────────────────────────
   24C02 的地址字节是 1010 A2 A1 A0 R/W。
   课件代码写的是 0xA0/0xA1——那是 A2、A1、A0 三个地址脚全部接地时的地址；
   这块应用板的电路图上 A2 接的是 VCC（A1、A0 接地），所以地址是 1010 100 R/W：
   写 0xA8、读 0xA9。（有些资料写 0xA4/0xA5，那是 A2=0、A1=1、A0=0 的接法算出来的，
   跟这张电路图对不上。）烧进真板如果读不到，把这两个数改回 0xA0 / 0xA1 再试——
   真板以实测为准。 ──*/
#define AT24C02_WRITE 0xA8
#define AT24C02_READ  0xA9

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
    I2C_SDA = 1;        // 松开总线，让从机说话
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
    I2C_SDA = 1;        // 松开总线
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
   后面的字节（单元地址、数据）在同一个传输里接着发，不再起始——再起始的话，
   从机会把下一个字节当成新的器件地址。
   24C02 写完以后要花约 5ms「写盘」，期间它不应答——这时重新发起始、把字节再发
   一遍，直到它应答为止（课本里的“应答轮询”） */
void I2CWriteByte(unsigned char dat, unsigned char first)
{
    do
    {
        if (first) I2CStart();
        I2CSendByte(dat);
    } while (I2CWaitAck());
}

/* 往一个单元写一个字节：起始 → 器件地址(写) → 单元地址 → 数据 → 停止。
   停止之后芯片自己花约 5ms 写盘，下次访问它会自动等到它空下来 */
void AT24C02Write(unsigned char addr, unsigned char dat)
{
    I2CWriteByte(AT24C02_WRITE, 1);  // 起始 + 器件地址（写）
    I2CWriteByte(addr, 0);           // 单元地址（同一个传输里，不再起始）
    I2CWriteByte(dat, 0);            // 数据
    I2CStop();
}

/* 读一个单元：先写方向定单元地址 → 重复起始转读方向 → 收一个字节（主机不应答）→ 停止 */
unsigned char AT24C02Read(unsigned char addr)
{
    unsigned char dat;
    I2CWriteByte(AT24C02_WRITE, 1);  // 起始 + 器件地址（写）
    I2CWriteByte(addr, 0);           // 单元地址
    I2CWriteByte(AT24C02_READ, 1);   // 重复起始，转读方向
    dat = I2CReceiveByte();
    I2CNotAck();
    I2CStop();
    return dat;
}

/* ── LCD1602（应用板 1602 座：D0~D7=P1、RS=P2.0、RW=P2.1、E=P2.2）──────────*/

sbit LCD_RS = P2^0;
sbit LCD_RW = P2^1;
sbit LCD_E  = P2^2;
#define LCD_DATA P1

void LcdCmd(unsigned char cmd)
{
    LCD_RS = 0;         // 命令
    LCD_RW = 0;
    LCD_DATA = cmd;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;          // 下降沿，LCD 锁存
    delay_ms(2);
}

void LcdDat(unsigned char dat)
{
    LCD_RS = 1;         // 数据（要显示的字符）
    LCD_RW = 0;
    LCD_DATA = dat;
    LCD_E = 1;
    delay_ms(2);
    LCD_E = 0;
    delay_ms(2);
}

void LcdInit(void)      // 手册的开机四连
{
    delay_ms(20);       // 上电先等 LCD 内部复位
    LcdCmd(0x38);       // 8 位数据线、两行、5×7 字模
    LcdCmd(0x0C);       // 开显示、不显示光标
    LcdCmd(0x06);       // 写一个字符地址自动 +1
    LcdCmd(0x01);       // 清屏
    delay_ms(2);
}

void LcdStr(unsigned char addr, unsigned char code *s)
{
    LcdCmd(addr);
    while (*s) LcdDat(*s++);
}
`;

/** 开机计数例程的 main：读出上次的次数、显示、加一存回去 */
const BOOT_MAIN = `
void main(void)
{
    unsigned char n;

    LcdInit();
    n = AT24C02Read(0);            // 开机先读出上一次存的次数
    if (n == 0xFF) n = 0;          // 新芯片擦除态是 FF：算第一次开机
    LcdStr(0x80, "AT24C02 OK");
    LcdStr(0xC0, "Boots:");
    LcdDat('0' + n / 100);         // 三位数一位一位显示
    LcdDat('0' + n / 10 % 10);
    LcdDat('0' + n % 10);
    n++;
    AT24C02Write(0, n);            // 存回去：下次开机数字加一
    while (1);
}
`;

/** 报警阈值例程的 main：阈值存在 E2PROM 里，按 S17 加一，掉电重跑还在 */
const LIMIT_MAIN = `
sbit KEY_S17 = P3^2;     // 基础板上的独立按键 S17（按下 = 0）

void LcdLimit(unsigned char limit)
{
    LcdStr(0xC0, "Limit:");
    LcdDat('0' + limit / 100);
    LcdDat('0' + limit / 10 % 10);
    LcdDat('0' + limit % 10);
}

void main(void)
{
    unsigned char limit;

    LcdInit();
    limit = AT24C02Read(0x10);       // 上电读出存在 E2PROM 里的阈值
    if (limit == 0xFF) limit = 100;  // 新芯片第一次用：给默认值 100
    LcdStr(0x80, "Alarm Limit");
    LcdLimit(limit);
    while (1)
    {
        if (KEY_S17 == 0)            // 按一下 S17：阈值加一，立刻写进 24C02
        {
            delay_ms(10);            // 消抖
            if (KEY_S17 == 0)
            {
                limit++;
                LcdLimit(limit);
                AT24C02Write(0x10, limit);   // 存进去，断电（重跑）也不丢
                while (KEY_S17 == 0);        // 等松手
            }
        }
        delay_ms(10);
    }
}
`;

/**
 * 给「at24c02-limit」的电路补一颗基础板按键 S17（P3.2，按下接地）。
 * ★这里不能再让搭板工具接着编号：新建的 builder 计数器从 0 起算，放出来的元件会拿到
 * p1/p2 —— 和主板的单片机（p1）、液晶（p2）撞号，引擎按编号建设备时两颗芯片只剩一颗，
 * 程序跑起来液晶全白（2026-12-19 端到端抓到）。摆进去立刻改成自己的编号。
 * 摆位：按键摆在画布下方（数据电平带 y460~544、控制线横道 y570~594 都从它上面过，交叉不相连），
 * 引线沿 x=540 的空档（数据车道最右 520、单片机左缘 560 之间的走廊）上去接 P3.2(560,360)。
 */
function withS17(doc: CircuitDoc): CircuitDoc {
  const b = new CircuitBuilder();
  b.parts = doc.parts;
  b.wires = doc.wires;
  const u = doc.parts.find((p) => p.type === 'stc89c52rc')!;
  const btn = b.place('button', '3', 540, 620, undefined, 'S17'); // 引脚 3 (540,620)
  btn.id = 'at24-limit-s17';
  b.wireVia(btn, '3', u, 'P32', [[540, 360]]);
  const g = b.gndAt(480, 680); // 地符号在按键 2 脚 (480,640) 正下方，线竖直降进顶边脚
  g.id = 'at24-limit-s17-gnd';
  b.wire(btn, '2', g, 'gnd');
  return b.doc();
}

export const CHIP_24C02_EXAMPLES: Example[] = [
  {
    id: 'at24c02-rw',
    name: 'AT24C02 读写（开机计数）',
    appBoard: true,
    boardPrep: '要用应用板（叠在基础板上）。24C02 和 1602 座都是应用板上现成的，不用接线',
    desc: '开机从 24C02 读出「开机次数」，显示在 1602 上，再把次数加一存回去。点「重新开始」再跑一遍，数字会加一。断电也不丢。这是 I2C 通信的例子。',
    project: {
      name: 'AT24C02 读写',
      clockHz: CLOCK,
      model: 'small',
      circuit: appBoardI2cCircuit('at24-rw-u301'),
      source: withDelay(`// 49 章：I2C 通信 + AT24C02 的读写。开机次数存 E2PROM，重跑一遍就加一
${DELAY}
${I2C_24C02_DRIVER}
${BOOT_MAIN}
`),
    },
  },
  {
    id: 'at24c02-limit',
    name: 'AT24C02 存设定值（报警阈值）',
    appBoard: true,
    boardPrep: '要用应用板（叠在基础板上）。24C02 和 1602 座是应用板上现成的；S17 按键在基础板上',
    desc: '报警阈值存在 24C02 的 0x10 单元。上电先读出来显示。按一下基础板的 S17，阈值加一并存回去。点「重新开始」再跑，改过的阈值还在。',
    project: {
      name: 'AT24C02 存设定值',
      clockHz: CLOCK,
      model: 'small',
      circuit: withS17(appBoardI2cCircuit('at24-limit-u301')),
      source: withDelay(`// 49 章：把设定值（比如温度报警阈值）存进 24C02，掉电重跑还在
${DELAY}
${I2C_24C02_DRIVER}
${LIMIT_MAIN}
`),
    },
  },
];
