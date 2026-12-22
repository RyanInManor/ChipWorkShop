#include <reg52.h>

unsigned char add(unsigned char a, unsigned char b)
{
    return a + b;
}

void main(void)
{
    unsigned char s;
    s = add(1);
    P1 = s;
    while (1) ;
}
