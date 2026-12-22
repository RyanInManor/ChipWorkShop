/* printf 串口打印：SDCC 自带运行库没有 putchar，SNCC 的 stdio.h 自带一个
 * （行为和 Keil 默认一致：等 TI、发 SBUF，所以先要把串口配好）
 */
#include <reg52.h>
#include <stdio.h>

/* 串口初始化：9600bps @11.0592MHz */
void uartInit(void)
{
    SCON = 0x50;
    TMOD = 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    TR1 = 1;
}

void main(void)
{
    unsigned int count = 0;
    uartInit();

    printf("SNCC booted\r\n");

    while (1) {
        count++;
        printf("count=%d P1=%u\r\n", (int)(count % 100), (unsigned)P1);
        {
            unsigned long wait;
            for (wait = 0; wait < 20000; wait++) { /* 打印慢一点 */ }
        }
        if (count >= 5) break;   /* 演示程序，打 5 次就停 */
    }
    P1 = 0x00;
}
