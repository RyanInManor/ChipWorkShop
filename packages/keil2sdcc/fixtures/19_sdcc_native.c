/* 纯 SDCC 写法的源码（已经是 SDCC 风格）：转换器必须原样返回、直接编译
 * 学生从 SDCC 教程抄来的代码不该被“转换”动过
 */
#include <reg52.h>

__sfr __at (0x80) myP0;
__sbit __at (0x90) myLed;
__sbit __at (0x91) myLed2;

volatile unsigned char counter = 0;

void timer0ISR(void) __interrupt(1) __using(1)
{
    TH0 = 0xFC;
    TL0 = 0x66;
    counter++;
}

void main(void)
{
    unsigned char __code pattern[4] = { 0xAA, 0x55, 0xF0, 0x0F };
    TMOD = 0x01;
    TH0 = 0xFC;
    TL0 = 0x66;
    ET0 = 1;
    EA = 1;
    TR0 = 1;

    while (1) {
        myP0 = pattern[counter & 3];
        myLed = (counter & 0x10) ? 1 : 0;
        myLed2 = !myLed;
    }
}
