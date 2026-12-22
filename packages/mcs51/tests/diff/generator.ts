/**
 * 对拍程序生成器：
 * - 程序开头自己把 256 字节片内 RAM 清零（ucsim 的 RAM 初值是随机的、reset 不清，见 NOTES 阶段结论 1）；
 * - 控制流全部锚定在程序内的指令边界（跳转目标=标签、调用只去 sub、JMP @A+DPTR/MOVC 的 DPTR 锚定到自己的表），
 *   因为 ucsim 的 `file` 不清 ROM 未覆盖区域，残留字节会导致两边跑飞方向不同；
 * - 间接地址（@Ri）有界：R0/R1 每 ≤16 条重置到 0x20~0x6F，之后最多 +15 → 永远落在低 128 且不碰默认栈区（0x08~0x1F）；
 * - 随机流不碰会引入外设分歧的 SFR（TMOD/TCON/SCON/SBUF/PCON/IE/IP/T2 系）；端口锁存器允许（引脚=锁存器两边一致）；
 * - 包含 PUSH/POP PSW（随机标志位，含换寄存器组）和随机 DIV（除零语义已按 ucsim 实测对齐：A/B 保持、OV=1、CY=0）。
 */

/** mulberry32：可复现 PRNG */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ri = (rng: () => number, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));

/** 汇编小助手：标签占位 + 偏移回填 */
class Asm {
  bytes: number[] = [];
  private labels = new Map<string, number>();
  private fixups: { at: number; label: string; kind: 'rel8' | 'abs16' | 'abs11low'; opAt?: number }[] = [];

  emit(...bs: number[]): void {
    this.bytes.push(...bs);
  }
  label(name: string): void {
    this.labels.set(name, this.bytes.length);
  }
  addrOf(name: string): number {
    const v = this.labels.get(name);
    if (v !== undefined) return v;
    const fb = this.labels.get('resume');
    if (fb === undefined) throw new Error(`未定义标签 ${name}`);
    return fb; // loop0/loop1 未埋点时回落到 resume
  }
  rel8(label: string): void {
    this.fixups.push({ at: this.bytes.length, label, kind: 'rel8' });
    this.emit(0);
  }
  abs16(label: string): void {
    this.fixups.push({ at: this.bytes.length, label, kind: 'abs16' });
    this.emit(0, 0);
  }
  /** AJMP/ACALL：操作码已用 emit 放在最后，目标低 8 位作为操作数；页位回填到操作码 */
  abs11low(label: string): void {
    this.fixups.push({ at: this.bytes.length, label, kind: 'abs11low', opAt: this.bytes.length - 1 });
    this.emit(0);
  }
  labelsDebug(): string {
    return [...this.labels.entries()].map(([k, v]) => `${k}=${v.toString(16)}`).join(', ');
  }
  fixupsDebug(): string {
    return this.fixups.map((f) => `${f.kind}@${f.at}(op=${f.opAt}) -> ${f.label}`).join('; ');
  }
  link(): number[] {
    for (const f of this.fixups) {
      const target = this.addrOf(f.label);
      if (f.kind === 'rel8') {
        const off = target - (f.at + 1);
        if (off < -128 || off > 127) throw new Error(`rel8 越界：${f.label}`);
        this.bytes[f.at] = off & 0xff;
      } else if (f.kind === 'abs16') {
        this.bytes[f.at] = (target >> 8) & 0xff;
        this.bytes[f.at + 1] = target & 0xff;
      } else {
        if (f.opAt === undefined) throw new Error('abs11low 缺操作码位置');
        const page = (target >> 8) & 0x07;
        this.bytes[f.opAt] = (this.bytes[f.opAt] & 0x1f) | (page << 5); // a11~a8 进操作码高 3 位
        this.bytes[f.at] = target & 0xff;
        if (process.env.MCS51_DEBUG) console.log(`abs11low ${f.label}: 目标=${target.toString(16)} 补丁后操作码=${this.bytes[f.opAt].toString(16)}`);
      }
    }
    return this.bytes;
  }
}

export interface GenProgram { hex: string; steps: number }

/** 生成一个随机对拍程序（控制流有界，可在 ucsim 与内核各跑 steps 条指令后对拍） */
export function generateProgram(seed: number, steps: number): GenProgram {
  const rng = makeRng(seed);
  const a = new Asm();

  const directPool = (): number => ri(rng, 0x20, 0x6f);
  const bitPool = (): number => ri(rng, 0x00, 0x7f);

  // ---- 固定骨架 ----
  a.emit(0x02); // 0x0000: LJMP main（目标按标签回填）
  a.abs16('main');
  a.label('trampoline'); // 8 条 AJMP 回 resume（目标页位随标签回填）
  for (let i = 0; i < 8; i++) {
    a.emit(0x01);
    a.abs11low('resume');
  }

  a.label('main');
  a.emit(0x78, 0xff); // MOV R0,#FF
  a.label('clear');
  a.emit(0x76, 0x00); // MOV @R0,#0
  a.emit(0xd8, 0x00); // DJNZ R0,clear（偏移下面回填）
  a.bytes[a.bytes.length - 1] = (a.addrOf('clear') - a.bytes.length) & 0xff;
  a.emit(0x75, 0x81, 0x07); // MOV SP,#07
  a.emit(0x75, 0x30, ri(rng, 0, 255)); // MOV 30h,#x
  a.label('resume');

  // ---- 随机指令流（分块：条件跳转只向后引用当前块标签，rel8 必在范围内）----
  let sinceRi = 999;
  const pendingSubs: { label: string; ops: number[] }[] = [];
  let blockIdx = 0;
  let sinceBlock = 0;
  const newBlock = (): string => {
    blockIdx++;
    sinceBlock = 0;
    const name = `blk${blockIdx}`;
    a.label(name);
    return name;
  };
  a.label('blk0');
  const n = ri(rng, 90, 150);
  for (let i = 0; i < n; i++) {
    if (++sinceBlock >= 10) newBlock();
    if (sinceRi >= 14) {
      a.emit(0x78, ri(rng, 0x20, 0x6f)); // MOV R0,#有界
      a.emit(0x79, ri(rng, 0x20, 0x6f)); // MOV R1,#有界
      sinceRi = 0;
    }
    const pick = rng();
    const rn = ri(rng, 0, 7);
    const riSel = ri(rng, 0, 1);
    if (false) {
      continue;
    }
    if (pick < 0.06) {
      // 子程序体统一放到程序尾部（不能内联在调用落点：RET 会弹回函数体自身再弹垃圾）
      const label = `sub${pendingSubs.length}`;
      if (rng() < 0.5) {
        a.emit(0x12);
        a.abs16(label);
      } else {
        a.emit(0x11);
        a.abs11low(label);
      }
      pendingSubs.push({ label, ops: [ri(rng, 0, 2)] });
      continue;
    }
    if (pick < 0.12) {
      if (rng() < 0.5) {
        a.emit(0x80);
        a.rel8(`blk${blockIdx}`); // 向后自旋一小段
      } else {
        a.emit(0x02);
        a.abs16('resume'); // 回流首（远距离用 LJMP）
      }
      continue;
    }
    if (pick < 0.3) {
      const target = `blk${blockIdx}`; // 向后引用，必在 rel8 范围内
      const kind = ri(rng, 0, 5);
      const table: [number, number[]][] = [
        [0x40, []], // JC rel（rel 由 rel8 回填到边界标签）
        [0x50, []], // JNC
        [0x60, []], // JZ
        [0x70, []], // JNZ
        [0x20, [bitPool()]], // JB bit,rel
        [0x30, [bitPool()]], // JNB bit,rel
      ];
      const [op, rest] = table[kind];
      a.emit(op, ...rest);
      a.rel8(target);
      continue;
    }
    if (pick < 0.36) {
      // JMP @A+DPTR → 蹦床（DPTR 锚定蹦床基址）
      const trampAddr = a.addrOf('trampoline');
      a.emit(0x90, (trampAddr >> 8) & 0xff, trampAddr & 0xff);
      a.emit(0x74, ri(rng, 0, 7) * 2);
      a.emit(0x73);
      continue;
    }
    if (pick < 0.42) {
      if (rng() < 0.5) {
        // MOVC A,@A+PC：表在 SJMP 之后（MOVC 在 M：PC=M+1，A∈[2,17] → 读 M+3..M+18）
        a.emit(0x74, ri(rng, 2, 17)); // MOV A,#off
        a.emit(0x83); // MOVC A,@A+PC
        a.emit(0x80, 16); // SJMP +16：跳过 16 字节表
        for (let k = 0; k < 16; k++) a.emit(ri(rng, 0, 255));
      } else {
        a.emit(0x90);
        a.abs16('data');
        a.emit(0x74, ri(rng, 0, 63));
        a.emit(0x93); // MOVC A,@A+DPTR
      }
      continue;
    }
    if (pick < 0.46) {
      if (rng() < 0.6) {
        a.emit(0xc0, 0xd0); // PUSH PSW
        a.emit(0xd0, 0xd0); // POP PSW（可能换寄存器组）
        // 换组后新组的 R0/R1 是残留值，必须立刻重置，@Ri 有界约束才成立
        a.emit(0x78, ri(rng, 0x20, 0x6f));
        a.emit(0x79, ri(rng, 0x20, 0x6f));
        sinceRi = 0;
      } else {
        const d = directPool();
        a.emit(0xc0, d);
        a.emit(0xd0, d);
      }
      continue;
    }
    if (pick < 0.52) {
      const b = bitPool();
      const kind = ri(rng, 0, 7);
      const table: number[][] = [
        [0xc2, b],
        [0xd2, b],
        [0xb2, b],
        [0xa2, b],
        [0x92, b],
        [0x10, b],
        [0x72, b],
        [0x82, b],
      ];
      const [op, ...rest] = table[kind];
      a.emit(op, ...rest);
      if (kind === 5) a.rel8(`blk${blockIdx}`);
      continue;
    }
    if (pick < 0.58) {
      a.emit(0x74, ri(rng, 0, 255));
      a.emit(0x75, 0xf0, ri(rng, 0, 255));
      a.emit(rng() < 0.5 ? 0xa4 : 0x84); // MUL / DIV
      continue;
    }
    if (pick < 0.62) {
      const ops = [0xd4, 0xc4, 0xf4, 0xe4, 0x03, 0x13, 0x23, 0x33];
      a.emit(ops[ri(rng, 0, ops.length - 1)]);
      continue;
    }
    if (pick < 0.78) {
      const family = [
        0x24, 0x25, 0x26, 0x34, 0x35, 0x36, 0x94, 0x95, 0x96,
        0x44, 0x45, 0x46, 0x54, 0x55, 0x56, 0x64, 0x65, 0x66,
      ][ri(rng, 0, 17)];
      if (family === 0x24 || family === 0x34 || family === 0x44 || family === 0x54 || family === 0x64) {
        a.emit(family, ri(rng, 0, 255));
      } else if (family === 0x25 || family === 0x35 || family === 0x45 || family === 0x55 || family === 0x65) {
        a.emit(family, directPool());
      } else if (family === 0x94) {
        a.emit(0x94, ri(rng, 0, 255)); // SUBB A,#imm（2 字节）
      } else if (family === 0x95) {
        a.emit(0x95, directPool()); // SUBB A,direct（2 字节）
      } else {
        a.emit(family + riSel); // A,@Ri（1 字节：0x26/27/36/37/46/47/56/57/66/67）
      }
      continue;
    }
    if (pick < 0.84) {
      const kind = ri(rng, 0, 3);
      if (kind === 0) a.emit(0x04);
      else if (kind === 1) a.emit(0x14);
      else if (kind === 2) a.emit(0x05, directPool());
      else a.emit(0x15, directPool());
      continue;
    }
    if (pick < 0.9) {
      const kind = ri(rng, 0, 9);
      const d = directPool();
      if (kind === 0) a.emit(0x74, ri(rng, 0, 255));
      else if (kind === 1) a.emit(0xf5, d);
      else if (kind === 2) a.emit(0x75, d, ri(rng, 0, 255));
      else if (kind === 3) a.emit(0x85, directPool(), d); // MOV dir,dir（源在前）
      else if (kind === 4) a.emit(0xf6 + riSel);
      else if (kind === 5) a.emit(0x76 + riSel, ri(rng, 0, 255));
      else if (kind === 6) a.emit(0xa6 + riSel, directPool());
      else if (kind === 7) a.emit(0xf8 + rn);
      else if (kind === 8) a.emit(0x78 + rn, ri(rng, 0, 255));
      else a.emit(0x88 + rn, directPool());
      continue;
    }
    if (pick < 0.94) {
      const kind = ri(rng, 0, 2);
      if (kind === 0) a.emit(0xc5, directPool());
      else if (kind === 1) a.emit(0xc6 + riSel);
      else a.emit(0xd6 + riSel);
      continue;
    }
    if (pick < 0.97) {
      const kind = ri(rng, 0, 3);
      if (kind === 0) a.emit(0xb4, ri(rng, 0, 255));
      else if (kind === 1) a.emit(0xb5, directPool());
      else if (kind === 2) a.emit(0xb6 + riSel, ri(rng, 0, 255));
      else a.emit(0xb8 + rn, ri(rng, 0, 255));
      a.rel8(`blk${blockIdx}`);
      continue;
    }
    if (rng() < 0.5) a.emit(0xd8 + rn);
    else a.emit(0xd5, directPool());
    a.rel8(`blk${blockIdx}`);
  }
  a.emit(0x02);
  a.abs16('resume'); // 流结束：回 resume 重跑（步骤数固定，状态持续演化）
  // 子程序体（只经调用/返回进入）
  for (const sub of pendingSubs) {
    a.label(sub.label);
    for (const op of sub.ops) {
      if (op === 0) a.emit(0x04); // INC A
      else if (op === 1) a.emit(0x23); // RL A
      else a.emit(0xe4); // CLR A
    }
    a.emit(0x22); // RET
  }
  a.label('data');
  for (let k = 0; k < 64; k++) a.emit(ri(rng, 0, 255));
  a.emit(0x80, 0xfe); // 尾部自旋

  return { hex: encodeHex(a.link()), steps };
}

export function encodeHex(bytes: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const rec = [chunk.length, (i >> 8) & 0xff, i & 0xff, 0x00, ...chunk];
    const sum = rec.reduce((x, y) => x + y, 0) & 0xff;
    const chk = (0x100 - sum) & 0xff;
    out.push(
      ':' +
        rec.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('') +
        chk.toString(16).padStart(2, '0').toUpperCase(),
    );
  }
  out.push(':00000001FF');
  return out.join('\r\n') + '\r\n';
}

/** 清 RAM 循环（约 510 条指令，两边一致） */
const CLEAR_RAM = [0x78, 0xff, 0x76, 0x00, 0xd8, 0xfc]; // MOV R0,#FF; loop: MOV @R0,#0; DJNZ R0,loop（-4 回到 MOV @R0）

/** 直接地址池（避开 PCON/IE/IP/SP/SBUF/SCON/定时器这类会引入外设分歧的 SFR） */
const SWEEP_DIRECTS = [0x20, 0x30, 0x6f, 0x7f, 0x90, 0xe0, 0xf0];

/**
 * 操作码扫描：前置码设置随机状态（含清 RAM），然后执行 1 个被测操作码，尾部自旋。
 * 操作数字节按操作码类别给安全值（跳转类目标都在程序内，程序填 0 填到 0x0FFF，
 * 这样 AJMP/ACALL 各页的目标也落在两边一致的 NOP 海里）。
 */
export function generateSweep(opcode: number, seed: number): GenProgram {
  const rng = makeRng(seed);
  const imm = (): number => ri(rng, 0, 255);
  const dir = (): number => SWEEP_DIRECTS[ri(rng, 0, SWEEP_DIRECTS.length - 1)];
  const bitv = (): number => ri(rng, 0x00, 0x7f);
  const lo5 = opcode & 0x1f;

  // 操作数按类别给安全值；MOVX 不扫（ucsim 的 xram 初值随机、我们无 XRAM，语义单元测试已覆盖）
  let ops: number[] = [];
  let pre: number[] = [];
  let skip = false;
  if (opcode === 0x02) ops = [0x06, 0x50]; // LJMP → 0650h（NOP 海）
  else if (lo5 === 0x01) ops = [0x50]; // AJMP 各页 → 页内 050h
  else if (opcode === 0x12) {
    pre = [0x75, 0x81, 0x08]; // LCALL 需要先有栈
    ops = [0x06, 0x60];
  } else if (lo5 === 0x11) {
    pre = [0x75, 0x81, 0x08];
    ops = [0x60];
  } else if (opcode === 0x22 || opcode === 0x32) {
    // RET/RETI：压安全返回地址 0668h（低字节先压）
    pre = [0x75, 0x81, 0x08, 0x74, 0x68, 0xc0, 0xe0, 0x74, 0x06, 0xc0, 0xe0];
    ops = [];
  } else if ([0x80, 0x40, 0x50, 0x60, 0x70].includes(opcode) || (opcode >= 0xd8 && opcode <= 0xdf)) {
    ops = [0x02]; // SJMP/JC/JNC/JZ/JNZ/DJNZ Rn：跳过下一条（程序内）
  } else if ([0x10, 0x20, 0x30].includes(opcode)) {
    ops = [bitv(), 0x02]; // JBC/JB/JNB bit,rel
  } else if (opcode === 0xd5) {
    ops = [dir(), 0x02]; // DJNZ direct,rel
  } else if (opcode >= 0xb4 && opcode <= 0xbf) {
    ops = opcode === 0xb5 ? [dir(), 0x02] : [imm(), 0x02]; // CJNE 系
  } else if (opcode === 0x90) {
    ops = [imm(), imm()]; // MOV DPTR,#16（不间接访存，随机没事）
  } else if (opcode === 0x83 || opcode === 0x93 || opcode === 0x73) {
    pre = [0x75, 0x82, 0x80, 0x75, 0x83, 0x06]; // MOVC/JMP @A+DPTR：DPTR 锚到 0680h（NOP 海）
    ops = [];
  } else if ([0xe0, 0xe2, 0xe3, 0xf0, 0xf2, 0xf3].includes(opcode)) {
    skip = true; // MOVX：不扫
  } else if (DIR_OPS.has(opcode)) {
    ops = opcode === 0x85 ? [dir(), dir()] : [dir()];
  } else if (BIT_OPS.has(opcode)) {
    ops = [bitv()];
  } else if (DIR_IMM_OPS.has(opcode)) {
    ops = [dir(), imm()]; // MOV dir,#imm / ORL dir,#imm 等（3 字节）
  } else if (IMM_OPS.has(opcode)) {
    ops = [imm()]; // X增Y A,#imm / MOV Rn,#imm 等（2 字节）
  } else {
    ops = []; // 单字节操作码
  }
  if (skip) return { hex: '', steps: 0 };

  const bytes: number[] = [];
  let count = 0;
  const push = (...bs: number[]): void => {
    bytes.push(...bs);
    count++;
  };
  push(...CLEAR_RAM);
  count += 512; // 清零循环实际执行约 512 条指令（2 + 255×2），不能按静态 3 条计
  push(0x74, imm()); // MOV A,#x
  push(0x75, 0xf0, imm()); // MOV B,#x
  push(0x75, 0xd0, ri(rng, 0, 0xf9)); // MOV PSW,#x（随机标志+换组，避开 EA）
  push(0x78, ri(rng, 0x20, 0x6f)); // MOV R0,#x
  push(0x79, ri(rng, 0x20, 0x6f)); // MOV R1,#x
  push(0x7a, imm()); // MOV R2,#x
  push(0x75, 0x30, imm()); // MOV 30h,#x
  push(0x75, 0x31, imm()); // MOV 31h,#x
  push(0x75, 0x6f, imm()); // MOV 6Fh,#x
  push(0x75, 0x90, imm()); // MOV P1,#x
  push(...pre);
  bytes.push(opcode, ...ops);
  count++;
  bytes.push(0x80, 0xfe); // 尾部自旋
  while (bytes.length < 0x1000) bytes.push(0); // 填 0 到页边界外：AJMP/ACALL 各页目标都落在两边一致的 NOP 海
  return { hex: encodeHex(bytes), steps: count };
}

/** 位地址类操作码 */
const BIT_OPS = new Set([0x72, 0x82, 0x92, 0xa0, 0xa2, 0xb0, 0xb2, 0xc2, 0xd2]);
/** 直接地址类操作码（b1 = direct） */
const DIR_OPS = new Set([
  0x05, 0x15, 0x25, 0x35, 0x42, 0x45, 0x52, 0x55, 0x62, 0x65, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b,
  0x8c, 0x8d, 0x8e, 0x8f, 0x95, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xab, 0xac, 0xad, 0xae, 0xaf,
  0xc0, 0xc5, 0xd0, 0xe5, 0xf5,
]);
/** 直接地址 + 立即数类（b1 = direct, b2 = imm） */
const DIR_IMM_OPS = new Set([0x43, 0x53, 0x63, 0x75]);
/** 立即数类操作码（b1 = imm） */
const IMM_OPS = new Set([0x24, 0x34, 0x44, 0x54, 0x64, 0x74, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x7b, 0x7c, 0x7d, 0x7e, 0x7f]);
