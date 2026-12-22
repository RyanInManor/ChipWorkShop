#include <reg52.h>

void delay(unsigned int n)
{
    while (n--);
}

void main(void)
{
    unsigned char i;
    for (i = 0; i < 8; i++) {
        P1 = 0xFF;
        dely(200);
    }
    while (1) ;
}
