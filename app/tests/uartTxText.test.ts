/**
 * 串口发文字：一个字节都不能丢、都不能多（12-17 界面冒烟抓到）。
 * 当时的现象：单片机发 "AB\r\nCD\r\n"，串口面板收到 41 42 0A 20 20 …（回车没了，多出一串空格）。
 * 原因在 app/src/sim/engine.ts 的 slice()：串口引脚在「两个半位宽没有新电平」时就被当成“发完了”、交还口线，
 * 可是一帧里连续 4~5 个相同的位很常见（回车、换行、字母高位的 0），交还以后线被口线锁存器拉高，后面的 0 被读成 1。
 * 这里用真的编译器 + 真的仿真线程跑，直接看串口元件收到的文字。
 */
import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/examples';
import { hasSdcc, runExample } from './harness';

const uart = EXAMPLES.find((e) => e.id === 'uart')!.project;

const program = (body: string) =>
  [
    '#include <reg52.h>',
    '',
    'void uart_init(void)',
    '{',
    '    TMOD = 0x20;',
    '    TH1 = 0xFD;',
    '    TL1 = 0xFD;',
    '    TR1 = 1;',
    '    SCON = 0x50;',
    '}',
    '',
    'void send_byte(unsigned char c)',
    '{',
    '    SBUF = c;',
    '    while (!TI)',
    '        ;',
    '    TI = 0;',
    '}',
    '',
    'void send_string(unsigned char *s)',
    '{',
    '    while (*s)',
    '        send_byte(*s++);',
    '}',
    '',
    'void main(void)',
    '{',
    '    uart_init();',
    `    ${body}`,
    '    while (1)',
    '        ;',
    '}',
    '',
  ].join('\n');

const run = (body: string, ms = 80) =>
  runExample({ source: program(body), circuit: uart.circuit, clockHz: uart.clockHz, model: 'small' }, { ms, sampleMs: 1 });

describe.skipIf(!hasSdcc())('串口发文字，电脑那头一个字节不差', () => {
  it('连着发 AB 回车换行 CD 回车换行', async () => {
    const r = await run(String.raw`send_string("AB\r\nCD\r\n");`);
    expect(r.compile.ok).toBe(true);
    expect(r.serial).toBe('AB\r\nCD\r\n');
  });

  it('一句常说的话 + 回车换行', async () => {
    const r = await run(String.raw`send_string("Hello from STC89C52!\r\nCount: 001\r\n");`, 120);
    expect(r.serial).toBe('Hello from STC89C52!\r\nCount: 001\r\n');
  });

  it('最难的几个字节连着发：00、FF、回车、换行、字母', async () => {
    const r = await run('send_byte(0x00); send_byte(0xFF); send_byte(0x0D); send_byte(0x0A); send_byte(0x41);');
    expect(r.serial).toBe('\u0000\u00ff\r\nA');
  });

  it('发完一阵子以后，串口引脚还能当普通口线用（交还口线这件事别改丢）', async () => {
    // 发一个字节 → 空闲一小会儿（引脚交还口线）→ 把 P3.1 的锁存器清 0 → 再把 P3 读回来放到 P1：
    // 引脚真的交还了，P3.1 读回才是 0
    const body = [
      'unsigned char v;',
      'unsigned int i;',
      String.raw`send_string("A");`,
      'for (i = 0; i < 4000; i++)',
      '    ;',
      'P3 = 0xFD;',
      'while (1)',
      '{',
      '    v = P3;',
      '    P1 = v;',
      '}',
    ].join('\n');
    const r = await run(body, 150);
    expect(r.compile.ok).toBe(true);
    const last = r.frames[r.frames.length - 1].snapshot;
    expect(last.ports[1].latch).toBe(0xfd);
  });
});
