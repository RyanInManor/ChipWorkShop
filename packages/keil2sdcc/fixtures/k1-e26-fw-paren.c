#include <reg52.h>

void delay(unsigned int n)
{
    while (n--);
}

void main(void)
{
    delay（200）;
    while (1) ;
}
