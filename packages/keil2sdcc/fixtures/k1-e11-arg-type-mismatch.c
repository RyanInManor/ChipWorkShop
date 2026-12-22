#include <reg52.h>

unsigned char sum(unsigned char *buf, unsigned char n)
{
    unsigned char s = 0, i;
    for (i = 0; i < n; i++) s += buf[i];
    return s;
}

void main(void)
{
    unsigned char s;
    s = sum(32, 4);
    P1 = s;
    while (1) ;
}
