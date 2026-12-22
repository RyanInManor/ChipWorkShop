/* 74HC138 译码器选位的动态数码管：sbit 控制三条选位线（普中开发板例程风格，自写非原文）
 * 覆盖写法：sbit LSA = P2^2; sbit LSB = P2^3; sbit LSC = P2^4;
 * 对应的位地址分别是 P2(0xA0)+2/3/4 → 0xA2/0xA3/0xA4
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

/* 共阳段码表（小写十六进制写法，课本也常见） */
u8 code smgduan[17] = {0xc0, 0xf9, 0xa4, 0xb0, 0x99, 0x92, 0x82, 0xf8,
                       0x80, 0x90, 0x88, 0x83, 0xc6, 0xa1, 0x86, 0x8e, 0xbf};

sbit LSA = P2^2;
sbit LSB = P2^3;
sbit LSC = P2^4;

/* 译码器输入 0~7：按位拆给 LSA/LSB/LSC */
u8 code wei[8] = {0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07};

void delayUs(u8 n)
{
    while (--n) { }
}

void main()
{
    u8 i;
    LSA = 0;
    LSB = 0;
    LSC = 0;
    while (1) {
        for (i = 0; i < 8; i++) {
            P0 = 0x00;              /* 先消隐再换位 */
            LSA = wei[i] & 0x01;
            LSB = (u8)((wei[i] >> 1) & 0x01);
            LSC = (u8)((wei[i] >> 2) & 0x01);
            P0 = smgduan[i + 1];
            delayUs(150);
        }
    }
}
