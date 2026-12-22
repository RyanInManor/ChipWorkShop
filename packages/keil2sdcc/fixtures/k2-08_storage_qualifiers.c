/* 存储区全家福：data/idata/pdata/xdata 变量、extern 声明、函数原型、
 * 数组作参数（u8 *p）、指向 code 区的指针（u8 code *p）（自写非原文）
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

extern u8 sharedCount;                  /* 定义在下面（真实工程里在别的 .c 里） */
extern void boardInit(void);            /* 函数原型 */

u8 data fastVar = 1;                    /* 片内低 128 字节，访问最快 */
u8 idata midVar = 2;                    /* 片内 256 字节 */
u8 pdata pageVar = 3;                   /* 片外第一页 */
u16 xdata bigBuf[16];                   /* 片外 RAM */
u8 code romTab[8] = {1, 2, 4, 8, 16, 32, 64, 128};

/* 数组作参数：通用指针，什么区都能指 */
u16 sumTable(const u8 *p, u8 n)
{
    u8 i;
    u16 s = 0;
    for (i = 0; i < n; i++) {
        s += p[i];
    }
    return s;
}

/* 指向 code 区的指针：只读表 */
u8 code *romPtr;

void fillBig(u16 xdata *dst, u8 n)
{
    u8 i;
    for (i = 0; i < n; i++) {
        dst[i] = (u16)(romTab[i] * 2);
    }
}

void boardInit(void)
{
    sharedCount = 0;
    romPtr = &romTab[0];
}

void main(void)
{
    u8 idata localFast[4] = {1, 2, 3, 4};
    u8 xdata localPage[4];
    u8 i;

    boardInit();
    fillBig(bigBuf, 8);
    for (i = 0; i < 4; i++) {
        localPage[i] = (u8)(localFast[i] + romPtr[i]);
    }
    fastVar = (u8)sumTable(romTab, 8);  /* code 表传给通用指针参数 */
    midVar = pageVar;
    while (1) { }
}
