/* 综合例子：把各种 Keil 语法放一起
 * - bdata 变量 + sbit 引用 bdata 位
 * - xdata 数组和指针
 * - 定时器中断 + 中断优先级（嵌套）
 * - code 区的函数指针表
 * - 结构体、枚举、共用体、reentrant
 */
#include <reg52.h>

/* —— 位标志区：bdata，用 sbit 指到每一位 —— */
unsigned char bdata sysFlags;
sbit runFlag  = sysFlags^0;
sbit alarmFlag = sysFlags^1;
sbit tickFlag = sysFlags^2;

/* —— 片外 RAM 缓冲与指针 —— */
unsigned char xdata logBuf[64];
unsigned char xdata *logPtr = logBuf;

/* —— 枚举与结构体 —— */
enum machineState { STATE_IDLE = 0, STATE_RUN, STATE_ALARM };

struct taskInfo {
    unsigned char id;
    unsigned int interval;
    unsigned int counter;
};

union sampleU {          /* 共用体：同一个数当 8 位/16 位看 */
    unsigned int whole;
    unsigned char bytes[2];
};

/* —— reentrant 函数（可以自己调自己） —— */
unsigned int fib(unsigned char n) reentrant
{
    if (n < 2) return n;
    return fib(n - 1) + fib(n - 2);
}

/* —— code 区的函数指针表 —— */
void taskBlink(void);
void taskLog(void);
code void (*taskTable[2])(void) = { taskBlink, taskLog };

sbit led = P1^0;

/* 定时器 0：低优先级，每 1ms 置一个标志 */
void timer0ISR(void) interrupt 1 using 1
{
    TH0 = 0xFC;
    TL0 = 0x66;
    tickFlag = 1;
}

/* 定时器 1：高优先级（PT0=1 的是定时器 0？这里用 IP 把定时器 0 抬高，形成嵌套） */
void timer1ISR(void) interrupt 3 using 2
{
    static unsigned char phase = 0;
    phase++;
    if (phase & 1) led = 1; else led = 0;
}

void taskBlink(void)
{
    static unsigned char n = 0;
    n++;
    P2 = (unsigned char)n;
}

void taskLog(void)
{
    *logPtr = (unsigned char)(logPtr - logBuf);   /* 写一行“日志”（演示 xdata 指针） */
    logPtr++;
    if (logPtr >= logBuf + 64) logPtr = logBuf;
}

void main(void)
{
    struct taskInfo tasks[2];
    union sampleU sample;
    unsigned char i;

    /* —— 初始化 —— */
    TMOD = 0x11;          /* 定时器 0/1 都方式 1 */
    TH0 = 0xFC; TL0 = 0x66;
    TH1 = 0xE0; TL1 = 0xBE;
    PT0 = 1;              /* 定时器 0 设为高优先级：演示中断嵌套 */
    ET0 = 1;
    ET1 = 1;
    EA = 1;
    TR0 = 1;
    TR1 = 1;

    tasks[0].id = 0;  tasks[0].interval = 5;   tasks[0].counter = 0;
    tasks[1].id = 1;  tasks[1].interval = 9;   tasks[1].counter = 0;

    runFlag = 1;          /* sbit 引用 bdata 位 */
    sample.whole = 0x1234;

    while (runFlag == 1) {
        /* 每 1ms（tickFlag）轮一遍任务表 */
        if (tickFlag == 1) {
            tickFlag = 0;
            for (i = 0; i < 2; i++) {
                tasks[i].counter++;
                if (tasks[i].counter >= tasks[i].interval) {
                    tasks[i].counter = 0;
                    (*taskTable[tasks[i].id])();    /* 函数指针调用 */
                }
            }
            if (sample.bytes[0] == 0x99) {
                alarmFlag = 1;
                runFlag = 0;    /* 演示用：凑到这个值就停下 */
            }
            sample.whole++;
        }
    }
    P3 = (unsigned char)(fib(10) & 0xFF);   /* 递归函数的结果摆到 P3 */
    while (1) { }
}
