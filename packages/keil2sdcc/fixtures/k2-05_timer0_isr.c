/* 定时器 0 中断：空括号中断函数（课本/例程最常见写法，自写非原文）
 * 覆盖写法：void Timer0Routine() interrupt 1 —— 函数名后面是 ()，
 * interrupt 1 要变成 SDCC 的 __interrupt(1)，空括号也要补成 (void)。
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

sbit LED = P1^0;

void Timer0Init(void)
{
    TMOD = 0x01;                    /* 定时器 0 方式 1（16 位） */
    TH0 = (65536 - 50000) / 256;    /* 50ms @12MHz */
    TL0 = (65536 - 50000) % 256;
    ET0 = 1;
    EA = 1;
    TR0 = 1;
}

void Timer0Routine() interrupt 1
{
    static u16 count;
    TH0 = (65536 - 50000) / 256;
    TL0 = (65536 - 50000) % 256;
    count++;
    if (count >= 20) {              /* 累计 20 次 = 1 秒 */
        count = 0;
        LED = ~LED;
    }
}

void main(void)
{
    Timer0Init();
    while (1) { }
}
