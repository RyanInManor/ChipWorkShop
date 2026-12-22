/* stdio：printf + sprintf（自写非原文）
 * 覆盖写法：#include <stdio.h>、sprintf 到字符数组、printf 输出
 * SNCC 内置的 stdio.h 自带走串口的 putchar，printf 要串口先配好才打得出来（这里只验证编译）
 */
#include <reg52.h>
#include <stdio.h>

typedef unsigned char u8;
typedef unsigned int u16;

char xdata line[32];
u16 seconds = 0;

void uartInit(void)
{
    SCON = 0x50;
    TMOD &= 0x0f;
    TMOD |= 0x20;
    TH1 = 0xfd;
    TL1 = 0xfd;
    TR1 = 1;
}

void main(void)
{
    int n;
    uartInit();
    seconds = 1234;
    n = sprintf(line, "sec=%d", (int)seconds);
    printf("%s (%d)\r\n", line, n);
    while (1) { }
}
