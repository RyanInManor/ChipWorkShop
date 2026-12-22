// tests/diff/generator.ts
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var ri = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
var Asm = class {
  bytes = [];
  labels = /* @__PURE__ */ new Map();
  fixups = [];
  emit(...bs) {
    this.bytes.push(...bs);
  }
  label(name) {
    this.labels.set(name, this.bytes.length);
  }
  addrOf(name) {
    const v = this.labels.get(name);
    if (v !== void 0) return v;
    const fb = this.labels.get("resume");
    if (fb === void 0) throw new Error(`\u672A\u5B9A\u4E49\u6807\u7B7E ${name}`);
    return fb;
  }
  rel8(label) {
    this.fixups.push({ at: this.bytes.length, label, kind: "rel8" });
    this.emit(0);
  }
  abs16(label) {
    this.fixups.push({ at: this.bytes.length, label, kind: "abs16" });
    this.emit(0, 0);
  }
  /** AJMP/ACALL：操作码已用 emit 放在最后，目标低 8 位作为操作数；页位回填到操作码 */
  abs11low(label) {
    this.fixups.push({ at: this.bytes.length, label, kind: "abs11low", opAt: this.bytes.length - 1 });
    this.emit(0);
  }
  link() {
    for (const f of this.fixups) {
      const target = this.addrOf(f.label);
      if (f.kind === "rel8") {
        const off = target - (f.at + 1);
        if (off < -128 || off > 127) throw new Error(`rel8 \u8D8A\u754C\uFF1A${f.label}`);
        this.bytes[f.at] = off & 255;
      } else if (f.kind === "abs16") {
        this.bytes[f.at] = target >> 8 & 255;
        this.bytes[f.at + 1] = target & 255;
      } else {
        if (f.opAt === void 0) throw new Error("abs11low \u7F3A\u64CD\u4F5C\u7801\u4F4D\u7F6E");
        const page = target >> 8 & 7;
        this.bytes[f.opAt] = this.bytes[f.opAt] & 31 | page << 5;
        this.bytes[f.at] = target & 255;
      }
    }
    return this.bytes;
  }
};
function generateProgram(seed, steps) {
  const rng = makeRng(seed);
  const a = new Asm();
  const directPool = () => ri(rng, 32, 111);
  const bitPool = () => ri(rng, 0, 127);
  a.emit(2, 1, 0);
  a.label("trampoline");
  for (let i = 0; i < 8; i++) {
    a.emit(1);
    a.abs11low("resume");
  }
  a.label("main");
  a.emit(120, 255);
  a.label("clear");
  a.emit(118, 0);
  a.emit(216, 0);
  a.bytes[a.bytes.length - 1] = a.addrOf("clear") - a.bytes.length & 255;
  a.emit(117, 129, 7);
  a.emit(117, 48, ri(rng, 0, 255));
  a.label("resume");
  let sinceRi = 999;
  let inSub = false;
  let blockIdx = 0;
  let sinceBlock = 0;
  const newBlock = () => {
    blockIdx++;
    sinceBlock = 0;
    const name = `blk${blockIdx}`;
    a.label(name);
    return name;
  };
  a.label("blk0");
  const n = ri(rng, 90, 150);
  for (let i = 0; i < n; i++) {
    if (++sinceBlock >= 10) newBlock();
    if (sinceRi >= 14) {
      a.emit(120, ri(rng, 32, 111));
      a.emit(121, ri(rng, 32, 111));
      sinceRi = 0;
    }
    const pick = rng();
    const rn = ri(rng, 0, 7);
    const riSel = ri(rng, 0, 1);
    if (inSub) {
      const op = ri(rng, 0, 2);
      if (op === 0) a.emit(4);
      else if (op === 1) a.emit(35);
      else a.emit(228);
      a.emit(34);
      inSub = false;
      continue;
    }
    if (pick < 0.06) {
      const label = `sub${i}`;
      if (rng() < 0.5) {
        a.emit(18);
        a.abs16(label);
      } else {
        a.emit(17);
        a.abs11low(label);
      }
      a.label(label);
      inSub = true;
      continue;
    }
    if (pick < 0.12) {
      if (rng() < 0.5) {
        a.emit(128);
        a.rel8(`blk${blockIdx}`);
      } else {
        a.emit(2);
        a.abs16("resume");
      }
      continue;
    }
    if (pick < 0.3) {
      const target = `blk${blockIdx}`;
      const kind = ri(rng, 0, 5);
      const table = [
        [64, [ri(rng, 0, 255)]],
        [80, [ri(rng, 0, 255)]],
        [96, [ri(rng, 0, 255)]],
        [112, [ri(rng, 0, 255)]],
        [32, [bitPool()]],
        [48, [bitPool()]]
      ];
      const [op, rest] = table[kind];
      a.emit(op, ...rest);
      a.rel8(target);
      continue;
    }
    if (pick < 0.36) {
      const trampAddr = a.addrOf("trampoline");
      a.emit(144, trampAddr >> 8 & 255, trampAddr & 255);
      a.emit(116, ri(rng, 0, 7) * 2);
      a.emit(115);
      continue;
    }
    if (pick < 0.42) {
      if (rng() < 0.5) {
        a.emit(116, ri(rng, 2, 17));
        a.emit(131);
        a.emit(128, 16);
        for (let k = 0; k < 16; k++) a.emit(ri(rng, 0, 255));
      } else {
        a.emit(144);
        a.abs16("data");
        a.emit(116, ri(rng, 0, 63));
        a.emit(147);
      }
      continue;
    }
    if (pick < 0.46) {
      if (rng() < 0.6) {
        a.emit(192, 208);
        a.emit(208, 208);
      } else {
        const d = directPool();
        a.emit(192, d);
        a.emit(208, d);
      }
      continue;
    }
    if (pick < 0.52) {
      const b = bitPool();
      const kind = ri(rng, 0, 7);
      const table = [
        [194, b],
        [210, b],
        [178, b],
        [162, b],
        [146, b],
        [16, b],
        [114, b],
        [130, b]
      ];
      const [op, ...rest] = table[kind];
      a.emit(op, ...rest);
      if (kind === 5) a.rel8(`blk${blockIdx}`);
      continue;
    }
    if (pick < 0.58) {
      a.emit(116, ri(rng, 0, 255));
      a.emit(117, 240, ri(rng, 0, 255));
      a.emit(rng() < 0.5 ? 164 : 132);
      continue;
    }
    if (pick < 0.62) {
      const ops = [212, 196, 244, 228, 3, 19, 35, 51];
      a.emit(ops[ri(rng, 0, ops.length - 1)]);
      continue;
    }
    if (pick < 0.78) {
      const family = [
        36,
        37,
        38,
        52,
        53,
        54,
        148,
        149,
        150,
        68,
        69,
        70,
        84,
        85,
        86,
        100,
        101,
        102
      ][ri(rng, 0, 17)];
      if (family === 36 || family === 52 || family === 68 || family === 84 || family === 100) {
        a.emit(family, ri(rng, 0, 255));
      } else if (family === 37 || family === 53 || family === 69 || family === 85 || family === 101) {
        a.emit(family, directPool());
      } else {
        a.emit(family + riSel);
      }
      continue;
    }
    if (pick < 0.84) {
      const kind = ri(rng, 0, 3);
      if (kind === 0) a.emit(4);
      else if (kind === 1) a.emit(20);
      else if (kind === 2) a.emit(5, directPool());
      else a.emit(21, directPool());
      continue;
    }
    if (pick < 0.9) {
      const kind = ri(rng, 0, 9);
      const d = directPool();
      if (kind === 0) a.emit(116, ri(rng, 0, 255));
      else if (kind === 1) a.emit(245, d);
      else if (kind === 2) a.emit(117, d, ri(rng, 0, 255));
      else if (kind === 3) a.emit(133, directPool(), d);
      else if (kind === 4) a.emit(246 + riSel);
      else if (kind === 5) a.emit(118 + riSel, ri(rng, 0, 255));
      else if (kind === 6) a.emit(166 + riSel, directPool());
      else if (kind === 7) a.emit(248 + rn);
      else if (kind === 8) a.emit(120 + rn, ri(rng, 0, 255));
      else a.emit(136 + rn, directPool());
      continue;
    }
    if (pick < 0.94) {
      const kind = ri(rng, 0, 2);
      if (kind === 0) a.emit(197, directPool());
      else if (kind === 1) a.emit(198 + riSel);
      else a.emit(214 + riSel);
      continue;
    }
    if (pick < 0.97) {
      const kind = ri(rng, 0, 3);
      if (kind === 0) a.emit(180, ri(rng, 0, 255));
      else if (kind === 1) a.emit(181, directPool());
      else if (kind === 2) a.emit(182 + riSel, ri(rng, 0, 255));
      else a.emit(184 + rn, ri(rng, 0, 255));
      a.rel8(`blk${blockIdx}`);
      continue;
    }
    if (rng() < 0.5) a.emit(216 + rn);
    else a.emit(213, directPool());
    a.rel8(`blk${blockIdx}`);
  }
  a.emit(2);
  a.abs16("resume");
  a.emit(34);
  a.label("data");
  for (let k = 0; k < 64; k++) a.emit(ri(rng, 0, 255));
  a.emit(128, 254);
  return { hex: encodeHex(a.link()), steps };
}
function encodeHex(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.slice(i, i + 16);
    const rec = [chunk.length, 0, i & 255, 0, ...chunk];
    const sum = rec.reduce((x, y) => x + y, 0) & 255;
    const chk = 256 - sum & 255;
    out.push(
      ":" + rec.map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join("") + chk.toString(16).padStart(2, "0").toUpperCase()
    );
  }
  out.push(":00000001FF");
  return out.join("\r\n") + "\r\n";
}
var CLEAR_RAM = [120, 255, 118, 0, 216, 253];
var SWEEP_DIRECTS = [32, 48, 111, 127, 144, 224, 240];
function generateSweep(opcode, seed) {
  const rng = makeRng(seed);
  const imm = () => ri(rng, 0, 255);
  const dir = () => SWEEP_DIRECTS[ri(rng, 0, SWEEP_DIRECTS.length - 1)];
  const bitv = () => ri(rng, 0, 127);
  const lo5 = opcode & 31;
  let ops = [];
  let pre = [];
  let skip = false;
  if (opcode === 2) ops = [6, 80];
  else if (lo5 === 1) ops = [80];
  else if (opcode === 18) {
    pre = [117, 129, 8];
    ops = [6, 96];
  } else if (lo5 === 17) {
    pre = [117, 129, 8];
    ops = [96];
  } else if (opcode === 34 || opcode === 50) {
    pre = [117, 129, 8, 116, 104, 192, 224, 116, 6, 192, 224];
    ops = [];
  } else if ([128, 64, 80, 96, 112].includes(opcode) || opcode >= 216 && opcode <= 223) {
    ops = [2];
  } else if ([16, 32, 48].includes(opcode)) {
    ops = [bitv(), 2];
  } else if (opcode === 213) {
    ops = [dir(), 2];
  } else if (opcode >= 180 && opcode <= 191) {
    ops = opcode === 181 ? [dir(), 2] : [imm(), 2];
  } else if (opcode === 144) {
    ops = [imm(), imm()];
  } else if (opcode === 131 || opcode === 147 || opcode === 115) {
    pre = [117, 130, 128, 117, 131, 6];
    ops = [];
  } else if ([224, 226, 227, 240, 242, 243].includes(opcode)) {
    skip = true;
  } else if (DIR_OPS.has(opcode)) {
    ops = opcode === 133 ? [dir(), dir()] : [dir()];
  } else if (BIT_OPS.has(opcode)) {
    ops = [bitv()];
  } else if (DIR_IMM_OPS.has(opcode)) {
    ops = [dir(), imm()];
  } else if (IMM_OPS.has(opcode)) {
    ops = [imm()];
  } else {
    ops = [];
  }
  if (skip) return { hex: "", steps: 0 };
  const bytes = [];
  let count = 0;
  const push = (...bs) => {
    bytes.push(...bs);
    count++;
  };
  push(...CLEAR_RAM);
  push(116, imm());
  push(117, 240, imm());
  push(117, 208, ri(rng, 0, 249));
  push(120, ri(rng, 32, 111));
  push(121, ri(rng, 32, 111));
  push(122, imm());
  push(117, 48, imm());
  push(117, 49, imm());
  push(117, 111, imm());
  push(117, 144, imm());
  push(...pre);
  bytes.push(opcode, ...ops);
  count++;
  bytes.push(128, 254);
  while (bytes.length < 4096) bytes.push(0);
  return { hex: encodeHex(bytes), steps: count };
}
var BIT_OPS = /* @__PURE__ */ new Set([114, 130, 146, 160, 162, 176, 178, 194, 210]);
var DIR_OPS = /* @__PURE__ */ new Set([
  5,
  21,
  37,
  53,
  66,
  69,
  82,
  85,
  98,
  101,
  134,
  135,
  136,
  137,
  138,
  139,
  140,
  141,
  142,
  143,
  149,
  166,
  167,
  168,
  169,
  170,
  171,
  172,
  173,
  174,
  175,
  192,
  197,
  208,
  229,
  245
]);
var DIR_IMM_OPS = /* @__PURE__ */ new Set([67, 83, 99, 117]);
var IMM_OPS = /* @__PURE__ */ new Set([36, 52, 68, 84, 100, 116, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127]);
export {
  encodeHex,
  generateProgram,
  generateSweep,
  makeRng
};
