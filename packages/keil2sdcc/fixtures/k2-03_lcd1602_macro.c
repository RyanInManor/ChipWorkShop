/* LCD1602：宏定义数据口 + 带参数宏（普中 lcd.h 单文件版风格，自写非原文）
 * 覆盖写法：
 *   #define LCD1602_DATAPINS P0
 *   #define LCD1602_E(x) { if (x) LCD1602_E_PIN = 1; else LCD1602_E_PIN = 0; }
 *   void LcdWriteData(uchar dat)   —— uchar 用 #define 定义
 *   文件头 #ifndef 保护、#define uint/#define uchar 简写
 */
#ifndef __K2_LCD1602_H__
#define __K2_LCD1602_H__

#include <reg52.h>

#ifndef uint
#define uint unsigned int
#endif
#ifndef uchar
#define uchar unsigned char
#endif

/* 数据口整口接 P0 */
#define LCD1602_DATAPINS P0

sbit LCD1602_RS = P2^6;
sbit LCD1602_RW = P2^5;
sbit LCD1602_E_PIN = P2^7;

/* 带参数的宏：拉高/拉低使能脚（课本 lcd.h 里就是这个摆法） */
#define LCD1602_E(x) { if (x) LCD1602_E_PIN = 1; else LCD1602_E_PIN = 0; }

void LcdWriteCom(uchar com);
void LcdWriteData(uchar dat);

void LcdDelay(uint n)
{
    uchar i;
    while (n--) {
        for (i = 0; i < 100; i++) { }
    }
}

/* 写命令 */
void LcdWriteCom(uchar com)
{
    LCD1602_RS = 0;
    LCD1602_RW = 0;
    LCD1602_DATAPINS = com;
    LcdDelay(1);
    LCD1602_E(1);
    LCD1602_E(0);
}

/* 写一个字符 */
void LcdWriteData(uchar dat)
{
    LCD1602_RS = 1;
    LCD1602_RW = 0;
    LCD1602_DATAPINS = dat;
    LcdDelay(1);
    LCD1602_E(1);
    LCD1602_E(0);
}

void LcdInit(void)
{
    LcdDelay(15);
    LcdWriteCom(0x38);
    LcdWriteCom(0x0c);
    LcdWriteCom(0x06);
    LcdWriteCom(0x01);
    LcdDelay(2);
}

void main(void)
{
    uchar i;
    LcdInit();
    LcdWriteCom(0x80);
    for (i = 0; i < 5; i++) {
        LcdWriteData('A' + i);
    }
    while (1) { }
}

#endif /* __K2_LCD1602_H__ */
