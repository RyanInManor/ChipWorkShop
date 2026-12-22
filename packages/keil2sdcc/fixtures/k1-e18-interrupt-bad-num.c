#include <reg52.h>

unsigned char n = 1;

void t0isr(void) __interrupt(n)
{
    n++;
}

void main(void)
{
    while (1) ;
}
