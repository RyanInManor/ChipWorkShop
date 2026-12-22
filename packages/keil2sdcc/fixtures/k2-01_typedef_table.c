/* 数码管段码表：typedef 简写 + code 表（课本第 4 章例题常见风格，自写非原文）
 * 覆盖写法：typedef unsigned char u8; typedef unsigned int u16; u8 code smgduan[17] = {0xc0, ...};
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

/* 0~F 加上“全灭”，共阴段码表（17 个元素） */
u8 code smgduan[17] = {0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07,
                       0x7f, 0x6f, 0x77, 0x7c, 0x39, 0x5e, 0x79, 0x71, 0x00};

sbit LED = P1^0;

void delay(u16 t)
{
    u8 i;
    while (t--) {
        for (i = 0; i < 120; i++) { }
    }
}

void main()
{
    u8 i;
    while (1) {
        for (i = 0; i < 17; i++) {
            P0 = smgduan[i];    /* 段码送到 P0 */
            LED = ~LED;         /* 顺带让灯闪 */
            delay(200);
        }
    }
}
