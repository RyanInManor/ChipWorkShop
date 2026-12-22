/* 步进电机（28BYJ-48 五线四相）：code 时序表 + sbit 四个相线
 * 八拍运转法，正转一圈再反转一圈
 */
#include <reg52.h>

/* 四相八拍时序表：A AB B BC C CD D DA */
unsigned char code phaseTable[8] = { 0x01, 0x03, 0x02, 0x06, 0x04, 0x0C, 0x08, 0x09 };

sbit coilA = P1^0;
sbit coilB = P1^1;
sbit coilC = P1^2;
sbit coilD = P1^3;

void delayMs(unsigned int ms)
{
    unsigned int i;
    while (ms--) for (i = 0; i < 120; i++);
}

/* 输出一拍：把时序表的 4 个位摆到 4 个相线上 */
void setPhase(unsigned char phase)
{
    coilA = (phase & 0x01) ? 1 : 0;
    coilB = (phase & 0x02) ? 1 : 0;
    coilC = (phase & 0x04) ? 1 : 0;
    coilD = (phase & 0x08) ? 1 : 0;
}

/* 转动 steps 拍，dir=1 正转，dir=0 反转 */
void rotate(unsigned int steps, bit dir)
{
    unsigned char idx = 0;
    while (steps > 0) {
        setPhase(phaseTable[idx]);
        delayMs(2);           /* 步进节奏 */
        if (dir) {
            idx++;
            if (idx >= 8) idx = 0;
        } else {
            if (idx == 0) idx = 8;
            idx--;
        }
        steps--;
    }
    setPhase(0);              /* 停转，四相全断电 */
}

void main(void)
{
    while (1) {
        rotate(512, 1);       /* 正转约一圈（减速比按 64 算） */
        delayMs(500);
        rotate(512, 0);       /* 反转回来 */
        delayMs(500);
    }
}
