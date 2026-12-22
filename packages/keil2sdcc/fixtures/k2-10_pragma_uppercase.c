/* #pragma + 大写文件名 include（课本工程文件开头常见这几行，自写非原文）
 * 覆盖写法：#pragma SRC、#pragma OT(6, SPEED)、#pragma SMALL、
 *           #include <REG52.H>、#include <INTRINS.H>
 * Keil 的 #pragma 是给 Keil 编译器看的，SDCC 用不上，转换器把整行注释掉。
 */
#pragma SRC
#pragma OT(6, SPEED)
#pragma SMALL
#include <REG52.H>
#include <INTRINS.H>

typedef unsigned char u8;

u8 code tab[4] = {0xfe, 0xfd, 0xfb, 0xf7};

void delay(u8 a)
{
    while (--a) {
        _nop_();
    }
}

void main(void)
{
    u8 i;
    while (1) {
        for (i = 0; i < 4; i++) {
            P1 = tab[i];
            delay(200);
        }
    }
}
