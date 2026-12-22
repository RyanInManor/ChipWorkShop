/**
 * 例程：4×4 矩阵键盘（木西 MX-MCS51-JCB 教材板的板载键盘座）。
 * 接线照 work\BOARD\muxi-spec.md（主会话对过课件原图）：
 *  - 板上键盘的 8 根线接 P2：一组 P2.7~P2.4 由程序逐根拉低，另一组 P2.0~P2.3 由程序读入
 *    （照课件「一组输出扫描、一组读入」的做法）。元件上标 c1~c4 的 4 根线接 P2.7~P2.4、
 *    标 r1~r4 的 4 根线接 P2.0~P2.3——这是走线定了的（见下），键值和真板上一样是程序定的
 *    （沿用 1 2 3 A / 4 5 6 B / 7 8 9 C / * 0 # D 的 KEY_MAP）。
 *  - 键值显示在板载数码管最右一位（位 4 = P0.0，送 P0=0xFE 选通、P1 送段码）。
 *  - 数码管块和 seg4 例程共用（seg4.ts 的 muxiSeg4：驱动 + 灯 + SW1 + DS1），
 *    用显示器件时拨码开关 SW1 全拨 OFF（灯的回路断开，电流全给段）。
 *
 * 走线（拿 app/tests 的走线体检量过，8 根 P2 线彼此、和公共块、和 P0 都不交叉）：
 *  P0 和 P2 都在单片机右边缘，P2 的 8 根线从单片机下面绕：
 *   - P0 的竖道挪到 x 1328~1364、横道挪到 y 902~938（muxiSeg4 的 opts）；
 *   - 键盘 KP1 放 (760, 630)，不翻面（翻面键帽上的字是镜像的）：行脚 r1~r4 在左边缘、列脚 c1~c4 在右边缘
 *     （2026-12-18 起数码管 DS1 改成正着放、宽 160，右边到 x 672，键盘往右挪到 760 给它让出拐弯的地方）；
 *   - P2 的 8 根线：引脚往右进竖道 x 1232~1316（P2.7 用 1232 … P2.0 用 1316，每根隔 12），
 *     下到横道 y 806~890（上面四根 806~842、下面四根 854~890）再往左走；
 *   - 接右边缘的 4 根（c1~c4 ← P2.7~P2.4）用上面四条横道，在键盘右边拐上去进脚：
 *     离键盘最近的竖道给 c4（P2.4）、最远的给 c1（P2.7），拐点 x：c1=968、c2=954、c3=940、c4=926；
 *   - 接左边缘的 4 根（r1~r4 ← P2.0~P2.3）用下面四条横道，从键盘底下穿过去、在键盘左边拐上去进脚：
 *     最左的竖道给 r1（P2.0）、最近的给 r4（P2.3），拐点 x：r1=710、r2=724、r3=738、r4=752。
 */
import type { CircuitDoc } from '@sncc/circuit';
import type { Example } from './types';
import { CircuitBuilder } from './build';
import { CLOCK, DELAY, withDelay } from './shared';
import { muxiMcu } from './muxi';
import { muxiSeg4 } from './seg4';

/** 键盘左上角。行脚在左边缘 x=760、列脚在右边缘 x=910，行/列脚 y = 645/670/695/720 */
const KP_X = 760;
const KP_Y = 630;

function keypadCircuit(): CircuitDoc {
  const b = new CircuitBuilder();
  const u = muxiMcu(b);
  // 数码管块：P0 的竖道 / 横道挪开，把 x 1232~1316 / y 806~890 让给 P2 的 8 根线
  muxiSeg4(b, u, { laneX0: 1328, laneY0: 902 });

  // 键盘不翻面：翻过来键帽上的字是镜像的（主会话 12-17 看截图发现的），学生看着别扭。
  // 不翻面时行脚在左、列脚在右，而 8 根 P2 线是从右边过来的：右边那组只能接「里面四根」= P2.7~P2.4，
  // 左边那组接「外面四根」= P2.0~P2.3。所以是列线 c1~c4 被程序逐根拉低、行线 r1~r4 被读入（代码照这个写）。
  const kp = b.add('keypad4x4', KP_X, KP_Y, undefined, 'KP1');

  // 列线（程序逐根拉低）：c1 ← P2.7 … c4 ← P2.4。竖道越靠左（离单片机近）的接越靠上的列脚，
  // 横道越靠上的接越靠上的列脚；拐上去的位置：最上面的列（c1）离键盘最远。
  for (let i = 0; i < 4; i++) {
    const bit = 7 - i; // c1 ← P2.7、c2 ← P2.6、c3 ← P2.5、c4 ← P2.4
    const laneX = 1232 + 12 * i; // P2.7 用 1232 … P2.4 用 1268
    const laneY = 806 + 12 * i; // c1 的横道最靠上（806）… c4 最靠下（842）
    const turnX = 968 - 14 * i; // c1 离键盘最远（968）… c4 最近（926）
    const pin = `c${i + 1}`;
    const py = b.pin(u, `P2${bit}`).y;
    const ty = b.pin(kp, pin).y;
    b.wireVia(u, `P2${bit}`, kp, pin, [
      [laneX, py],
      [laneX, laneY],
      [turnX, laneY],
      [turnX, ty],
    ]);
  }

  // 行线（程序读入）：r1 ← P2.0 … r4 ← P2.3。横道在列线下面四条（r1 最靠下 890 … r4 最靠上 854），
  // 从键盘底下穿过去，在键盘左边拐上去：最左的拐点给 r1（它的竖道最长）。
  for (let i = 0; i < 4; i++) {
    const bit = i; // r1 ← P2.0、r2 ← P2.1、r3 ← P2.2、r4 ← P2.3
    const laneX = 1316 - 12 * i; // P2.0 用 1316 … P2.3 用 1280
    const laneY = 890 - 12 * i; // r1 的横道最靠下（890）… r4 最靠上（854）
    const turnX = 710 + 14 * i; // r1 离键盘最远（710）… r4 最近（752）
    const pin = `r${i + 1}`;
    const py = b.pin(u, `P2${bit}`).y;
    const ty = b.pin(kp, pin).y;
    b.wireVia(u, `P2${bit}`, kp, pin, [
      [laneX, py],
      [laneX, laneY],
      [turnX, laneY],
      [turnX, ty],
    ]);
  }

  return b.doc();
}

export const KEYPAD_EXAMPLE: Example = {
  id: 'keypad',
  name: '4×4 矩阵键盘',
  desc: '板载 4×4 矩阵键盘接 P2。程序把 P2.7~P2.4 拉低，图上标 c1~c4。再读 P2.0~P2.3，图上标 r1~r4。哪根变 0，键就在交叉点上。键值显示在数码管最右一位。0~9、A~D，* 和 # 显示 -，松手后保持。上真板前把 SW1 全拨 OFF。',
  boardPrep: '板上拨码开关 SW1 全部拨到 OFF，不然灯和数码管分电流，两边都变暗。',
  project: {
    name: '矩阵键盘',
    clockHz: CLOCK,
    model: 'small',
    circuit: keypadCircuit(),
    source: withDelay(`#include <reg52.h>      // 寄存器名字（P0、P1、P2 这些）都在这里

/* ── 为什么 16 个键只要 8 根线？──────────────────────────
   16 个键排成 4×4 的方阵：每根行线和每根列线的交叉点上放一个键，
   按下就把「这一行」和「这一列」接通（相当于一根导线）。
   单片机把行线一根一根拉低（别的行保持高），再去读列线：
   哪根列线变成了 0，按键就在「被拉低的那一行 × 变 0 的那一列」上。
   于是 4 根行线 + 4 根列线 = 8 根口线就能认出 16 个键；
   要是一个键独占一根线，16 个键就得占 16 根。 ────────────*/

// 本例接线：标 c1~c4 的 4 根线接 P2.7~P2.4（程序逐根拉低），标 r1~r4 的 4 根线接 P2.0~P2.3（程序读入）。
// 所以「拉低 c1」是给 P2.7 送 0，「拉低 c2」是给 P2.6 送 0……
// 读键看低 4 位：0x01 = r1、0x02 = r2、0x04 = r3、0x08 = r4
unsigned char code COL_LOW[4] = {0x7F, 0xBF, 0xDF, 0xEF};

// 16 个键的名字，排列和键盘上画的一样（第 row 行 × 第 col 列）
unsigned char code KEY_MAP[16] = {
    '1', '2', '3', 'A',
    '4', '5', '6', 'B',
    '7', '8', '9', 'C',
    '*', '0', '#', 'D'
};

// 共阴段码表：段脚 a b c d e f g dp 依次接 P1.0~P1.7（和灯共用一套驱动），给 1 亮。
// 最后一个 0x40 是「-」（只有中间那横 g 段亮），给 * 和 # 用
unsigned char code SEG_TAB[15] = {
    0x3F, 0x06, 0x5B, 0x4F, 0x66,      // 0 1 2 3 4
    0x6D, 0x7D, 0x07, 0x7F, 0x6F,      // 5 6 7 8 9
    0x77, 0x7C, 0x39, 0x5E, 0x40       // A B C D 和 "-"
};

${DELAY}

// 把键名换成段码
unsigned char key_seg(unsigned char c)
{
    if (c >= '0' && c <= '9')
        return SEG_TAB[c - '0'];        // 数字 0~9
    if (c >= 'A' && c <= 'D')
        return SEG_TAB[10 + c - 'A'];   // 字母 A~D
    return SEG_TAB[14];                 // '*' 和 '#' 一位数码管画不出来，统一显示 "-"
}

void main(void)
{
    unsigned char row, col, k;

    P1 = 0x00;      // 开机先把段全关（板载数码管的段和灯共用 P1 的驱动）
    P0 = 0xFF;      // 四位都不选通：没按过键时数码管是灭的

    while (1)
    {
        for (col = 0; col < 4; col++)
        {
            P2 = COL_LOW[col];                  // 轮到这一列：把它拉低；行线保持 1，准备当输入读
            if ((P2 & 0x0F) != 0x0F)            // 低 4 位是行线：哪位变 0 = 有键把这一列接到了那行
            {
                delay_ms(10);                   // 去抖：触点刚闭合时会抖动 5~10ms，等它稳下来
                P2 = COL_LOW[col];
                if ((P2 & 0x0F) != 0x0F)        // 稳了以后还是 0，才算真的有键
                {
                    for (row = 0; row < 4; row++)
                        if ((P2 & (1 << row)) == 0)  // 0x01=r1、0x02=r2、0x04=r3、0x08=r4
                            break;
                    k = row * 4 + col;          // 第 row 行 × 第 col 列 → 键名表里的位置
                    P1 = key_seg(KEY_MAP[k]);   // 段码送上段线
                    P0 = 0xFE;                  // 只选通最右一位（位 4 = P0.0），键值显示在这里
                    while ((P2 & 0x0F) != 0x0F) // 等松手：不然按住的那段时间会被反复当成新按键
                        ;
                }
            }
        }
    }
}
`),
  },
};
