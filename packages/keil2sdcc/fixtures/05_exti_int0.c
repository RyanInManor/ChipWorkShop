/* 外部中断 0（interrupt 0）：按键接 INT0（P3.2），下降沿触发
 * 中断里翻转 P1.0 上的 LED
 */
#include <reg52.h>

sbit led = P1^0;

/* 外部中断 0：中断号 0。写成两行是故意的——课本里也常这么换行 */
void int0ISR(void)
  interrupt 0
{
    led = !led;
}

void main(void)
{
    IT0 = 1;    /* 下降沿触发（TCON 里的 IT0 位） */
    EX0 = 1;    /* 允许外部中断 0 */
    EA = 1;     /* 开总中断 */

    led = 0;
    while (1) {
        /* 什么都不用做，等中断来 */
    }
}
