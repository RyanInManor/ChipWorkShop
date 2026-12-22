/* 8×8 点阵 + 74HC595：sbit 模拟三线时序 + _nop_ + code 字库
 * SHCP 移位时钟、STCP 锁存、DS 数据，行选 P2
 */
#include <reg52.h>
#include <intrins.h>

sbit shcp = P1^0;    /* 移位寄存器时钟 */
sbit stcp = P1^1;    /* 存储寄存器时钟（锁存） */
sbit ds   = P1^2;    /* 串行数据 */

/* 心形图案的字模，一行一字节（列点亮为 0 的共阴接法反过来也行，课本各自约定） */
unsigned char code heart[8] = {
    0x00, 0x66, 0xFF, 0xFF, 0xFF, 0x7E, 0x3C, 0x18
};

/* 向 595 移出一个字节：高位在前 */
void shiftOutByte(unsigned char b)
{
    unsigned char i;
    for (i = 0; i < 8; i++) {
        ds = (b & 0x80) ? 1 : 0;   /* 取最高位 */
        b <<= 1;
        shcp = 0;
        _nop_(); _nop_();           /* 建立/保持时间 */
        shcp = 1;
        _nop_(); _nop_();
    }
}

/* 锁存输出：STCP 上升沿把移位寄存器的值摆到输出脚 */
void latchNow(void)
{
    stcp = 0;
    _nop_(); _nop_();
    stcp = 1;
    _nop_(); _nop_();
}

void main(void)
{
    unsigned char row = 0;
    while (1) {
        /* 逐行扫描：先送行数据（列图案），再选行 */
        shiftOutByte(heart[row]);
        latchNow();
        P2 = (unsigned char)(~(1 << row));   /* 选通当前行（低有效） */
        {
            unsigned int d;
            for (d = 0; d < 300; d++) { /* 点亮一小段时间 */ }
        }
        P2 = 0xFF;      /* 消隐，防止拖影 */
        row++;
        if (row >= 8) row = 0;
    }
}
