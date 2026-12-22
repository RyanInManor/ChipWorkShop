#include <reg52.h>

unsigned char tick = 0;

void t0isr(unsigned char x) __interrupt(1)
{
    tick++;
}

void main(void)
{
    while (1) ;
}
