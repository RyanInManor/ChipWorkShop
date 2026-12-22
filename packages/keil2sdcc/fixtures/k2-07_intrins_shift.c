/* 流水灯：大写文件名的 include + intrins 循环移位 + 移位取反掩码（自写非原文）
 * 覆盖写法：#include <REG52.H>、#include <INTRINS.H>（大写）、
 *           _nop_(); _crol_(a, 1); _irol_;、while (--a)、P2 = ~(0x01 << i);
 * 这个文件没有别的 Keil 关键字，转换器应该原样返回（changed=false），
 * 靠内置兼容头文件让 SDCC 认得 P0/P1/P2 和 _crol_ 这些名字。
 */
#include <REG52.H>
#include <INTRINS.H>

typedef unsigned char u8;
typedef unsigned int u16;

void delayX(u8 a)
{
    u8 b;
    while (--a) {
        for (b = 0; b < 100; b++) { }
    }
}

void main(void)
{
    u8 led = 0xfe;
    u8 i;
    u16 w = 0x0001;

    while (1) {
        P2 = led;
        led = _crol_(led, 1);       /* 左移一位循环回来 */
        for (i = 0; i < 8; i++) {
            P1 = ~(0x01 << i);      /* 课本常见：1 逐位挪，取反后低电平点亮 */
            delayX(10);
        }
        w = _irol_(w, 3);           /* 16 位的循环左移 */
        delayX(20);
        _nop_();
    }
}
