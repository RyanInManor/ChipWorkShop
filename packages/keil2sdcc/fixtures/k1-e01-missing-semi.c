#include <reg52.h>

void main(void)
{
    unsigned char i = 0
    for (i = 0; i < 8; i++) {
        P1 = ~(1 << i);
    }
    while (1) ;
}
