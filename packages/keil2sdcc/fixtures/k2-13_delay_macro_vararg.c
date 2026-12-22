/* do-while 延时宏 + 可变参数宏（自写非原文）
 * 覆盖写法：#define DELAY_MS(n) do { ... } while (--n) ... while (0)（带 do-while 的延时宏）、
 *           #define LOG(fmt, ...) printf(..., ##__VA_ARGS__)（可变参数宏，
 *           sdcpp 支持 GNU 的 “逗号吞掉” 扩展，0 个变参也不多逗号）
 */
#include <reg52.h>
#include <intrins.h>
#include <stdio.h>

/* 带 do-while 的延时宏：外面包一层 do{}while(0) 保证在任何 if/else 里都是一个整体 */
#define DELAY_MS(n)  do { unsigned int _k2cnt_ = (n); while (--_k2cnt_) { _nop_(); } } while (0)

/* 可变参数宏：fmt 后面跟 0 个或多个参数 */
#define LOG(fmt, ...) printf("[LOG] " fmt "\r\n", ##__VA_ARGS__)

void stepOne(void)
{
    DELAY_MS(2);
}

void main(void)
{
    stepOne();
    DELAY_MS(5);
    LOG("boot");
    LOG("t=%d", 42);
    while (1) { }
}
