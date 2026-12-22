#include <reg52.h>

unsigned char tab[];

void main(void)
{
    P1 = tab[0];
    while (1) ;
}
