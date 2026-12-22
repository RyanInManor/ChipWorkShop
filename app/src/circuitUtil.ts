/**
 * 电路图的一些通用小工具：算网络、算引脚位置、给元件自动编号、给连线画折线。
 * 只读 CircuitDoc，不改它；改东西统一走 actions.ts。
 */
import { PART_DEFS, junctionDef, JUNCTION_TYPE, type CircuitDoc, type HitArea, type PartDef, type PartInst, type PinRef, type Wire } from '@sncc/circuit';

/** 元件定义：接线点不在 PART_DEFS 里（它不是元件，别进元件库 / 帮助页 / 元件哲理），这里单独认它 */
export function defOf(inst: PartInst): PartDef | undefined {
  if (inst.type === JUNCTION_TYPE) return junctionDef;
  return PART_DEFS[inst.type];
}

export function pinKey(r: PinRef): string {
  return `${r.part}:${r.pin}`;
}

// ───────────────────────── 元件翻转（左右 / 上下镜像）与旋转（每步 90°）─────────────────────────

/** 元件的旋转档位：没写字段（或写得不合法）按不转算 */
export function rotOf(inst: PartInst): 0 | 1 | 2 | 3 {
  const r = inst.rot;
  return r === 1 || r === 2 || r === 3 ? r : 0;
}

/**
 * 元件在画布上实际占的宽高：转了 90° / 270° 时和元件定义里的宽高对调。
 * 占位框的左上角还是 (inst.x, inst.y)——rotateParts 调整过原点，中心原地不动。
 * 画布的选中框、命中框、缩放适配都从这里拿宽高，别直接用 def.size。
 */
export function partSize(inst: PartInst, def: PartDef): { w: number; h: number } {
  const r = rotOf(inst);
  return r === 1 || r === 3 ? { w: def.size.h, h: def.size.w } : { w: def.size.w, h: def.size.h };
}

/**
 * 元件局部坐标（先按 flip 镜像过）→ 占位框局部坐标：绕外框中心顺时针转 rot 个 90°。
 * 转 90°：(x, y) → (高 - y, x)；转 270°：(x, y) → (y, 宽 - x)。w / h 传元件定义里的原始宽高。
 */
function rotateLocal(x: number, y: number, rot: 0 | 1 | 2 | 3, w: number, h: number): [number, number] {
  if (rot === 1) return [h - y, x];
  if (rot === 2) return [w - x, h - y];
  if (rot === 3) return [y, w - x];
  return [x, y];
}

/**
 * 元件所有引脚在画布上的位置（考虑翻转和旋转：先在原外框里按 flip 镜像，再绕外框中心顺时针转 rot 个 90°）。
 * 画布引脚层、走线、吸附、命中都用这一个函数算引脚坐标，别在别处自己写 inst.x + pin.x——
 * 翻转过的元件，引脚在元件局部坐标里是镜像过去的（x → size.w - x）；
 * 旋转过的元件再落到转出来的占位框里（90° 时宽高对调，见 partSize）。
 */
export function pinPositions(inst: PartInst, def: PartDef): Array<{ name: string; label: string; x: number; y: number }> {
  const fh = inst.flip?.h === true;
  const fv = inst.flip?.v === true;
  const rot = rotOf(inst);
  const { w, h } = def.size;
  return def.pins.map((p) => {
    const lx = fh ? w - p.x : p.x;
    const ly = fv ? h - p.y : p.y;
    const [rx, ry] = rotateLocal(lx, ly, rot, w, h);
    return { name: p.name, label: p.label, x: inst.x + rx, y: inst.y + ry };
  });
}

/** 指定名字的引脚在画布上的位置；元件没有这个引脚返回 null */
export function pinPosition(inst: PartInst, def: PartDef | undefined, pin: string): { x: number; y: number } | null {
  if (!def) return null;
  const found = pinPositions(inst, def).find((p) => p.name === pin);
  return found ? { x: found.x, y: found.y } : null;
}

/** 翻转一下元件（同一个轴翻两次等于没翻）；两个方向都不翻时把 flip 字段去掉，存盘干净 */
export function toggleFlip(inst: PartInst, axis: 'h' | 'v'): PartInst {
  const f = { ...(inst.flip ?? {}) };
  if (axis === 'h') f.h = !f.h;
  else f.v = !f.v;
  const { h, v } = f;
  const flip = h || v ? { h, v } : undefined;
  return flip ? { ...inst, flip } : { ...inst, flip: undefined };
}

/**
 * 把元件的 SVG 外观镜像一下：图形整个翻过去，但文字（编号、引脚名、段标号、屏幕上的字）不反着写。
 * 做法：整体包一层镜像 transform；每个 <text> 自己再补一个正好抵消的“反镜像”transform——
 * 文字落在镜像后的位置上、字面还是正的；左右镜像时把 text-anchor 的 start / end 对调，
 * 文字相对引脚的左右关系跟着翻（原在引脚右边的名字翻过来还在引脚“同侧”）。没翻转时原样返回。
 */
export function flipSvgMarkup(svg: string, flip: { h?: boolean; v?: boolean } | undefined, size: { w: number; h: number }): string {
  const fh = flip?.h === true;
  const fv = flip?.v === true;
  if (!fh && !fv) return svg;
  const outer = fh && fv ? `translate(${size.w} ${size.h}) scale(-1 -1)` : fh ? `translate(${size.w} 0) scale(-1 1)` : `translate(0 ${size.h}) scale(1 -1)`;
  const num = (tag: string, attr: string): number => {
    const m = new RegExp(` ${attr}="(-?[\\d.eE+-]+)"`).exec(tag);
    return m ? parseFloat(m[1]) : 0;
  };
  const fixed = svg.replace(/<text\b[^>]*>/g, (tag) => {
    const x = num(tag, 'x');
    const y = num(tag, 'y');
    const steps: string[] = [];
    if (fh) steps.push(`translate(${2 * x} 0) scale(-1 1)`);
    if (fv) steps.push(`translate(0 ${2 * y}) scale(1 -1)`);
    let t = tag;
    if (steps.length) {
      const prev = / transform="([^"]*)"/.exec(t);
      const merged = [...steps, prev?.[1]].filter(Boolean).join(' ');
      t = prev ? t.replace(/ transform="[^"]*"/, ` transform="${merged}"`) : t.replace(/<text/, `<text transform="${merged}"`);
    }
    if (fh) t = t.replace(/ text-anchor="(start|end)"/, (_all, a: string) => ` text-anchor="${a === 'start' ? 'end' : 'start'}"`);
    return t;
  });
  return `<g transform="${outer}">${fixed}</g>`;
}

/**
 * 元件的完整画法（翻转 + 旋转）：flipSvgMarkup 的超集。画布画元件 / 运行态外观统一用这个——
 * 传 `partMarkup(def.svg(inst), inst, def)`（静态外观）或 `partMarkup(stateHtml, inst, def)`（运行态）。
 *
 * 约定和 pinPositions 一致：先在原来的外框里按 flip 镜像，再绕外框中心顺时针转 rot 个 90°。
 * 图形整个转过去，但文字（编号、引脚名、段标号、屏幕上的字）始终正着读——不倒立、不侧躺、不反写：
 *   - 每个 <text> 的 transform 列表补成「反镜像 反旋转 原有 transform」：反旋转绕它自己的锚点转回 -θ，
 *     和外层的 +90° 合成下来是一段平移——文字落在转过去的位置上、字面是正的；
 *     先写反镜像再写反旋转（和矩阵 M⁻¹R⁻¹ 的顺序一致），镜像 + 旋转一起开时字面才不会倒。
 *   - 左右镜像时 text-anchor 的 start / end 对调照旧（文字相对引脚的左右关系跟着翻）。
 * 没翻也没转时原样返回（一个字节都不动）。
 */
export function partMarkup(svg: string, inst: PartInst, def: PartDef): string {
  const rot = rotOf(inst);
  const fh = inst.flip?.h === true;
  const fv = inst.flip?.v === true;
  if (!rot && !fh && !fv) return svg;
  const { w, h } = def.size;
  const num = (tag: string, attr: string): number => {
    const m = new RegExp(` ${attr}="(-?[\\d.eE+-]+)"`).exec(tag);
    return m ? parseFloat(m[1]) : 0;
  };
  const fixed = svg.replace(/<text\b[^>]*>/g, (tag) => {
    const x = num(tag, 'x');
    const y = num(tag, 'y');
    const steps: string[] = [];
    if (fh) steps.push(`translate(${2 * x} 0) scale(-1 1)`);
    if (fv) steps.push(`translate(0 ${2 * y}) scale(1 -1)`);
    if (rot === 1) steps.push(`rotate(-90 ${x} ${y})`);
    else if (rot === 2) steps.push(`rotate(180 ${x} ${y})`);
    else if (rot === 3) steps.push(`rotate(90 ${x} ${y})`);
    let t = tag;
    if (steps.length) {
      const prev = / transform="([^"]*)"/.exec(t);
      const merged = [...steps, prev?.[1]].filter(Boolean).join(' ');
      t = prev ? t.replace(/ transform="[^"]*"/, ` transform="${merged}"`) : t.replace(/<text/, `<text transform="${merged}"`);
    }
    if (fh) t = t.replace(/ text-anchor="(start|end)"/, (_all, a: string) => ` text-anchor="${a === 'start' ? 'end' : 'start'}"`);
    return t;
  });
  // 外层：镜像和旋转各包一层（旋转写在前面，点先过镜像再过旋转，和引脚的算法一致）
  const outer: string[] = [];
  if (rot === 1) outer.push(`translate(${h} 0) rotate(90)`);
  else if (rot === 2) outer.push(`translate(${w} ${h}) rotate(180)`);
  else if (rot === 3) outer.push(`translate(0 ${w}) rotate(-90)`);
  if (fh && fv) outer.push(`translate(${w} ${h}) scale(-1 -1)`);
  else if (fh) outer.push(`translate(${w} 0) scale(-1 1)`);
  else if (fv) outer.push(`translate(0 ${h}) scale(1 -1)`);
  return `<g transform="${outer.join(' ')}">${fixed}</g>`;
}

/** 运行态可点热区（按键、电位器旋钮这些）跟着元件一起镜像：矩形在局部坐标里翻到对称的位置 */
export function flipHitAreas(areas: HitArea[], flip: { h?: boolean; v?: boolean } | undefined, size: { w: number; h: number }): HitArea[] {
  const fh = flip?.h === true;
  const fv = flip?.v === true;
  if (!fh && !fv) return areas;
  return areas.map((a) => ({ ...a, x: fh ? size.w - a.x - a.w : a.x, y: fv ? size.h - a.y - a.h : a.y }));
}

/**
 * 运行态可点热区跟着元件翻转 + 旋转（flipHitAreas 的超集，画布画热区统一用这个）。
 * 矩形的两个角先在原外框里镜像、再旋转到占位框里（和 pinPositions 同一套映射），
 * 取 min / max 得到新的矩形——转 90° / 270° 时矩形宽高跟着对调。没翻没转时原样返回。
 */
export function mapHitAreas(areas: HitArea[], inst: PartInst, def: PartDef): HitArea[] {
  const rot = rotOf(inst);
  const fh = inst.flip?.h === true;
  const fv = inst.flip?.v === true;
  if (!rot && !fh && !fv) return areas;
  const { w, h } = def.size;
  return areas.map((a) => {
    const [x1, y1] = rotateLocal(fh ? w - a.x : a.x, fv ? h - a.y : a.y, rot, w, h);
    const [x2, y2] = rotateLocal(fh ? w - a.x - a.w : a.x + a.w, fv ? h - a.y - a.h : a.y + a.h, rot, w, h);
    return { ...a, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  });
}

/** 可点区域在屏幕上至少这么多像素见方（缩得小时按键、开关也得点得中；和引脚的可按圈「屏幕恒定」一个道理） */
export const MIN_HIT_PX = 28;

/** 「拖着调数值」的那块热区补边之后，要给元件外壳留出至少这么多像素的边（运行态拖外壳 = 挪元件，Q51 2026-12-19） */
export const SHELL_GRAB_PX = 8;

export interface HitAreaShell {
  /** 元件身位（元件局部坐标） */
  w: number;
  h: number;
  /** 外壳上至少留这么宽的边（屏幕像素） */
  px: number;
}

/** 一个元件只有一块「拖着调数值」的热区（电位器）时，补边要给外壳留抓手；别的情况（按键、拨码这些点了才算数）不留 */
export function shellKeepFor(areas: HitArea[], size: { w: number; h: number }): HitAreaShell | undefined {
  return areas.length === 1 && areas[0].action === 'drag' ? { w: size.w, h: size.h, px: SHELL_GRAB_PX } : undefined;
}

/**
 * 把一个元件的可点区域按当前缩放补到屏幕上至少 minPx 像素见方：中心不动，四面对称往外长。
 * 板子例程的电路很大，适合窗口时只有约 41%：一位拨码开关的可点区域在屏幕上只有 11×5 像素、按键 18×13，
 * 基本点不中（作者 2026-12-18：「拨码开关没效果」「大按钮都没效果」）。
 * 同一个元件里挨着的区域（拨码的几位、键盘的行列）互相不让：同一排的左右、同一列的上下，
 * 各自最多长到和邻位的中线——不然补出来的区域叠在一起，点第 2 位会命中第 1 位。
 * 返回的顺序和传入的一样。只管「原本就在同一排 / 同一列」的邻位，斜对角的不限。
 */
export function padHitAreas(areas: HitArea[], scale: number, minPx: number = MIN_HIT_PX, shell?: HitAreaShell): HitArea[] {
  if (areas.length === 0 || !(scale > 0)) return areas;
  const min = minPx / scale; // 换成世界坐标里的最小边长
  const cs = areas.map((a) => ({ x: a.x + a.w / 2, y: a.y + a.h / 2 }));
  return areas.map((a, i) => {
    // 先按最小边长四面往外长（原本就比它大的不动）
    let x0 = cs[i].x - Math.max(a.w, min) / 2;
    let x1 = cs[i].x + Math.max(a.w, min) / 2;
    let y0 = cs[i].y - Math.max(a.h, min) / 2;
    let y1 = cs[i].y + Math.max(a.h, min) / 2;
    for (let j = 0; j < areas.length; j++) {
      if (j === i) continue;
      const b = areas[j];
      const sameRow = a.y < b.y + b.h && b.y < a.y + a.h; // 竖直方向原本有重叠 = 同一排
      const sameCol = a.x < b.x + b.w && b.x < a.x + a.w; // 水平方向原本有重叠 = 同一列
      if (sameRow === sameCol) continue; // 斜对角，或者原本就叠着的：不管
      if (sameRow) {
        const mid = (cs[i].x + cs[j].x) / 2;
        if (cs[j].x < cs[i].x) x0 = Math.max(x0, mid);
        else x1 = Math.min(x1, mid);
      } else {
        const mid = (cs[i].y + cs[j].y) / 2;
        if (cs[j].y < cs[i].y) y0 = Math.max(y0, mid);
        else y1 = Math.min(y1, mid);
      }
    }
    // 只对「拖着调数值」的热区（电位器的旋钮）：补完给外壳留出抓得住的边（shell.px）。不然缩得小时
    // 旋钮块盖满整个身位，运行态就没法拖外壳挪元件（作者 2026-12-19：「还是不能移动时翻转元件」）。
    // 每一对边各自算：原区域 + 两边各留 shell.px 放得下，就最多长到放得下为止；
    // 放不下的（缩得很小，身位比「原区域 + 两边留边」还小，比如 32% 缩放下的电位器）那一对边不许再往外长，
    // 块保持原区域那么大，外壳两边剩多少留多少——总比盖满了抓不到强。原区域本来就占满身位的照旧不动。
    if (shell && a.action === 'drag') {
      const m = shell.px / scale;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      // 外壳本来就没剩边的（热区就是整个身位，两边一共剩不到 1 个单位）：没有外壳可留，这一对边照老办法补
      const capX = (shell.w - a.w) / 2 < 1 ? Infinity : Math.max(2 * Math.min(cx - m, shell.w - m - cx), a.w);
      const capY = (shell.h - a.h) / 2 < 1 ? Infinity : Math.max(2 * Math.min(cy - m, shell.h - m - cy), a.h);
      if (x1 - x0 > capX + 1e-6) {
        x0 = cx - capX / 2;
        x1 = cx + capX / 2;
      }
      if (y1 - y0 > capY + 1e-6) {
        y0 = cy - capY / 2;
        y1 = cy + capY / 2;
      }
    }
    // 被邻位夹着的那一头：长不开就保持原来的位置和大小（别整体挪位压到邻位身上）
    const growX = x1 - x0 > a.w + 1e-6;
    const growY = y1 - y0 > a.h + 1e-6;
    // 两头都不用长：原对象原样交回去（同一个引用，画布的 memo 才认得「没变」）
    if (!growX && !growY) return a;
    return {
      ...a,
      x: growX ? x0 : a.x,
      w: growX ? x1 - x0 : a.w,
      y: growY ? y0 : a.y,
      h: growY ? y1 - y0 : a.h,
    };
  });
}

let idCounter = 0;
export function newId(prefix = 'p'): string {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}`;
}

export interface Net {
  id: number;
  pins: PinRef[];
  power: 'vcc' | 'gnd' | null;
}

export interface Nets {
  nets: Net[];
  /** 引脚键 → 网络号 */
  netOf: Map<string, number>;
  /** 每个引脚上有几根线（画结点圆点用） */
  wireCount: Map<string, number>;
}

/** 算网络：一根线两端的引脚同网；VCC / GND 符号按名字全局相连 */
export function computeNets(doc: CircuitDoc): Nets {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let cur = k;
    for (;;) {
      const p = parent.get(cur);
      if (p === undefined || p === cur) {
        parent.set(cur, cur);
        return cur;
      }
      cur = p;
    }
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const power = new Map<string, 'vcc' | 'gnd'>();
  const wireCount = new Map<string, number>();
  for (const part of doc.parts) {
    const def = defOf(part);
    if (!def) continue;
    for (const pin of def.pins) {
      const k = pinKey({ part: part.id, pin: pin.name });
      find(k);
      // 电源符号：脚名 vcc / gnd，同名全连通
      if ((part.type === 'vcc' || part.type === 'gnd') && (pin.name === 'vcc' || pin.name === 'gnd')) {
        power.set(k, pin.name);
      }
    }
  }
  for (const w of doc.wires) {
    const a = pinKey(w.a);
    const b = pinKey(w.b);
    union(a, b);
    wireCount.set(a, (wireCount.get(a) ?? 0) + 1);
    wireCount.set(b, (wireCount.get(b) ?? 0) + 1);
  }
  // 所有 vcc 符号并成一个网络，gnd 同理
  const byPower: Record<'vcc' | 'gnd', string[]> = { vcc: [], gnd: [] };
  for (const [k, p] of power) byPower[p].push(k);
  for (const list of Object.values(byPower)) {
    for (let i = 1; i < list.length; i++) union(list[0], list[i]);
  }
  const groups = new Map<string, { id: number; pins: PinRef[]; power: 'vcc' | 'gnd' | null }>();
  let nextId = 0;
  const netOf = new Map<string, number>();
  for (const part of doc.parts) {
    const def = defOf(part);
    if (!def) continue;
    for (const pin of def.pins) {
      const ref = { part: part.id, pin: pin.name };
      const k = pinKey(ref);
      const root = find(k);
      let g = groups.get(root);
      if (!g) {
        g = { id: nextId++, pins: [], power: null };
        groups.set(root, g);
      }
      g.pins.push(ref);
      const pw = power.get(k);
      if (pw) g.power = pw;
      netOf.set(k, g.id);
    }
  }
  return { nets: [...groups.values()].sort((a, b) => a.id - b.id), netOf, wireCount };
}

/** 元件的显示名：自己起了名就用它，不然按类型顺序编号（R1、R2…）。接线点不是元件，不编号（返回空串，画布上不飘标号） */
export function labelFor(inst: PartInst, doc: CircuitDoc): string {
  if (inst.type === JUNCTION_TYPE) return '';
  if (inst.label) return inst.label;
  const def = PART_DEFS[inst.type];
  let n = 0;
  for (const p of doc.parts) {
    if (p.type !== inst.type) continue;
    n += 1;
    if (p.id === inst.id) return `${def?.refPrefix ?? p.type}${n}`;
  }
  return `${def?.refPrefix ?? inst.type}?`;
}

/** 下一个自动编号用到几号。接线点不参与编号 */
export function nextLabel(type: string, doc: CircuitDoc): string | undefined {
  const def = PART_DEFS[type];
  if (!def || type === JUNCTION_TYPE) return undefined;
  let n = 0;
  for (const p of doc.parts) if (p.type === type && !p.label) n += 1;
  return `${def.refPrefix}${n + 1}`;
}

/**
 * 两点之间的折线（先走长的那一边），首尾是两个引脚端点。
 * stagger（-2~2）：拐点在中间位置的基础上错开几个 7 像素，见 wireRoute
 */
export function wirePoints(ax: number, ay: number, bx: number, by: number, stagger = 0): Array<[number, number]> {
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dy) < 0.5 || Math.abs(dx) < 0.5) return [[ax, ay], [bx, by]];
  if (Math.abs(dx) >= Math.abs(dy)) {
    const off = Math.max(-Math.abs(dx) / 2 + 6, Math.min(Math.abs(dx) / 2 - 6, stagger * 7));
    const mx = ax + dx / 2 + off;
    return [[ax, ay], [mx, ay], [mx, by], [bx, by]];
  }
  const off = Math.max(-Math.abs(dy) / 2 + 6, Math.min(Math.abs(dy) / 2 - 6, stagger * 7));
  const my = ay + dy / 2 + off;
  return [[ax, ay], [ax, my], [bx, my], [bx, by]];
}

/** 把字符串散列成一个小整数（给走线的拐点错位用：同一个编号每次算出来都一样） */
function hashOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 一根连线实际经过的点：有指定拐点（wire.via）就照拐点走，没有就自动走线。
 * 自动走线时拐点按连线编号稍微错开：同样的两列引脚之间连多根线时，
 * 竖段（或横段）不会全部叠在一起、看着像连成一片。
 * 参数只要 id 和 via 两个字段——拖线预览时还没造出正式的 Wire，传 { id } 就能算出和松手后完全一样的形状。
 */
export function wireRoute(w: { id: string; via?: Array<[number, number]> }, a: { x: number; y: number }, b: { x: number; y: number }): Array<[number, number]> {
  if (w.via && w.via.length) return [[a.x, a.y], ...w.via, [b.x, b.y]];
  return wirePoints(a.x, a.y, b.x, b.y, (hashOf(w.id) % 5) - 2);
}

export function pathOf(pts: Array<[number, number]>): string {
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
}

/** 点到折线的最短距离（点选用） */
export function distToPolyline(px: number, py: number, pts: Array<[number, number]>): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy;
    let t = len2 ? ((px - x1) * vx + (py - y1) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dx = px - (x1 + t * vx);
    const dy = py - (y1 + t * vy);
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

// ───────────────────────── 连线的拐点（via）编辑 ─────────────────────────
// 约定：折线 pts = [引脚a, ...拐点, 引脚b]（wireRoute 的返回值）。
// 拐点只影响画法，电气连接只看 a / b 两个引脚——怎么拖都不会改变电路。

export type Pt = [number, number];

/** 拐点吸附的网格：10 个画布单位（引脚间距是 20，10 正好半格）；按住 Alt 时界面侧不调用它 */
export const VIA_GRID = 10;

export function snapGrid(v: number, g: number = VIA_GRID): number {
  return Math.round(v / g) * g;
}

/** 折线是横平竖直的才算“段”：返回段的走向（h 横 / v 竖），斜段返回 null */
function axisOf(p1: Pt, p2: Pt): 'h' | 'v' | null {
  if (Math.abs(p1[1] - p2[1]) < 0.5) return 'h';
  if (Math.abs(p1[0] - p2[0]) < 0.5) return 'v';
  return null;
}

/**
 * 折线里有没有斜段（容差和 axisOf 同一个口径：一段 dx、dy 都 ≥ 0.5 就算斜）。
 * 「帮我整理」拿它把斜线算成要整理的；测试也用它守「挪完元件每段都横平竖直」。
 */
export function hasSlantSeg(pts: Pt[]): boolean {
  for (let i = 1; i < pts.length; i++) {
    if (Math.abs(pts[i][0] - pts[i - 1][0]) >= 0.5 && Math.abs(pts[i][1] - pts[i - 1][1]) >= 0.5) return true;
  }
  return false;
}

function samePt(p1: Pt, p2: Pt): boolean {
  return Math.abs(p1[0] - p2[0]) < 0.5 && Math.abs(p1[1] - p2[1]) < 0.5;
}

/**
 * 把折线的中间点物化成可编辑的拐点列表（自动走线 → 手动走线的第一步）。
 * 自动线的中间点是算出来的，要拖它之前先照抄一份存进 via，之后它就归用户管了。
 */
export function materializeVia(pts: Pt[]): Pt[] {
  return pts.slice(1, -1).map(([x, y]) => [x, y] as Pt);
}

/** 折线上离 q 最近的段（0 = 首段）；返回段号和距离（画布单位）。空折线返回 null */
export function nearestSegment(pts: Pt[], qx: number, qy: number): { index: number; dist: number } | null {
  let best = -1;
  let bd = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i - 1];
    const [x2, y2] = pts[i];
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy;
    let t = len2 ? ((qx - x1) * vx + (qy - y1) * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(qx - (x1 + t * vx), qy - (y1 + t * vy));
    if (d < bd) {
      bd = d;
      best = i - 1;
    }
  }
  return best < 0 ? null : { index: best, dist: bd };
}

/**
 * 第 seg 段能不能整段平移：首段 / 末段焊死在引脚上不能动，斜段（拖动中的临时形状）也不能。
 * 能平移的段是“两头都不是引脚”的横段 / 竖段。
 */
export function segmentShiftable(pts: Pt[], seg: number): boolean {
  if (seg < 1 || seg > pts.length - 3) return false;
  return axisOf(pts[seg], pts[seg + 1]) !== null;
}

/** 在第 seg 段的点击处插一个拐点（q 应先吸附好），返回新的拐点列表。插在直段上时点和线重合，之后拖它才弯 */
export function insertViaAt(pts: Pt[], seg: number, q: Pt): Pt[] {
  const via = materializeVia(pts);
  via.splice(Math.max(0, Math.min(seg, via.length)), 0, [q[0], q[1]]);
  return via;
}

/**
 * 把第 seg 段整体平移 delta（横段上下移、竖段左右移），自动补两个拐点保持横平竖直，返回新的拐点列表。
 * 比如 Z 形自动线把中间横段往下挪 20：横段挪到新位置，两头各补一小段竖线接回原来的路径。
 */
export function shiftViaSegment(pts: Pt[], seg: number, delta: number): Pt[] {
  const via = materializeVia(pts);
  if (seg < 0 || seg >= pts.length - 1) return via;
  const p1 = pts[seg];
  const p2 = pts[seg + 1];
  const axis = axisOf(p1, p2);
  if (!axis) return via;
  const n1: Pt = axis === 'v' ? [p1[0] + delta, p1[1]] : [p1[0], p1[1] + delta];
  const n2: Pt = axis === 'v' ? [p2[0] + delta, p2[1]] : [p2[0], p2[1] + delta];
  via.splice(Math.max(0, Math.min(seg, via.length)), 0, n1, n2);
  return via;
}

/** 去掉相邻的重复点；三个点连成一条横线 / 竖线时去掉中间那个（线看起来一模一样，拐点列表更干净） */
function tidyPoints(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && samePt(last, p)) continue;
    out.push([p[0], p[1]]);
    while (out.length >= 3) {
      const [q1, q2, q3] = out.slice(-3);
      const straight = (Math.abs(q1[0] - q2[0]) < 0.5 && Math.abs(q2[0] - q3[0]) < 0.5) || (Math.abs(q1[1] - q2[1]) < 0.5 && Math.abs(q2[1] - q3[1]) < 0.5);
      if (!straight) break;
      out.splice(out.length - 2, 1);
    }
  }
  return out;
}

/**
 * 拖完拐点后把折线整理回横平竖直：斜段在“长的那一边”补一个拐点（和自动走线 wirePoints 的习惯一致），
 * 再去掉重复 / 共线的点。返回新的拐点列表；空数组表示可以直接回到自动走线。
 */
export function orthogonalizeVia(via: Pt[], a: { x: number; y: number }, b: { x: number; y: number }): Pt[] {
  const pts: Pt[] = [[a.x, a.y], ...via.map(([x, y]) => [x, y] as Pt), [b.x, b.y]];
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i];
    const last = out[out.length - 1];
    if (samePt(last, cur)) continue;
    const dx = Math.abs(cur[0] - last[0]);
    const dy = Math.abs(cur[1] - last[1]);
    if (dx >= 0.5 && dy >= 0.5) {
      // 斜段：先走长的那一边补一个直角拐点
      out.push(dx >= dy ? [cur[0], last[1]] : [last[0], cur[1]]);
    }
    out.push([cur[0], cur[1]]);
  }
  const tidied = tidyPoints(out);
  return tidied.length <= 2 ? [] : tidied.slice(1, -1).map(([x, y]) => [x, y] as Pt);
}

/**
 * 挪过元件之后，把带拐点的线的首 / 末拐点重新“挂”回引脚的横 / 竖延长线上（中间拐点不动）。
 * fixA：引脚 a 所在的元件挪过了 → 调整第一个拐点；fixB 同理调最后一个。
 * 挂法（old 传了旧引脚位置时，2026-12-18 斜段修复）：看挪之前那段「引脚 → 拐点」是横着走还是竖着走，
 * 保住那根轴——原来横着出去就贴 y（拐点 x 保持和出段共用的那个 x）、竖着出去就贴 x。
 * 例程手排的“横着出去 → 竖着走 → 横着进”挪完元件还是同样的走法；以前按「哪个距离近」选轴，
 * 选错轴时邻段一头变了另一头没变，挪 p2 会让流水灯 w86 变成 `M-94 268 L-94 122 L14 230 L28 230` 那样的斜线。
 * old 没传（或旧的进 / 出段本身是斜的 / 退化和拐点重合）时按老办法：离横线近贴横线、离竖线近贴竖线
 * （circuit-edit.test.ts 钉着这几种输出的老行为）。
 * 返回新的拐点列表；空数组表示这条线已经不用拐点了（直接回到自动走线）。
 */
export function reanchorVia(
  via: Pt[],
  a: { x: number; y: number },
  b: { x: number; y: number },
  fixA: boolean,
  fixB: boolean,
  old?: { a?: { x: number; y: number } | null; b?: { x: number; y: number } | null },
): Pt[] {
  if (!via.length || (!fixA && !fixB)) return via.map(([x, y]) => [x, y] as Pt);
  const pts: Pt[] = [[a.x, a.y], ...via.map(([x, y]) => [x, y] as Pt), [b.x, b.y]];
  // 挂回一个拐点：旧段（p0 → 拐点挪之前的位置）有明确的横 / 竖走向就保住那根轴，
  // 没有旧位置或旧段本身不横不竖，就按老办法贴近的那根
  const anchor = (p0: { x: number; y: number } | null | undefined, v: Pt, at: { x: number; y: number }): void => {
    if (p0) {
      const dx = Math.abs(v[0] - p0.x);
      const dy = Math.abs(v[1] - p0.y);
      if (dy >= 0.5 && dx < 0.5) {
        v[0] = at.x; // 原来竖着进出：保住竖
        return;
      }
      if (dx >= 0.5 && dy < 0.5) {
        v[1] = at.y; // 原来横着进出：保住横
        return;
      }
    }
    if (Math.abs(v[0] - at.x) <= Math.abs(v[1] - at.y)) v[0] = at.x;
    else v[1] = at.y;
  };
  if (fixA) anchor(old?.a, pts[1], a);
  if (fixB) anchor(old?.b, pts[pts.length - 2], b);
  const tidied = tidyPoints(pts);
  return tidied.length <= 2 ? [] : tidied.slice(1, -1).map(([x, y]) => [x, y] as Pt);
}

/** 翻转元件时拐点跟着元件一起镜像（关于元件外框中心），线相对元件的绕法不变 */
export function mirrorVias(via: Pt[], cx: number, cy: number, axis: 'h' | 'v'): Pt[] {
  return via.map(([x, y]) => (axis === 'h' ? [Math.round(2 * cx - x), Math.round(y)] : [Math.round(x), Math.round(2 * cy - y)]) as Pt);
}

/** 旋转元件时拐点跟着元件一起转：绕元件中心顺时针（dir = 1）或逆时针（dir = -1）转 90°，线相对元件的绕法不变 */
export function rotateVias(via: Pt[], cx: number, cy: number, dir: 1 | -1): Pt[] {
  return via.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    return dir === 1 ? ([Math.round(cx - dy), Math.round(cy + dx)] as Pt) : ([Math.round(cx + dy), Math.round(cy - dx)] as Pt);
  });
}

/**
 * 元件翻 / 转之后，接在这些元件上、带手排拐点的线该怎么改（rewireAfterFlip / rewireAfterRotate 的共用骨架）。
 *  - 脚没挪位置的线不动：竖着的灯左右翻，两个脚还在原处，照旧把拐点镜像的话线会绕到另一边去
 *    （12-16 实测：灯上方的线变成“斜着甩出去再折回来”，灯下面的线反过来穿过灯身）
 *  - 脚挪了的线：拐点跟着元件翻 / 转（remap 拿元件外框中心和这根线的旧拐点，返回新拐点），
 *    再按挪元件的办法把首尾挂回引脚的横 / 竖线上，最后把剩下的斜段补成直角
 *    （另一头的元件没动，它那一侧照旧是横平竖直的）
 *  - 整理完不再需要拐点的线，去掉 via（回到自动走线）
 * 没有手排拐点的线（自动走线）不在这里管：画的时候端点自己跟到新引脚位置。
 */
function rewireChanged(before: PartInst[], after: PartInst[], wires: Wire[], changed: Set<string>, remap: (via: Pt[], cx: number, cy: number) => Pt[]): Wire[] {
  if (!changed.size) return wires;
  const prevOf = new Map(before.map((p) => [p.id, p] as const));
  const nextOf = new Map(after.map((p) => [p.id, p] as const));
  const pos = (inst: PartInst | undefined, pin: string) => (inst ? pinPosition(inst, defOf(inst), pin) : null);
  const movedEnd = (r: PinRef): boolean => {
    if (!changed.has(r.part)) return false;
    const p0 = pos(prevOf.get(r.part), r.pin);
    const p1 = pos(nextOf.get(r.part), r.pin);
    return !p0 || !p1 || p0.x !== p1.x || p0.y !== p1.y;
  };
  return wires.map((w) => {
    if (!w.via || !w.via.length) return w;
    const fixA = movedEnd(w.a);
    const fixB = movedEnd(w.b);
    if (!fixA && !fixB) return w;
    const refPart = nextOf.get(changed.has(w.a.part) ? w.a.part : w.b.part);
    const def = refPart ? defOf(refPart) : undefined;
    const a = pos(nextOf.get(w.a.part), w.a.pin);
    const b = pos(nextOf.get(w.b.part), w.b.pin);
    if (!refPart || !def || !a || !b) return w;
    // 外框中心：旋转过的元件原点被 rotateParts 挪过、占位宽高对调，中心要用 partSize 算——
    // 中心点在转 / 翻前后是同一个（rotateParts 保证），拐点就绕着它转
    const ps = partSize(refPart, def);
    const cx = refPart.x + ps.w / 2;
    const cy = refPart.y + ps.h / 2;
    const via = orthogonalizeVia(reanchorVia(remap(w.via, cx, cy), a, b, fixA, fixB), a, b);
    if (!via.length) {
      const { via: _drop, ...rest } = w;
      return rest as Wire;
    }
    return { ...w, via };
  });
}

/**
 * 元件翻转之后，接在这些元件上、带手排拐点的线该怎么改（纯函数，flipParts 调它）。
 * 拐点跟着元件镜像，细节见 rewireChanged。
 */
export function rewireAfterFlip(before: PartInst[], after: PartInst[], wires: Wire[], flipped: Set<string>, axis: 'h' | 'v'): Wire[] {
  return rewireChanged(before, after, wires, flipped, (via, cx, cy) => mirrorVias(via, cx, cy, axis));
}

/**
 * 元件旋转之后，接在这些元件上、带手排拐点的线该怎么改（纯函数，rotateParts 调它）。
 * 拐点跟着元件朝同一个方向转 90°，细节见 rewireChanged——和翻转共用同一套
 * 「脚没挪不动 / 挪了跟着走、首尾挂回引脚延长线、斜段补直角、不用拐点了就回到自动走线」的规矩。
 */
export function rewireAfterRotate(before: PartInst[], after: PartInst[], wires: Wire[], rotated: Set<string>, dir: 1 | -1): Wire[] {
  return rewireChanged(before, after, wires, rotated, (via, cx, cy) => rotateVias(via, cx, cy, dir));
}

/**
 * 把一个元件转一个方向（纯函数，rotateParts 对每个选中元件调它）：rot 加减 1（对 4 取模），
 * 转 4 次等于没转，回到 0 时把 rot 字段去掉（存盘干净）；
 * 转 90° / 270° 占位宽高对调，原点相应挪半个差值，让元件的中心原地不动（还站在原地）。
 */
export function rotateInst(inst: PartInst, def: PartDef, dir: 1 | -1): PartInst {
  const rot = (((((inst.rot ?? 0) as number) + dir) % 4) + 4) % 4;
  const before = partSize(inst, def); // 转之前的占位（按旧 rot）
  const { w, h } = def.size;
  const after = rot === 1 || rot === 3 ? { w: h, h: w } : { w, h }; // 转之后的占位（按新 rot，对照定义的原始宽高）
  const base: PartInst = {
    ...inst,
    x: Math.round(inst.x + (before.w - after.w) / 2),
    y: Math.round(inst.y + (before.h - after.h) / 2),
  };
  if (!rot) {
    const { rot: _drop, ...rest } = base;
    return rest as PartInst;
  }
  return { ...base, rot: rot as 1 | 2 | 3 };
}

// ───────────────────────── 画布机动性（Q15，2026-12-18）：纯函数，画布每帧调它们 ─────────────────────────

/**
 * 拖着东西贴近画布边缘时的自动平移速度（屏幕像素 / 秒）。
 * x / y 是此刻鼠标的窗口坐标，rect 是画布的位置；离哪条边不足 edgePx 就往哪边平移，
 * 越靠边越快（线性加到 maxSpeed 封顶），拖出画布外按边缘速度封顶。四角两个方向同时给。
 * 返回 { vx, vy }：每秒多少像素，画布的动画帧拿它乘一帧的时长。
 */
export function edgePanVelocity(
  x: number,
  y: number,
  rect: { left: number; top: number; right: number; bottom: number },
  edgePx: number,
  maxSpeed: number,
): { vx: number; vy: number } {
  // dist 是到这条边的距离（往画布里量为正，拖出去是负）；ramp：贴着边最快，往里 24px 线性减到 0
  const ramp = (dist: number): number => Math.max(0, Math.min(1, (edgePx - dist) / edgePx));
  let vx = 0;
  let vy = 0;
  if (x - rect.left < edgePx) vx -= maxSpeed * ramp(x - rect.left);
  if (rect.right - x < edgePx) vx += maxSpeed * ramp(rect.right - x);
  if (y - rect.top < edgePx) vy -= maxSpeed * ramp(y - rect.top);
  if (rect.bottom - y < edgePx) vy += maxSpeed * ramp(rect.bottom - y);
  return { vx, vy };
}

/**
 * 平移 / 缩放之后的画布坐标 → 世界坐标（画布自己的 toWorld 用的是 SVG 矩阵，自动平移的动画帧里
 * 画面刚挪还没重渲染，矩阵是旧的——这里按「平移缩放后的视图」直接算，两个算法平时一致）。
 * px / py 是相对画布左上角的坐标；v 是那一帧的视图。
 */
export function viewWorldAt(v: { x: number; y: number; scale: number }, px: number, py: number): { x: number; y: number } {
  return { x: (px - v.x) / v.scale, y: (py - v.y) / v.scale };
}

/**
 * Shift + 点击元件时的加选 / 减选（纯函数）：已经选着就去掉它（其余保持），没选着就加进去。
 * 不改传入的数组（画布拿它的返回值当新选择）。
 */
export function toggleInSelection(cur: string[], id: string): string[] {
  return cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id];
}

/**
 * 全选（Ctrl+A）该选中的元件编号：接线点不算——它不是元件，跟着连线走，删连线时自动清理。
 */
export function allPartIds(doc: CircuitDoc): string[] {
  return doc.parts.filter((p) => p.type !== JUNCTION_TYPE).map((p) => p.id);
}

/**
 * 框选（marquee）圈中的元件编号：外框和选框相交的才算，接线点不算（2026-12-18 Q41：
 * 以前接线点也被算进「选中了 N 个元件」，画布上 4 个元件、面板说 5）。接给单测用。
 */
export function marqueePick(doc: CircuitDoc, x0: number, y0: number, x1: number, y1: number): string[] {
  const ids: string[] = [];
  for (const inst of doc.parts) {
    if (inst.type === JUNCTION_TYPE) continue;
    const def = defOf(inst);
    if (!def) continue;
    const ps = partSize(inst, def);
    if (inst.x <= x1 && inst.x + ps.w >= x0 && inst.y <= y1 && inst.y + ps.h >= y0) ids.push(inst.id);
  }
  return ids;
}

/**
 * 把视野正好框住一块范围（「缩放到选中」用；和适应整图同一套算法，只是范围和倍数上限不一样）。
 * vw / vh 是画布的宽高，pad 是四周留白，倍数限制在 [minScale, maxScale]。
 * 返回的 { x, y, scale } 直接给视图：范围在画面里居中、四周各留 pad 像素。
 */
export function fitViewTo(
  b: { minX: number; minY: number; maxX: number; maxY: number },
  vw: number,
  vh: number,
  opts: { pad: number; minScale: number; maxScale: number },
): { x: number; y: number; scale: number } {
  const w = Math.max(1, b.maxX - b.minX);
  const h = Math.max(1, b.maxY - b.minY);
  const scale = Math.max(opts.minScale, Math.min(opts.maxScale, (vw - opts.pad * 2) / w, (vh - opts.pad * 2) / h));
  return {
    scale,
    x: (vw - w * scale) / 2 - b.minX * scale,
    y: (vh - h * scale) / 2 - b.minY * scale,
  };
}

// ── 画布注记（doc.notes）的排版（Q15：以前整张画布没有任何地方画它）──

/** 一个字的显示宽度（em 为单位）：中日韩全角字算 1，半角算 0.55。折行和卡片宽度都用它估 */
export function noteCharUnits(ch: string): number {
  return /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F\u2014\u2026]/.test(ch) ? 1 : 0.55;
}

/** 一行文字按显示宽度折行：全角字可以在任意字后断，半角尽量凑整；文字里带换行的照断 */
export function wrapNote(text: string, maxUnits: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let cur = '';
    let curU = 0;
    for (const ch of para) {
      const u = noteCharUnits(ch);
      if (curU + u > maxUnits && cur) {
        out.push(cur.trimEnd());
        cur = ch === ' ' ? '' : ch;
        curU = ch === ' ' ? 0 : u;
      } else {
        cur += ch;
        curU += u;
      }
    }
    out.push(cur.trimEnd());
  }
  return out.length ? out : [''];
}

/** 注记卡片的字号 / 内边距 / 行高（世界单位）：渲染和「适应整图」算范围用的是同一份 */
export const NOTE_FONT = 18;
export const NOTE_PAD = 8;
export const NOTE_LINE = 1.5;

/** 一条注记的排版结果：折好行、卡片多宽多高（不含内边距） */
export function noteLayout(n: { text: string }): { lines: string[]; w: number; h: number } {
  const lines = wrapNote(n.text, 16);
  const units = Math.max(1, ...lines.map((line) => [...line].reduce((u, ch) => u + noteCharUnits(ch), 0)));
  return { lines, w: units * NOTE_FONT, h: lines.length * NOTE_FONT * NOTE_LINE };
}

/** 一条注记卡片占的范围（世界坐标，含内边距）：适应整图时把注记也算进「要看得见的范围」 */
export function noteBox(n: { x: number; y: number; text: string }): { minX: number; minY: number; maxX: number; maxY: number } {
  const L = noteLayout(n);
  return { minX: n.x - NOTE_PAD, minY: n.y - NOTE_PAD, maxX: n.x + L.w + NOTE_PAD, maxY: n.y + L.h + NOTE_PAD };
}
