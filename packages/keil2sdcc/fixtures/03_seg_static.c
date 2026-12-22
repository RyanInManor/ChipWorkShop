/* 数码管静态显示：code 段码表 + sbit 位选
 * 共阳数码管，P0 送段码，P2.0 控制位选
 */
#include <reg52.h>

/* 0~9 的共阳段码表（放 code 区） */
unsigned char code segTable[10] = {
    0xC0, 0xF9, 0xA4, 0xB0, 0x99, 0x92, 0x82, 0xF8, 0x80, 0x90
};

sbit digitSel = P2^0;    /* 位选脚 */

void delayMs(unsigned int ms)
{
    unsigned int i;
    while (ms--) for (i = 0; i < 120; i++);
}

/* 把一个 0~9 的数显示出来 */
void showDigit(unsigned char n)
{
    if (n > 9) n = 9;
    P0 = segTable[n];
    digitSel = 1;    /* 开位选 */
    delayMs(5);
    digitSel = 0;
}

void main(void)
{
    unsigned char cnt = 0;
    while (1) {
        showDigit(cnt);
        cnt++;
        if (cnt > 9) cnt = 0;
        delayMs(100);
    }
}
