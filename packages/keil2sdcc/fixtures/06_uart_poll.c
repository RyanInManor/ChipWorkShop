/* 串口发送与接收（查询版）：11.0592MHz 晶振，9600bps
 * TI / RI 轮询，收到什么就回什么，再周期性发一句话
 */
#include <reg52.h>

/* 串口初始化：定时器 1 方式 2 做波特率发生器 */
void uartInit(void)
{
    SCON = 0x50;    /* 方式 1，允许接收 */
    TMOD = 0x20;    /* 定时器 1 方式 2 */
    TH1 = 0xFD;     /* 9600bps @11.0592MHz */
    TL1 = 0xFD;
    PCON = PCON | 0x80;  /* SMOD=1，波特率加倍前先把值算好 */
    ES = 0;         /* 查询方式，不开串口中断 */
    TR1 = 1;        /* 启动定时器 1 */
}

/* 发一个字节：等 TI，清 TI，发 SBUF */
void uartSendByte(unsigned char b)
{
    SBUF = b;
    while (TI == 0) { /* 等发送完成 */ }
    TI = 0;
}

/* 发一段字符串 */
void uartSendString(const char *s)
{
    while (*s != '\0') {
        uartSendByte((unsigned char)*s);
        s++;
    }
}

void main(void)
{
    unsigned char echo;
    uartInit();

    uartSendString("SNCC uart ok\r\n");

    while (1) {
        if (RI == 1) {          /* 收到一个字节 */
            RI = 0;
            echo = SBUF;
            uartSendByte(echo); /* 原样回发 */
            uartSendString("\r\n");
        }
    }
}
