/* 4×4 矩阵键盘：全局键值 + switch (Key_value) + case (0x07): 写法（课本例程风格，自写非原文）
 * 覆盖写法：u8 KeyValue;、switch (Key_value)、case (0x07): KeyValue = 1; break;
 * 行线接 P1 高四位（送 0 扫描），列线接 P1 低四位（读回键码）
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

u8 code smgduan[17] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07,
                       0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71, 0x00};

sbit KEY1 = P3^1;   /* 独立按键另占一个引脚 */

/* 全局键值：1~16，0 表示没有按键 */
u8 KeyValue = 0;

void Delay10Ms(void)
{
    u8 i, j;
    for (i = 0; i < 100; i++) {
        for (j = 0; j < 90; j++) { }
    }
}

/* 逐列送低电平，读回行线：0x07/0x0b/0x0d/0x0e 对应第 1~4 行 */
u8 MatrixKeyScan(void)
{
    u8 Key_value = 0;
    u8 i;
    u8 code scanLine[4] = {0x7f, 0xbf, 0xdf, 0xef};

    for (i = 0; i < 4; i++) {
        P1 = scanLine[i];
        Key_value = P1 & 0x0f;
        if (Key_value != 0x0f) {
            Delay10Ms();                    /* 消抖 */
            Key_value = P1 & 0x0f;
            if (Key_value != 0x0f) {
                switch (Key_value) {
                    case (0x07): KeyValue = 1; break;
                    case (0x0b): KeyValue = 2; break;
                    case (0x0d): KeyValue = 3; break;
                    case (0x0e): KeyValue = 4; break;
                }
                while ((P1 & 0x0f) != 0x0f) { }   /* 等待松手 */
                return (u8)(KeyValue + i * 4);
            }
        }
    }
    return 0;
}

void main(void)
{
    u8 key;
    P1 = 0xf0;
    while (1) {
        if (KEY1 == 0) {                /* 独立按键：清屏 */
            P0 = smgduan[16];
            while (KEY1 == 0) { }       /* 等待松手 */
        } else {
            key = MatrixKeyScan();
            if (key != 0) {
                P0 = smgduan[key];
            }
        }
    }
}
