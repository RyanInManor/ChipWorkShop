#include <reg52.h>

unsigned char f(unsigned char x)
{
    return x;
    P1 = x;
}

void main(void)
{
    P1 = f(3);
    while (1) ;
}
