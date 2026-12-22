/* TX-1C 风格：REGX52.H + dula/wela 锁存器 + delay(uint z) 双重 for（自写非原文）
 * 覆盖写法：#include <REGX52.H>（STC 板子常用的头文件名，Keil 里大写）、
 *           sbit dula = P2^6; sbit wela = P2^7;、uchar/uint 宏简写、
 *           void delay(uint z) { uint x, y; for (x = z; x > 0; x--) for (y = 110; y > 0; y--); }
 */
#include <REGX52.H>

#define uint unsigned int
#define uchar unsigned char

sbit dula = P2^6;   /* 段选锁存器允许端 */
sbit wela = P2^7;   /* 位选锁存器允许端 */

uchar code table[] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07,
                      0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71};

void delay(uint z)
{
    uint x, y;
    for (x = z; x > 0; x--) {
        for (y = 110; y > 0; y--);
    }
}

void main(void)
{
    uchar num;
    dula = 0;
    wela = 0;
    while (1) {
        for (num = 0; num < 6; num++) {
            P0 = (uchar)(0xdf >> num);   /* 位选：从最左一位开始挪 */
            wela = 1;
            wela = 0;
            P0 = table[num + 1];         /* 段选：数字 1~6 */
            dula = 1;
            dula = 0;
            delay(1);
        }
    }
}
