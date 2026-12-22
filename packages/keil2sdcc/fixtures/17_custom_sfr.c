/* 自定义 SFR / sfr16 / _at_ / #pragma：演示存储类之外的 Keil 语法
 * （实际芯片上这些地址对应什么外设看芯片手册，这里只证明写法能转换、能编译）
 */
#include <reg51.h>

/* 用户自己声明 SFR（Keil 写法） */
sfr myPort = 0x90;
sfr pageReg = 0xA0;

/* 16 位 SFR：低字节在 0xCC（和 Keil 一样是“低位在前”） */
sfr16 t2counter = 0xCC;

/* 固定地址变量（_at_）：跟分号的一种 */
unsigned char pageFlag _at_ 0x30;

/* _at_ + 初始化的一种（Keil 允许带初值） */
unsigned char bootCount _at_ 0x31;

/* sbit 引用自定义 SFR */
sbit myEnable = myPort^7;

#pragma SMALL          /* Keil 的编译控制 pragma，SDCC 不需要 */

void main(void)
{
    pageFlag = 1;
    bootCount = 1;
    myEnable = 0;
    pageReg = 0x55;
    myPort = pageReg + bootCount;
    t2counter = 0x1234;            /* 16 位 SFR 一次写进去 */
    {
        unsigned int t = t2counter;
        P0 = (unsigned char)(t & 0xFF);
    }
    while (1) { }
}
