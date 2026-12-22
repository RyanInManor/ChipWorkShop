/* DS18B20 单总线温度传感器：位操作 + 精确延时 + bit 返回值 + _testbit_ 风格位读法
 * 只做“启动转换 → 读温度”的最小流程，重点看单总线的时序写法
 */
#include <reg52.h>
#include <intrins.h>

sbit dq = P2^2;    /* 单总线数据脚，要接 4.7K 上拉 */

/* 微秒级延时（约值）：n 个 5us 左右 */
void delayUs(unsigned int n)
{
    while (n--) {
        _nop_(); _nop_(); _nop_(); _nop_();
    }
}

/* 复位 + 存在检测：有传感器回应返回 1（bit 类型返回值） */
bit dsReset(void)
{
    bit presence;
    dq = 0;
    delayUs(75);        /* 拉低至少 480us（约 75*7us） */
    dq = 1;
    delayUs(10);        /* 等 15~60us 内的应答脉冲 */
    presence = dq;      /* 应答时 DS18B20 会拉低，读到 0 表示在 */
    delayUs(70);
    return presence == 0 ? 1 : 0;
}

/* 写一个字节：低位在前 */
void dsWriteByte(unsigned char b)
{
    unsigned char i;
    for (i = 0; i < 8; i++) {
        dq = 0;
        _nop_(); _nop_();
        dq = (b & 0x01) ? 1 : 0;
        delayUs(10);
        dq = 1;
        b >>= 1;
    }
}

/* 读一个字节 */
unsigned char dsReadByte(void)
{
    unsigned char i, v = 0;
    for (i = 0; i < 8; i++) {
        dq = 0;
        _nop_(); _nop_();
        dq = 1;
        _nop_(); _nop_();
        v >>= 1;
        if (dq == 1) v |= 0x80;   /* 采样，高位补进来 */
        delayUs(10);
    }
    return v;
}

/* 读温度：返回放大 10 倍的值（比如 258 表示 25.8 度），出错返回 0xFFFF */
unsigned int dsReadTemp(void)
{
    unsigned char low, high;
    unsigned int t;

    if (dsReset() == 0) return 0xFFFF;
    dsWriteByte(0xCC);    /* 跳过 ROM（总线上只有一个传感器） */
    dsWriteByte(0x44);    /* 启动温度转换 */
    {
        unsigned long wait;
        for (wait = 0; wait < 40000; wait++) { /* 等转换（真机上约 750ms） */ }
    }
    if (dsReset() == 0) return 0xFFFF;
    dsWriteByte(0xCC);
    dsWriteByte(0xBE);    /* 读暂存器 */
    low = dsReadByte();
    high = dsReadByte();
    t = high;
    t = (unsigned int)((t << 8) | low);
    return (unsigned int)(t * 10 / 16);   /* 0.0625 度/位，放大 10 倍 */
}

void main(void)
{
    unsigned int temp;
    while (1) {
        temp = dsReadTemp();
        if (temp == 0xFFFF) {
            P1 = 0xFF;              /* 传感器不在：P1 全灭 */
        } else {
            P1 = (unsigned char)(temp & 0xFF);   /* 温度低 8 位摆到 P1 演示 */
            P2 = (unsigned char)(temp >> 8);
        }
    }
}
