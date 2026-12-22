#include <reg52.h>

void main(void)
{
    unsigned char x = 10;
    unsigned char y;
    y = x / 0;
    P1 = y;
    while (1) ;
}
