#include <reg52.h>

void main(void)
{
    unsigned char i = 250;
    if (i > 255) {
        P1 = 0;
    }
    while (1) ;
}
