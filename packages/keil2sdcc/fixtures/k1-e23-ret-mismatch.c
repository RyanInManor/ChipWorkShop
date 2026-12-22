#include <reg52.h>

unsigned char get_mode(void)
{
    return;
}

void main(void)
{
    P1 = get_mode();
    while (1) ;
}
