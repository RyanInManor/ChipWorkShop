/* 蜂鸣器：sbit 驱动无源蜂鸣器，code 表存音调周期，放一小段音阶
 * 无源蜂鸣器要给方波：半个周期翻转一次
 */
#include <reg52.h>

sbit beep = P2^3;    /* 蜂鸣器脚（三极管驱动） */

/* 音调半周期表（单位约 10us）：Do Re Mi Fa Sol La Si Do(高) */
unsigned char code toneTable[8] = { 95, 85, 76, 72, 64, 57, 51, 45 };

void halfPeriod(unsigned char t)
{
    unsigned char i;
    for (i = 0; i < t; i++) {
        /* 约 10us 的空转 */
    }
}

/* 发一个音，持续 count 个周期 */
void playTone(unsigned char toneIdx, unsigned int count)
{
    unsigned int i;
    unsigned char t = toneTable[toneIdx & 7];
    for (i = 0; i < count; i++) {
        beep = !beep;
        halfPeriod(t);
        beep = !beep;
        halfPeriod(t);
    }
}

void main(void)
{
    unsigned char n;
    beep = 0;
    while (1) {
        /* 从 Do 到高音 Do 依次放一遍 */
        for (n = 0; n < 8; n++) {
            playTone(n, 400);
        }
        {
            unsigned int quiet;
            for (quiet = 0; quiet < 30000; quiet++) { /* 停一小会 */ }
        }
    }
}
