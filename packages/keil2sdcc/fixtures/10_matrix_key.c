/* 4×4 矩阵键盘：P1 高四位行、低四位列，返回键值 0~15
 * 演示函数返回值、switch-case、code 键值表
 */
#include <reg52.h>

/* 0~F 的段码，找到哪个键就顺手上数码管（P2 口接数码管段） */
unsigned char code segTable[16] = {
    0xC0, 0xF9, 0xA4, 0xB0, 0x99, 0x92, 0x82, 0xF8,
    0x80, 0x90, 0x88, 0x83, 0xC6, 0xA1, 0x86, 0x8E
};

void delay10ms(void)
{
    unsigned int i;
    for (i = 0; i < 1200; i++) { }
}

/* 扫描一次键盘，返回 0~15；没有按键返回 0xFF */
unsigned char scanKeys(void)
{
    unsigned char row, col, tmp;

    for (row = 0; row < 4; row++) {
        P1 = (unsigned char)(0xFF & ~(1 << (row + 4)));   /* 逐行拉低 */
        tmp = P1 & 0x0F;                                  /* 读低四位（列） */
        if (tmp != 0x0F) {
            delay10ms();                                  /* 消抖 */
            tmp = P1 & 0x0F;
            if (tmp != 0x0F) {
                switch (tmp) {                            /* 找出按下的是哪一列 */
                    case 0x07: col = 0; break;
                    case 0x0B: col = 1; break;
                    case 0x0D: col = 2; break;
                    case 0x0E: col = 3; break;
                    default:   col = 0xFF; break;
                }
                if (col != 0xFF) {
                    return (unsigned char)(row * 4 + col);
                }
            }
        }
    }
    return 0xFF;
}

void main(void)
{
    unsigned char key;
    while (1) {
        key = scanKeys();
        if (key != 0xFF) {
            P2 = segTable[key];       /* 键号显示到数码管 */
            while (scanKeys() != 0xFF) { /* 等松手 */ }
        }
    }
}
