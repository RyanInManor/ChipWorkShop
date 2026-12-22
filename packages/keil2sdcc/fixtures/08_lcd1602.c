/* LCD1602（忙标志版）：sbit 三根控制线 + P0 数据口 + _nop_ 时序
 * 忙检测读 BF 位（P0.7），比死等延时更标准
 */
#include <reg52.h>
#include <intrins.h>

sbit lcdRs  = P2^0;    /* 0=命令 1=数据 */
sbit lcdRw  = P2^1;    /* 0=写 1=读 */
sbit lcdEn  = P2^2;    /* 使能，下降沿写入 */

void delayUs(unsigned char n)
{
    while (n--) {
        _nop_(); _nop_(); _nop_(); _nop_(); _nop_();
    }
}

/* 读忙标志：BF = P0.7，忙就一直等 */
void waitNotBusy(void)
{
    unsigned char status;
    P0 = 0xFF;          /* 准备读：先全写 1 */
    lcdRs = 0;
    lcdRw = 1;
    do {
        lcdEn = 1;
        _nop_(); _nop_();
        status = P0;
        lcdEn = 0;
    } while ((status & 0x80) != 0);
}

/* 写命令 */
void lcdWriteCmd(unsigned char cmd)
{
    waitNotBusy();
    lcdRs = 0;
    lcdRw = 0;
    P0 = cmd;
    delayUs(2);
    lcdEn = 1;
    _nop_(); _nop_();
    lcdEn = 0;
}

/* 写一个字符 */
void lcdWriteData(unsigned char d)
{
    waitNotBusy();
    lcdRs = 1;
    lcdRw = 0;
    P0 = d;
    delayUs(2);
    lcdEn = 1;
    _nop_(); _nop_();
    lcdEn = 0;
}

/* 上电初始化（不用忙检测的阶段用延时） */
void lcdInit(void)
{
    delayUs(200);
    lcdRs = 0; lcdRw = 0;
    P0 = 0x38;  lcdEn = 1; _nop_(); lcdEn = 0;   /* 8 位两行 */
    delayUs(50);
    P0 = 0x0C;  lcdEn = 1; _nop_(); lcdEn = 0;   /* 开显示关光标 */
    delayUs(50);
    lcdWriteCmd(0x06);   /* 写一个字符后地址加一 */
    lcdWriteCmd(0x01);   /* 清屏 */
    delayUs(30);
}

/* 显示一行字符串（在指定行、列） */
void lcdShow(unsigned char row, unsigned char col, const char *s)
{
    lcdWriteCmd(row == 0 ? (0x80 + col) : (0xC0 + col));
    while (*s != '\0') {
        lcdWriteData((unsigned char)*s);
        s++;
    }
}

void main(void)
{
    lcdInit();
    lcdShow(0, 0, "SNCC LCD1602");
    lcdShow(1, 3, "ni hao!");
    while (1) { }
}
