#include <reg52.h>

void main(void)
{
    /* 课本写法：直接把 P1^0 当引脚用，没有先写 sbit 定义 */
    P1^0 = 1;
    while (1) ;
}
