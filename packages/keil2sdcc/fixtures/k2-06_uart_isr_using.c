/* 串口收发 + 定时器 1 + 定时器 2 三个中断：interrupt 3/4/5 与 using 1（自写非原文）
 * 覆盖写法：void UARTRoutine() interrupt 4、void Timer1Routine() interrupt 3 using 1、
 *           void Timer2Routine() interrupt 5、xdata 环形缓冲
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

u8 xdata rxBuf[16];     /* 片外 RAM 环形缓冲 */
u8 rxHead = 0;
u8 rxTail = 0;
u8 busyFlag = 0;
u16 t2Tick = 0;

void UartInit(void)
{
    SCON = 0x50;        /* 方式 1，允许接收 */
    TMOD &= 0x0f;
    TMOD |= 0x20;       /* 定时器 1 方式 2 当波特率发生器 */
    TH1 = 0xfd;         /* 9600 @11.0592MHz */
    TL1 = 0xfd;
    TR1 = 1;

    T2CON = 0x04;       /* 定时器 2 当周期计时用（编译用例，不细配） */
    RCAP2H = 0xfc;
    RCAP2L = 0x18;
    TR2 = 1;

    ET2 = 1;
    ES = 1;
    EA = 1;
}

/* 串口中断：收一个字节进缓冲，发完清标志 */
void UARTRoutine() interrupt 4
{
    if (RI) {
        RI = 0;
        rxBuf[rxHead] = SBUF;
        rxHead = (u8)((rxHead + 1) & 0x0f);
    }
    if (TI) {
        TI = 0;
        busyFlag = 0;
    }
}

/* 定时器 1 中断，指定用第 1 组工作寄存器 */
void Timer1Routine() interrupt 3 using 1
{
    TH1 = 0xfd;
    TL1 = 0xfd;
}

/* 定时器 2 中断（中断号 5） */
void Timer2Routine() interrupt 5
{
    TF2 = 0;
    t2Tick++;
}

void UartSend(u8 d)
{
    while (busyFlag) { }
    busyFlag = 1;
    SBUF = d;
}

void main(void)
{
    UartInit();
    UartSend('S');
    while (1) {
        if (rxTail != rxHead) {
            UartSend(rxBuf[rxTail]);
            rxTail = (u8)((rxTail + 1) & 0x0f);
        }
        if (t2Tick >= 1000) {
            t2Tick = 0;
            UartSend('T');
        }
    }
}
