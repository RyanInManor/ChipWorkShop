/* 递归 + reentrant + 函数指针（自写非原文）
 * 覆盖写法：u16 fib(u8 n) reentrant（可重入才能递归）、u8 (*op)(u8) 函数指针变量
 * 注意：reentrant 函数不能赋给函数指针（SDCC 实测报 78 号错「类型不兼容」），
 * 所以经指针调用的两个普通函数不加 reentrant；只有递归的 fib 才需要它。
 */
#include <reg52.h>

typedef unsigned char u8;
typedef unsigned int u16;

/* 可重入函数：每次调用有自己的参数和局部变量，才能自己调自己 */
u16 fib(u8 n) reentrant
{
    if (n < 2) {
        return n;
    }
    return (u16)(fib(n - 1) + fib(n - 2));
}

u8 doubleIt(u8 v)
{
    return (u8)(v * 2);
}

u8 halfIt(u8 v)
{
    return (u8)(v / 2);
}

void main(void)
{
    u8 (*op)(u8);       /* 函数指针：指向“收 u8 还 u8”的函数 */
    u16 r = 0;
    u8 i;

    for (i = 0; i < 10; i++) {
        r = (u16)(r + fib(i));
    }
    op = doubleIt;
    r = (u16)(r + op(20));
    op = halfIt;
    r = (u16)(r + op(20));
    while (1) { }
}
