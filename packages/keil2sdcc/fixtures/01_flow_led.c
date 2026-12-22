/* 流水灯：code 表 + 延时函数 + intrins.h 的 _nop_
 * 课本经典例程：8 个花样从 P1 口循环输出
 */
#include <reg52.h>
#include <intrins.h>

/* 花样表放在 ROM（code 区）里，不占 RAM */
unsigned char code flowTable[8] = {
    0xFE, 0xFD, 0xFB, 0xF7, 0xEF, 0xDF, 0xBF, 0x7F
};

/* 粗略延时：i、j 都要看成“大约”的时间 */
void delayMs(unsigned int ms)
{
    unsigned char i;
    while (ms--) {
        for (i = 0; i < 120; i++) {
            _nop_(); _nop_(); _nop_();
        }
    }
}

void main(void)
{
    unsigned char idx = 0;
    while (1) {
        P1 = flowTable[idx];   /* 送出当前花样 */
        delayMs(200);
        idx++;
        if (idx >= 8) idx = 0;
    }
}
