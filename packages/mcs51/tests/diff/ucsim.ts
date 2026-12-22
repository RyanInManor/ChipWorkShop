/**
 * ucsim_51 批量客户端。
 *
 * 关键工程点：
 * - 一次性把几百个程序的命令灌进 stdin 时，ucsim 的「命令回显」和「响应」会乱序粘行
 *   （实测：echo 的 "step" 会粘到上一个响应的 dump 行前面），位置式解析必炸。
 *   所以这里用异步受控发送：一个程序发完命令后等输出里的 `echo SNCC_DONE_k` 哨兵
 *   （输出行独占一行，命令回显行带 "echo " 前缀不会误配）出现，再发下一个程序。
 *   块内响应顺序就有保证了。
 * - `file "x.hex"`（必须带引号）只装载不复位；`reset` 复位（PC/周期/SFR，RAM 保留）；
 *   `step N` 执行 N 条指令并打印寄存器块；`state` 的 "Total time since last reset= ... (K clks)"
 *   里 K/12 = 机器周期；dump 地址必须 0x 前缀；输出带 ANSI 码和行尾 ASCII 渲染。
 * - `-R 0` 固定 ucsim 的随机数种子（RAM 初值序列可复现）。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const UCSIM_EXE = join(homedir(), '.platformio', 'packages', 'toolchain-sdcc', 'bin', 'ucsim_51.exe');

export interface UcsimState {
  pc: number;
  acc: number;
  b: number;
  psw: number;
  sp: number;
  dptr: number;
  cycles: number;
  iram: Uint8Array; // 256 字节
  sfr: Map<number, number>; // ucsim 有名字的 SFR：地址 -> 值
}

/** ucsim 转储里有名字的 SFR（DPL/DPH 没名字，由 dptr 字段单独对拍） */
export const MODELED_SFRS = [
  0x80, 0x81, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8d,
  0x90, 0x98, 0x99, 0xa0, 0xa8, 0xb0, 0xb8, 0xc8, 0xca, 0xcb, 0xcc, 0xcd,
  0xd0, 0xe0, 0xf0,
];

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/\r/g, '');
}

export interface Program { name: string; hex: string; steps: number }

/**
 * 把一批程序交给一个 ucsim 进程依次跑，返回每个程序结束时的状态。
 * @param workDir hex 落盘目录（必须在本包 tmp/ 下，防止产物写到别处）
 */
export function runUcsim(programs: Program[], workDir: string): UcsimState[] {
  mkdirSync(workDir, { recursive: true });
  const states: UcsimState[] = [];
  for (const p of programs) {
    writeFileSync(join(workDir, p.name), p.hex);
    const cmds = [
      `file "${p.name}"`,
      'reset',
      // ucsim 的 RAM 字节是惰性随机初始化（首次读到才掷数）。先整块 dump 一遍，
      // 让惰性初始化在固定时点全部完成，避免执行中按访问顺序陆续掷数导致不可复现。
      'dump iram 0x00 0xff',
      'dump sfr 0x80 0xff',
      `step ${p.steps}`,
      'state',
      'dump iram 0x00 0xff',
      'dump sfr 0x80 0xff',
      'quit',
    ].join('\n') + '\n';
    // 每个程序独立一个 ucsim 进程：实测 ucsim 的 file+reset 清不干净跨程序残留
    // （RAM 保留、随机数序列推进等），会把后续程序带偏；独立进程从根上消除。
    const r = spawnSync(UCSIM_EXE, ['-t', '8052', '-R', '0'], {
      cwd: workDir,
      input: cmds,
      encoding: 'latin1',
      timeout: 120_000,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, PATH: `${join(homedir(), '.platformio', 'packages', 'toolchain-sdcc', 'bin')};${process.env.PATH ?? ''}` },
    });
    const out = stripAnsi((r.stdout ?? '') + '\n' + (r.stderr ?? ''));
    if (r.status !== 0 && !out.includes('Total time')) {
      throw new Error(`ucsim 退出码 ${r.status}（程序 ${p.name}）：${out.slice(0, 400)}`);
    }
    const blocks = out.split(/Loading from [^\n]*\n\d+ words read from [^\n]*\n/).slice(1);
    if (blocks.length < 1) {
      throw new Error(`程序 ${p.name}：ucsim 没有装载输出。尾部：${out.slice(-400)}`);
    }
    states.push(parseBlock(blocks[0], states.length));
  }
  return states;
}

/** 解析单个程序的响应块（块内响应顺序有保证） */
export function parseBlock(block: string, index: number): UcsimState {
  const st: UcsimState = {
    pc: 0, acc: 0, b: 0, psw: 0, sp: 0, dptr: 0, cycles: -1,
    iram: new Uint8Array(256), sfr: new Map(),
  };
  let m = block.match(/F 0x([0-9a-fA-F]+)/) ?? block.match(/CPU state=\s*\w+ PC= 0x([0-9a-fA-F]+)/);
  if (m) st.pc = parseInt(m[1], 16);
  m = block.match(/ACC=\s*0x([0-9a-fA-F]+)/);
  if (m) st.acc = parseInt(m[1], 16);
  m = block.match(/B=\s*0x([0-9a-fA-F]+)/);
  if (m) st.b = parseInt(m[1], 16);
  m = block.match(/PSW=\s*0x([0-9a-fA-F]+)/);
  if (m) st.psw = parseInt(m[1], 16);
  m = block.match(/SP 0x([0-9a-fA-F]+)/);
  if (m) st.sp = parseInt(m[1], 16);
  m = block.match(/DPTR=\s*0x([0-9a-fA-F]+)/);
  if (m) st.dptr = parseInt(m[1], 16);
  m = block.match(/Total time since last reset=[^(]*\((\d+) clks\)/);
  if (m) st.cycles = parseInt(m[1], 10) / 12;

  // iram 行：0xNN + 8 个字节对（行首可能粘着上一条命令的回显，行尾可能粘 ASCII 渲染）
  let nextIramRow = 0x00;
  for (const line of block.split('\n')) {
    if (nextIramRow > 0xf8) break;
    const rowRe = new RegExp(`0x${nextIramRow.toString(16).padStart(2, '0')}\\s+((?:[0-9a-fA-F]{2} ){7}[0-9a-fA-F]{2})(?![0-9a-fA-F])`);
    const rm = line.match(rowRe);
    if (rm) {
      const bytes = rm[1].trim().split(' ').map((x) => parseInt(x, 16));
      for (let i = 0; i < 8; i++) st.iram[nextIramRow + i] = bytes[i];
      nextIramRow += 8;
    }
  }
  if (nextIramRow <= 0xf8) {
    throw new Error(
      `程序 ${index}：iram 行不全（解析到 0x${(nextIramRow + 256).toString(16)}h 就断了）\n块尾：${block.slice(-400)}`,
    );
  }

  // 有名字的 SFR 行（DPL/DPH 没名字，走 dptr 对拍）
  for (const row of block.matchAll(/0x([0-9a-fA-F]+) ([A-Za-z][A-Za-z0-9]*): 0b[01]+ 0x([0-9a-fA-F]{2})/g)) {
    st.sfr.set(parseInt(row[1], 16), parseInt(row[3], 16));
  }
  return st;
}
