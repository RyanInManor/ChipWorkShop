/* 按键控制 LED：sbit 声明 + 按键消抖 + bit 类型变量
 * 用 at89x52.h 演示 P1_0 / P3_2 这种引脚名（名字和 Keil 的 at89x 头一致）
 */
#include <at89x52.h>

sbit LED2 = P1^1;   /* 又一个 sbit：基址 P1 + 位 1 = 0x91 */

/* 软件消抖延时 */
void delay10ms(void)
{
    unsigned int i;
    for (i = 0; i < 1200; i++) {
        /* 空循环 */
    }
}

void main(void)
{
    bit ledState = 0;      /* bit 类型：SDCC 里转成 __bit */
    unsigned char lastKey = 1;

    P1_0 = 0;              /* at89x52.h 自带 P1_0 这些引脚名 */
    LED2 = 0;

    while (1) {
        unsigned char key = P3_2;   /* 独立按键接 P3.2，按下为 0 */
        if (key == 0 && lastKey == 1) {
            delay10ms();            /* 消抖 */
            if (P3_2 == 0) {
                ledState = !ledState;
                P1_0 = ledState;
                LED2 = ledState;
                while (P3_2 == 0) { /* 等待松开 */ }
            }
        }
        lastKey = key;
    }
}
