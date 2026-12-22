#include <reg52.h>

unsiged char i;

void main(void)
{
    for (i = 0; i < 8; i++) P1 = i;
    while (1) ;
}
