/* 串口接收（中断版）：interrupt 4，环形缓冲区放在 xdata
 * 主循环慢慢取数据处理，中断只负责收字节进缓冲
 */
#include <reg52.h>

/* 接收缓冲放片外 RAM（xdata） */
volatile unsigned char xdata rxBuffer[32];
volatile unsigned char rxHead = 0;   /* 写位置 */
volatile unsigned char rxTail = 0;   /* 读位置 */

/* 串口中断：中断号 4 */
void uartISR(void) interrupt 4
{
    if (RI == 1) {
        RI = 0;
        rxBuffer[rxHead] = SBUF;
        rxHead++;
        if (rxHead >= 32) rxHead = 0;
    }
    if (TI == 1) {
        TI = 0;    /* 发送完成标志，查询发送时用不到，清掉防误入 */
    }
}

void uartInit(void)
{
    SCON = 0x50;
    TMOD = 0x20;
    TH1 = 0xFD;
    TL1 = 0xFD;
    ES = 1;     /* 允许串口中断 */
    EA = 1;
    TR1 = 1;
}

void main(void)
{
    uartInit();
    while (1) {
        if (rxTail != rxHead) {           /* 有数据 */
            unsigned char b = rxBuffer[rxTail];
            rxTail++;
            if (rxTail >= 32) rxTail = 0;
            P1 = b;                        /* 演示：把收到的值摆到 P1 口 */
            while (TI == 0) { }
            TI = 0;
            SBUF = b;                      /* 回显 */
        }
    }
}
