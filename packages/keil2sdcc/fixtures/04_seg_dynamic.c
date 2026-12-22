/* 数码管动态扫描：定时器中断（interrupt 1 using 1）+ code 表 + sbit 位选
 * 定时器 0 每 1ms 进一次中断，轮流点亮两位数码管
 */
#include <reg52.h>

unsigned char code segTable[10] = {
    0xC0, 0xF9, 0xA4, 0xB0, 0x99, 0x92, 0x82, 0xF8, 0x80, 0x90
};

sbit sel1 = P2^0;    /* 十位位选 */
sbit sel2 = P2^1;    /* 个位位选 */

volatile unsigned char dispTen = 2;   /* 要显示的十位 */
volatile unsigned char dispOne = 7;   /* 要显示的个位 */

/* 定时器 0 中断：中断号 1，用第 1 组寄存器（Keil 写法） */
void timer0ISR(void) interrupt 1 using 1
{
    static unsigned char phase = 0;
    TH0 = 0xFC;          /* 重装初值，约 1ms @11.0592MHz */
    TL0 = 0x66;
    if (phase == 0) {
        sel1 = 1; sel2 = 0;
        P0 = segTable[dispTen];
        phase = 1;
    } else {
        sel1 = 0; sel2 = 1;
        P0 = segTable[dispOne];
        phase = 0;
    }
}

void main(void)
{
    TMOD = 0x01;         /* 定时器 0 方式 1 */
    TH0 = 0xFC;
    TL0 = 0x66;
    ET0 = 1;             /* 允许定时器 0 中断 */
    EA = 1;              /* 开总中断 */
    TR0 = 1;             /* 启动定时器 */

    while (1) {
        /* 主循环里改变要显示的数，演示中断和主程序共用变量 */
        dispOne++;
        if (dispOne > 9) {
            dispOne = 0;
            dispTen++;
            if (dispTen > 9) dispTen = 0;
        }
        {
            unsigned int i;
            for (i = 0; i < 20000; i++) { /* 慢一点，肉眼可见 */ }
        }
    }
}
