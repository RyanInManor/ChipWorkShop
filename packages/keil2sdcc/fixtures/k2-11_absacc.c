/* 绝对地址访问：absacc 的 XBYTE / DBYTE / PBYTE / CBYTE（自写非原文）
 * 覆盖写法：#include <absacc.h>、XBYTE[0x7f00]、DBYTE[0x40]、PBYTE[i]、CBYTE[0x0100]
 * XBYTE[0x7f00] = x 就是读写片外 0x7f00 那个字节
 */
#include <reg52.h>
#include <absacc.h>

typedef unsigned char u8;
typedef unsigned int u16;

u8 v = 0;
u16 chipSum = 0;

void main(void)
{
    u8 i;
    XBYTE[0x7f00] = 0xa5;           /* 片外数据区 */
    v = XBYTE[0x7f00];
    DBYTE[0x40] = 0x5a;             /* 片内 data 区 */
    v = (u8)(v + DBYTE[0x40]);
    for (i = 0; i < 8; i++) {
        PBYTE[i] = v;               /* 片外第一页 */
        chipSum = (u16)(chipSum + PBYTE[i]);
    }
    chipSum = (u16)(chipSum + CBYTE[0x0100]);   /* 程序区只读 */
    while (1) { }
}
