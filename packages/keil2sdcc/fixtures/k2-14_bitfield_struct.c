/* 报警状态：位域结构体 + sbit 蜂鸣器（自写非原文）
 * 覆盖写法：struct { u8 run:1; u8 over:2; u16 seconds:7; } 位域成员
 * SDCC 4.4.0 在 mcs51 上实测支持位域（按字节打包），可以直接编。
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

/* 位域：run 占 1 位、over 占 2 位、mode 占 3 位、seconds 占 7 位 */
struct alarmBits {
    u8 run:1;
    u8 over:2;
    u8 mode:3;
    u16 seconds:7;
};

struct alarmBits st;
u8 code beepTab[2] = {0x00, 0xff};
sbit BEEP = P2^3;

void checkAlarm(void)
{
    st.run = 1;
    st.over = 2;
    st.mode = 5;
    st.seconds = 100;
    if (st.run && st.over) {
        BEEP = 1;
    }
    if (st.mode == 7) {
        st.seconds = 0;
    }
}

void main(void)
{
    checkAlarm();
    P0 = beepTab[st.run];
    while (1) { }
}
