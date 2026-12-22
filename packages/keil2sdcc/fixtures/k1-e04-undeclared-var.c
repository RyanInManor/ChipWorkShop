#include <reg52.h>

void main(void)
{
    unsigned char i;
    for (i = 0; i < 8; i++) {
        P1 = led_tab[i];
    }
    while (1) ;
}
