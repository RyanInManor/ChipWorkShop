/* 舵机 PWM（定时器 0 中断产生）：20ms 周期，0.5~2.5ms 高电平
 * 定时器 0 每 0.1ms 中断一次，用计数法拼出脉宽（课本常用写法）
 */
#include <reg52.h>

sbit servoPwm = P1^7;

volatile unsigned char pulseCount = 15;   /* 脉宽：单位 0.1ms，15 = 1.5ms 居中 */
volatile unsigned char tick = 0;          /* 20ms 周期内的计数 0~199 */

/* 定时器 0：约 0.1ms 一次（初值按 11.0592MHz 算的近似值） */
void timer0ISR(void) interrupt 1 using 1
{
    TH0 = 0xFF;
    TL0 = 0x9C;
    if (tick < pulseCount) {
        servoPwm = 1;
    } else {
        servoPwm = 0;
    }
    tick++;
    if (tick >= 200) tick = 0;    /* 200 * 0.1ms = 20ms */
}

void timerInit(void)
{
    TMOD = 0x01;
    TH0 = 0xFF;
    TL0 = 0x9C;
    ET0 = 1;
    EA = 1;
    TR0 = 1;
}

void main(void)
{
    unsigned char dir = 0;
    timerInit();
    while (1) {
        /* 慢慢从一头扫到另一头 */
        if (dir == 0) {
            pulseCount++;
            if (pulseCount >= 25) dir = 1;   /* 2.5ms 到头 */
        } else {
            pulseCount--;
            if (pulseCount <= 5) dir = 0;    /* 0.5ms 到头 */
        }
        {
            unsigned int wait;
            for (wait = 0; wait < 30000; wait++) { /* 慢速扫动 */ }
        }
    }
}
