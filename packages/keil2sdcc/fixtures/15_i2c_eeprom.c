/* 软件 I2C 读写 24C02 EEPROM + absacc.h 的 XBYTE 访问片外地址
 * sbit 模拟 SDA/SCL 时序，应答用 bit 返回值；顺带演示 XBYTE 宏
 */
#include <reg52.h>
#include <absacc.h>

sbit sda = P2^6;    /* I2C 数据线 */
sbit scl = P2^7;    /* I2C 时钟线 */

void delayUs4(void)
{
    /* 约 4us：I2C 标准速率 100kHz */
    {
        unsigned char i;
        for (i = 0; i < 3; i++) { }
    }
}

/* 起始信号：SCL 高时 SDA 从高到低 */
void i2cStart(void)
{
    sda = 1;
    scl = 1;
    delayUs4();
    sda = 0;
    delayUs4();
    scl = 0;
}

/* 停止信号：SCL 高时 SDA 从低到高 */
void i2cStop(void)
{
    sda = 0;
    delayUs4();
    scl = 1;
    delayUs4();
    sda = 1;
    delayUs4();
}

/* 9 号时钟读应答：返回 0 表示从机应答了 */
bit i2cWaitAck(void)
{
    bit ack;
    sda = 1;      /* 放开数据线 */
    delayUs4();
    scl = 1;
    delayUs4();
    ack = sda;    /* 读 SDA：0 = 应答 */
    scl = 0;
    delayUs4();
    return ack;
}

/* 发一个字节，MSB 先出 */
void i2cSendByte(unsigned char b)
{
    unsigned char i;
    for (i = 0; i < 8; i++) {
        sda = (b & 0x80) ? 1 : 0;
        b <<= 1;
        delayUs4();
        scl = 1;
        delayUs4();
        scl = 0;
        delayUs4();
    }
}

/* 收一个字节 */
unsigned char i2cReadByte(void)
{
    unsigned char i, v = 0;
    sda = 1;
    for (i = 0; i < 8; i++) {
        scl = 1;
        delayUs4();
        v <<= 1;
        if (sda == 1) v |= 0x01;
        scl = 0;
        delayUs4();
    }
    return v;
}

/* 向 24C02 的 addr 写一个字节（器件地址 0xA0） */
void eepromWrite(unsigned char addr, unsigned char dat)
{
    i2cStart();
    i2cSendByte(0xA0);
    i2cWaitAck();
    i2cSendByte(addr);
    i2cWaitAck();
    i2cSendByte(dat);
    i2cWaitAck();
    i2cStop();
}

/* 从 24C02 的 addr 读一个字节 */
unsigned char eepromRead(unsigned char addr)
{
    unsigned char dat;
    i2cStart();
    i2cSendByte(0xA0);
    i2cWaitAck();
    i2cSendByte(addr);
    i2cWaitAck();
    i2cStart();               /* 重复起始，转读 */
    i2cSendByte(0xA1);
    i2cWaitAck();
    dat = i2cReadByte();
    i2cStop();
    return dat;
}

void main(void)
{
    unsigned char v;
    /* 先演示 absacc.h 的 XBYTE：往片外 0x0100 写一个标记再读回来 */
    XBYTE[0x0100] = 0x5A;
    v = XBYTE[0x0100];

    eepromWrite(0x10, v);          /* 把标记存进 EEPROM */
    P1 = eepromRead(0x10);         /* 读出来摆到 P1 */
    while (1) { }
}
