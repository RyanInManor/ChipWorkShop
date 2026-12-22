/* 8×8 点阵取模表 + 函数指针表（Keil 把 code 写在括号里的写法，自写非原文）
 * 覆盖写法：u8 code face[8]、u8 idata work[8]、数组作参数、
 *           void (code *frameTab[2])(void) = {...}
 * SDCC 不认「(code *frameTab)」这种括号里的摆法，转换器把它挪到 * 的后面：
 * void (* __code frameTab[2])(void)，含义不变（指针本体放在程序区）。
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

u8 code face0[8] = {0x18, 0x3c, 0x7e, 0xff, 0xff, 0x7e, 0x3c, 0x18};
u8 code face1[8] = {0x81, 0xc3, 0xe7, 0xff, 0xff, 0xe7, 0xc3, 0x81};
u8 idata work[8];

void copyFrame(const u8 *src, u8 *dst)
{
    u8 i;
    for (i = 0; i < 8; i++) {
        dst[i] = src[i];
    }
}

void loadFace0(void)
{
    copyFrame(face0, work);
}

void loadFace1(void)
{
    copyFrame(face1, work);
}

/* 函数指针表：两张画面的加载函数，Keil 课本里写成 void (code *tab[2])(void) */
void (code *frameTab[2])(void) = {loadFace0, loadFace1};

void delayMs(u16 n)
{
    u8 i;
    while (n--) {
        for (i = 0; i < 120; i++) { }
    }
}

void showFrame(const u8 *f)
{
    u8 i;
    for (i = 0; i < 8; i++) {
        P2 = (u8)(0x01 << i);   /* 行选 */
        P0 = f[i];              /* 列码 */
        delayMs(1);
    }
}

void main(void)
{
    (*frameTab[0])();           /* 装载第一张画面 */
    showFrame(work);
    (*frameTab[1])();           /* 装载第二张画面 */
    showFrame(work);
    while (1) { }
}
