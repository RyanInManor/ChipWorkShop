/**
 * 右侧：调试面板。分组卡片：CPU / 口线电平 / 定时器·串口·中断 / 变量 / 片内 RAM。
 * 性能（Q1 的建议）：按区块拆订阅——CPU、口线、外设各自订仿真帧；变量和 RAM 主要跟着
 * 4 次/秒的内存转储（useMem）走，只有 SFR 位变量才看帧；行组件全部 memo，属性全是原始值，
 * 没变的行不重渲染。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { McuSnapshot } from '@sncc/mcs51';
import type { SymbolEntry } from '@sncc/protocol';
import { sim } from '../sim/client';
import { appStore, useApp, useMem, useSim } from '../store';
import './debugPanel.css';

const h2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const h4 = (n: number): string => n.toString(16).toUpperCase().padStart(4, '0');
/** 十六进制后面的十进制括注（和定时器计数的样式统一，R06 #12：学生看 0x3F 反应不过来是 63） */
const dec = (n: number): string => `（${n}）`;
const bit = (v: number, b: number): boolean => ((v >> b) & 1) === 1;
/** 256 个字节值的两位十六进制，RAM 渲染每帧都用，提前算好 */
const BYTE_HEX = Array.from({ length: 256 }, (_, i) => h2(i));

const P3_NAMES = ['RXD', 'TXD', 'INT0', 'INT1', 'T0', 'T1', 'WR', 'RD'];
const TIMER_MODES = ['13 位定时/计数', '16 位定时/计数', '8 位自动重装', '双 8 位（仅 T0）'];
const SERIAL_MODES = ['0：同步移位寄存器', '1：8 位 UART', '2：9 位 UART（固定波特率）', '3：9 位 UART'];

export function fmtTime(cycles: number, clockHz: number): string {
  const sec = (cycles * 12) / clockHz;
  if (sec < 1e-3) return `${(sec * 1e6).toFixed(0)} µs`;
  if (sec < 1) return `${(sec * 1e3).toFixed(2)} ms`;
  return `${sec.toFixed(2)} s`;
}

/** 串口波特率换算（和 STC89C52RC 手册一致）。输入全是原始值，方便 useMemo */
function baudOf(scon: number, pcon: number, t2con: number, rcap2h: number, rcap2l: number, th1: number, tl1: number, tmod: number, clockHz: number): string {
  const mode = (bit(scon, 7) ? 2 : 0) | (bit(scon, 6) ? 1 : 0);
  const smod = bit(pcon, 7) ? 2 : 1;
  if (mode === 0) return `${(clockHz / 12 / 1000).toFixed(0)} kbps（固定）`;
  if (mode === 2) return `${(clockHz / (bit(pcon, 7) ? 32 : 64) / 1000).toFixed(1)} kbps（固定）`;
  const useT2 = bit(t2con, 5) || bit(t2con, 4);
  if (useT2) {
    const rc = (rcap2h << 8) | rcap2l;
    return rc < 0xffff ? `${(clockHz / (16 * (65536 - rc))).toFixed(0)} bps` : '—';
  }
  const t1mode = (tmod >> 4) & 3;
  if (t1mode === 2) return `${((clockHz / (12 * 32 * (256 - th1))) * smod).toFixed(0)} bps`;
  if (t1mode === 1) {
    const n = (th1 << 8) | tl1;
    return n < 0xffff ? `${((clockHz / (12 * 32 * (65536 - n))) * smod).toFixed(0)} bps` : '—';
  }
  return '—（T1 没配成波特率发生器）';
}

/* ───────── 小组件 ───────── */

const Chip = memo(function Chip({ on, label, title }: { on: boolean; label: string; title?: string }) {
  return (
    <span className={`chip ${on ? 'on' : ''}`} title={title}>
      {label}
    </span>
  );
});

/** 状态胶囊：on / off 各配一句中文，悬停能看懂这个位是什么意思 */
const Flag = memo(function Flag({ on, label, onText, offText }: { on: boolean; label: string; onText: string; offText: string }) {
  return (
    <span className={`chip ${on ? 'on' : ''}`} title={`${label} = ${on ? 1 : 0}：${on ? onText : offText}`}>
      {label}
    </span>
  );
});

/* ───────── 顶部一条：PC / 所在行 / 已运行 ───────── */

const DebugHead = memo(function DebugHead() {
  const { snapshot: s, line } = useSim();
  const clockHz = useApp((st) => st.project.clockHz);
  // 行号映射不到（启动代码、延时/库函数）时不再只给一个「—」：把 PC 报出来，
  // 学生至少知道程序还活着、停在哪段（R06 #8）
  const where = line !== null && line !== undefined ? `第 ${line} 行` : s ? `程序区 0x${h4(s.pc)}（延时 / 库函数）` : '—';
  return (
    <div className="debug-head">
      <span>
        PC <b>0x{s ? h4(s.pc) : '----'}</b>
      </span>
      <span>
        所在行 <b>{where}</b>
      </span>
      <span>
        已运行 <b>{s ? fmtTime(s.cycles, clockHz) : '—'}</b>
      </span>
    </div>
  );
});

/* ───────── CPU ───────── */

const CpuSection = memo(function CpuSection() {
  const { snapshot: s } = useSim();
  if (!s) return <div className="dbg-sec-empty dim">等仿真跑起来后显示寄存器。</div>;
  return (
    <>
      <div className="dbg-kv-grid">
        <span className="dbg-kv" title="PC：程序现在执行到哪一条指令（地址）">
          PC <b>0x{h4(s.pc)}</b>
        </span>
        <span className="dbg-kv" title="ACC：累加器，运算大多经过它">
          ACC <b>0x{h2(s.acc)}</b>
          {dec(s.acc)}
        </span>
        <span className="dbg-kv" title="B：乘除法用的寄存器，平时可以当普通变量用">
          B <b>0x{h2(s.b)}</b>
          {dec(s.b)}
        </span>
        <span className="dbg-kv" title="PSW：程序状态字（进位 / 溢出 / 奇偶这些标志都在里面）">
          PSW <b>0x{h2(s.psw)}</b>
          {dec(s.psw)}
        </span>
        <span className="dbg-kv" title="SP：堆栈指针，指着栈顶在片内 RAM 的哪个字节">
          SP <b>0x{h2(s.sp)}</b>
          {dec(s.sp)}
        </span>
        <span className="dbg-kv" title="DPTR：16 位地址指针（查表、访问外部地址用）">
          DPTR <b>0x{h4(s.dptr)}</b>
          {dec(s.dptr)}
        </span>
      </div>
      <div className="dbg-flags">
        <Flag on={s.flags.cy} label="CY" onText="上次运算往高位进（借）了一位" offText="上次运算没有进位" />
        <Flag on={s.flags.ac} label="AC" onText="低四位往高四位进了一位（BCD 运算调整用）" offText="低四位没有进位" />
        <Flag on={s.flags.ov} label="OV" onText="有符号运算溢出了（结果装不下）" offText="没有溢出" />
        <Flag on={s.flags.p} label="P" onText="ACC 里 1 的个数是奇数" offText="ACC 里 1 的个数是偶数" />
      </div>
      {s.halted && <Chip on label="掉电停机" title="程序执行了掉电指令，整个芯片停住了，复位才能继续" />}
      {s.idle && <Chip on label="空闲" title="CPU 暂停了，但定时器和串口还在走，有中断就会被叫醒" />}
    </>
  );
});

/* ───────── 口线电平 ───────── */

const PortRow = memo(function PortRow({ idx, latch, pin }: { idx: number; latch: number; pin: number }) {
  return (
    <div className="dbg-port-row">
      <span className="dbg-port-name">P{idx}</span>
      <span className="dbg-port-hex">
        锁存 <b>0x{h2(latch)}</b>
        {dec(latch)}
      </span>
      <span className="dbg-port-hex">
        引脚 <b>0x{h2(pin)}</b>
        {dec(pin)}
      </span>
      <span className="bits">
        {[7, 6, 5, 4, 3, 2, 1, 0].map((b) => {
          const on = bit(pin, b);
          const alt = idx === 3 ? `，第二功能 ${P3_NAMES[b]}` : '';
          return (
            <i
              key={b}
              className={on ? 'hi' : 'lo'}
              title={`P${idx}.${b}${alt}：锁存 ${bit(latch, b) ? 1 : 0} / 引脚 ${on ? 1 : 0}，电压约 ${on ? '4.98' : '0.02'}V`}
            >
              {b}
            </i>
          );
        })}
      </span>
    </div>
  );
});

const PortsSection = memo(function PortsSection() {
  const { snapshot: s } = useSim();
  if (!s) return <div className="dbg-sec-empty dim">等仿真跑起来后显示口线电平。</div>;
  return (
    <>
      {s.ports.map((p, i) => (
        <PortRow key={i} idx={i} latch={p.latch} pin={p.pin} />
      ))}
      <div className="dim small">
        亮的位 = 引脚是高电平。悬停看每一位的锁存值、引脚值和电压。P3 每个脚还有第二功能（7→0）：{P3_NAMES.join(' ')}。
      </div>
    </>
  );
});

/* ───────── 定时器 · 串口 · 中断 ───────── */

function TimerChips(props: { n: 0 | 1; tcon: number; running: boolean; overflow: boolean }) {
  const { n, running, overflow } = props;
  return (
    <>
      <Flag
        on={running}
        label={`TR${n}`}
        onText={`T${n} 正在计数`}
        offText={`T${n} 停着（把 TR${n} 置 1 才开始计数）`}
      />
      <Flag
        on={overflow}
        label={`TF${n}`}
        onText={`T${n} 计数溢出了（硬件申请中断，进中断后自动清零）`}
        offText={`T${n} 没有溢出`}
      />
    </>
  );
}

const PeriphSection = memo(function PeriphSection() {
  const { snapshot: s } = useSim();
  const clockHz = useApp((st) => st.project.clockHz);
  // 波特率换算按原始值缓存，这几个寄存器不变就不重算（s 换了对象但寄存器值没变就不用重算）
  const baud = useMemo(
    () =>
      s
        ? baudOf(s.scon, s.pcon, s.t2con, s.rcap2h, s.rcap2l, s.th1, s.tl1, s.tmod, clockHz)
        : '—',
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s?.scon, s?.pcon, s?.t2con, s?.rcap2h, s?.rcap2l, s?.th1, s?.tl1, s?.tmod, clockHz],
  );
  if (!s) return <div className="dbg-sec-empty dim">等仿真跑起来后显示外设状态。</div>;

  const t0mode = s.tmod & 3;
  const t1mode = (s.tmod >> 4) & 3;
  const serialMode = (bit(s.scon, 7) ? 2 : 0) | (bit(s.scon, 6) ? 1 : 0);
  const t0Count = t0mode === 2 ? s.tl0 : (s.th0 << 8) | s.tl0;
  const t1Count = t1mode === 2 ? s.tl1 : (s.th1 << 8) | s.tl1;

  return (
    <>
      <div className="dbg-row">
        <span className="dbg-row-label">定时器 T0</span>
        <span className="dbg-row-note">{TIMER_MODES[t0mode]}</span>
        <span className="dbg-kv">
          计数 <b>0x{t0Count.toString(16).toUpperCase().padStart(t0mode === 2 ? 2 : 4, '0')}</b>（{t0Count}）
        </span>
        <TimerChips n={0} tcon={s.tcon} running={bit(s.tcon, 4)} overflow={bit(s.tcon, 5)} />
        {t0mode === 2 && (
          <span className="dbg-kv">
            重装值 <b>0x{h2(s.th0)}</b>
          </span>
        )}
        {bit(s.tmod, 2) && <span className="dbg-row-note">数的是 P3.4 引脚上的脉冲（计数器模式）</span>}
      </div>
      <div className="dbg-row">
        <span className="dbg-row-label">定时器 T1</span>
        <span className="dbg-row-note">{TIMER_MODES[t1mode]}</span>
        <span className="dbg-kv">
          计数 <b>0x{t1Count.toString(16).toUpperCase().padStart(t1mode === 2 ? 2 : 4, '0')}</b>（{t1Count}）
        </span>
        <TimerChips n={1} tcon={s.tcon} running={bit(s.tcon, 6)} overflow={bit(s.tcon, 7)} />
        {t1mode === 2 && (
          <span className="dbg-kv">
            重装值 <b>0x{h2(s.th1)}</b>
          </span>
        )}
        {bit(s.tmod, 6) && <span className="dbg-row-note">数的是 P3.5 引脚上的脉冲（计数器模式）</span>}
      </div>
      <div className="dbg-row">
        <span className="dbg-row-label">定时器 T2</span>
        <span className="dbg-row-note">16 位自动重装（8052 才有）</span>
        <span className="dbg-kv">
          计数 <b>0x{h2(s.th2)}
          {h2(s.tl2)}</b>
        </span>
        <span className="dbg-kv">
          重装值 <b>0x{h2(s.rcap2h)}
          {h2(s.rcap2l)}</b>
        </span>
        <Flag on={bit(s.t2con, 2)} label="TR2" onText="T2 正在计数" offText="T2 停着" />
        <Flag on={bit(s.t2con, 7)} label="TF2" onText="T2 溢出了（要软件清零）" offText="T2 没有溢出" />
      </div>
      <div className="dbg-row">
        <span className="dbg-row-label">串口</span>
        <span className="dbg-row-note">方式{SERIAL_MODES[serialMode]}</span>
        <span className="dbg-kv">
          波特率 <b>{baud}</b>
        </span>
        <span className="dbg-kv" title="SBUF：串口收发共用的数据缓冲（发完等 TI=1，收完读它再清 RI）">
          SBUF <b>0x{h2(s.sbuf)}</b>
          {dec(s.sbuf)}
        </span>
        <Flag on={bit(s.scon, 4)} label="REN" onText="允许接收" offText="不允许接收（只发不收）" />
        <Flag on={bit(s.scon, 1)} label="TI" onText="一帧发送完毕，等程序清零后再发下一帧" offText="发送进行中或空闲" />
        <Flag on={bit(s.scon, 0)} label="RI" onText="收到一帧，等程序取走（读 SBUF 后软件清零）" offText="没有新数据" />
      </div>
      <div className="dbg-row">
        <span className="dbg-row-label">中断允许</span>
        <Flag
          on={bit(s.ie, 7)}
          label="EA"
          onText="中断总开关打开，各中断源按自己的允许位生效"
          offText="中断总开关关闭，任何中断都不响应"
        />
        <Flag on={bit(s.ie, 0)} label="EX0" onText="允许 INT0（P3.2）外部中断" offText="INT0 外部中断被关掉" />
        <Flag on={bit(s.ie, 1)} label="ET0" onText="允许 T0 溢出中断" offText="T0 溢出中断被关掉" />
        <Flag on={bit(s.ie, 2)} label="EX1" onText="允许 INT1（P3.3）外部中断" offText="INT1 外部中断被关掉" />
        <Flag on={bit(s.ie, 3)} label="ET1" onText="允许 T1 溢出中断" offText="T1 溢出中断被关掉" />
        <Flag on={bit(s.ie, 4)} label="ES" onText="允许串口中断" offText="串口中断被关掉" />
        <Flag on={bit(s.ie, 5)} label="ET2" onText="允许 T2 中断" offText="T2 中断被关掉" />
      </div>
      <div className="dbg-row">
        <span className="dbg-row-label">正在申请</span>
        <Flag on={bit(s.tcon, 1)} label="IE0" onText="INT0 正在申请中断" offText="INT0 没有申请" />
        <Flag on={bit(s.tcon, 3)} label="IE1" onText="INT1 正在申请中断" offText="INT1 没有申请" />
        <Flag on={bit(s.tcon, 5)} label="TF0" onText="T0 溢出正在申请中断" offText="T0 没有申请" />
        <Flag on={bit(s.tcon, 7)} label="TF1" onText="T1 溢出正在申请中断" offText="T1 没有申请" />
        <Flag on={bit(s.scon, 0) || bit(s.scon, 1)} label="串口" onText="串口正在申请中断（RI / TI）" offText="串口没有申请" />
        <Flag on={bit(s.t2con, 7) || bit(s.t2con, 6)} label="T2" onText="T2 正在申请中断（TF2 / EXF2）" offText="T2 没有申请" />
      </div>
    </>
  );
});

/* ───────── 变量 ───────── */

const SPACE_NAMES: Record<SymbolEntry['space'], string> = {
  data: 'data（片内，直接寻址）',
  idata: 'idata（片内，间接寻址）',
  bit: 'bit（位）',
  xdata: 'xdata（片外）',
  code: 'code（程序区）',
};

/** SFR 位地址所在的字节寄存器（0x80~0xFF 的位地址，字节 = 位地址低 5 位对齐） */
function sfrByte(s: McuSnapshot, byte: number): number | null {
  switch (byte) {
    case 0x80: return s.ports[0].latch;
    case 0x88: return s.tcon;
    case 0x90: return s.ports[1].latch;
    case 0x98: return s.scon;
    case 0xa0: return s.ports[2].latch;
    case 0xa8: return s.ie;
    case 0xb0: return s.ports[3].latch;
    case 0xb8: return s.ip;
    case 0xc8: return s.t2con;
    case 0xd0: return s.psw;
    case 0xe0: return s.acc;
    case 0xf0: return s.b;
    default: return null;
  }
}

interface VarView {
  name: string;
  tag: string;
  value: string;
  title: string;
}

/** 片内变量（data / idata / 低半 bit）按内存转储解码。字节序是实测过的：低字节在前 */
function decodeRamVar(s: SymbolEntry, iram: Uint8Array): VarView {
  const title0 = `${s.name}：${SPACE_NAMES[s.space]} 0x${h2(s.addr)}`;
  if (s.space === 'bit') {
    const byte = iram[0x20 + (s.addr >> 3)];
    const v = (byte >> (s.addr & 7)) & 1;
    return {
      name: s.name,
      tag: '位',
      value: v ? '1' : '0',
      title: `${title0}，位地址 0x${h2(s.addr)}（片内字节 0x${h2(0x20 + (s.addr >> 3))} 的第 ${s.addr & 7} 位）`,
    };
  }
  const size = s.size ?? 1;
  if (size === 2) {
    const lo = iram[s.addr];
    const hi = iram[s.addr + 1] ?? 0;
    const v = lo | (hi << 8);
    return {
      name: s.name,
      tag: '2 字节',
      value: `0x${v.toString(16).toUpperCase().padStart(4, '0')}（${v}）`,
      title: `${title0}，2 字节，低字节在前。按无符号读出，int 的负数会显示成很大的数（补码）`,
    };
  }
  if (size > 2) {
    const n = Math.min(8, size);
    const parts: string[] = [];
    for (let i = 0; i < n; i++) parts.push(BYTE_HEX[iram[s.addr + i] ?? 0]);
    return {
      name: s.name,
      tag: `${size} 字节`,
      value: `${parts.join(' ')}${size > 8 ? ' …' : ''}`,
      title: `${title0}，${size} 字节（按字节显示，只列前 ${n} 个）`,
    };
  }
  const v = iram[s.addr] ?? 0;
  return {
    name: s.name,
    tag: '1 字节',
    value: `0x${h2(v)}（${v}）`,
    title: `${title0}，1 字节${s.size === undefined ? '（符号表里推不出大小，先按 1 字节显示）' : ''}`,
  };
}

const VarRow = memo(function VarRow({ name, tag, value, title }: VarView) {
  return (
    <div className="dbg-var-row" title={title}>
      <span className="dbg-var-name">{name}</span>
      <span className="dbg-var-tag">{tag}</span>
      <span className="dbg-var-value">{value}</span>
    </div>
  );
});

const VarsSection = memo(function VarsSection() {
  const symbols = useApp((st) => st.build?.symbols);
  const ok = useApp((st) => st.build?.ok);
  const iram = useMem();
  const { snapshot } = useSim();

  const vars = useMemo(
    () => (symbols ?? []).filter((s) => !s.isFunction && s.space !== 'code'),
    [symbols],
  );

  // 片内变量跟着 4 次/秒的内存转储走
  const ramVars = useMemo(
    () => (iram ? vars.filter((v) => v.space === 'data' || v.space === 'idata' || (v.space === 'bit' && v.addr < 0x80)).map((v) => decodeRamVar(v, iram)) : null),
    [vars, iram],
  );
  // SFR 位变量（__sbit 到 0x80 以上）只有快照里有，跟着帧走
  const sfrVars = useMemo(
    () =>
      snapshot
        ? vars
            .filter((v) => v.space === 'bit' && v.addr >= 0x80)
            .map((v) => {
              const byte = sfrByte(snapshot, v.addr & 0xf8);
              const value = byte === null ? '—' : (byte >> (v.addr & 7)) & 1 ? '1' : '0';
              return { name: v.name, tag: '位', value, title: `${v.name}：SFR 位地址 0x${h2(v.addr)}（直接读特殊功能寄存器的位）` };
            })
        : null,
    [vars, snapshot],
  );
  const xVars = useMemo(() => vars.filter((v) => v.space === 'xdata'), [vars]);

  // 这句提示常驻在列表顶部（以前只有“一个变量都没有”时才显示，R06 #3：学生写完局部变量
  // 找不到为什么列表是空的）；要到这里只有把它挪到所有函数外面当全局变量
  const scopeNote = (
    <div className="dim small">
      这里只显示<b>全局变量</b>（定义在所有函数外面的）。static 变量和函数里的局部变量看不到。要看变化，就把变量挪到函数外面，或干脆用全局变量。
    </div>
  );

  if (!ok) {
    return (
      <>
        <div className="dbg-sec-empty dim">编译并运行之后，这里实时列出你定义的全局变量。</div>
        {scopeNote}
      </>
    );
  }
  if (!vars.length) {
    return (
      <>
        <div className="dbg-sec-empty dim">这个程序现在没有可显示的全局变量。</div>
        {scopeNote}
      </>
    );
  }
  return (
    <div className="dbg-vars">
      {scopeNote}
      {ramVars ? ramVars.map((v) => <VarRow key={`${v.name}:${v.value}`} {...v} />) : <div className="dim small">读取内存中…</div>}
      {(sfrVars ?? []).map((v) => (
        <VarRow key={`${v.name}:${v.value}`} {...v} />
      ))}
      {xVars.map((v) => (
        <VarRow
          key={v.name}
          name={v.name}
          tag={v.size ? `${v.size} 字节` : SPACE_NAMES.xdata}
          value="—"
          title={`${v.name}：${SPACE_NAMES.xdata} 0x${h4(v.addr)}。STC89C52RC 没有片外 RAM，xdata 变量现在读不到值`}
        />
      ))}
      <div className="dim small">值一变就亮一下。unsigned int 等多字节变量按「低字节在前」读出。</div>
    </div>
  );
});

/* ───────── 片内 RAM ───────── */

const RamRow = memo(function RamRow({
  base,
  hex,
  ascii,
  mask,
  region,
  spCol,
}: {
  base: number;
  hex: string;
  ascii: string;
  mask: number;
  region: string;
  spCol: number;
}) {
  return (
    <div className={`dbg-ram-row region-${region}`}>
      <span className="dbg-ram-addr">{h2(base)}</span>
      <span className="dbg-ram-cells">
        {Array.from({ length: 16 }, (_, c) => {
          const a = base + c;
          const v = parseInt(hex.slice(c * 2, c * 2 + 2), 16);
          return (
            <i
              key={c}
              className={`dbg-ram-cell${mask & (1 << c) ? ' chg' : ''}${spCol === c ? ' sp' : ''}`}
              title={`地址 0x${h2(a)} = 0x${hex.slice(c * 2, c * 2 + 2)}（十进制 ${v}）${spCol === c ? '，这里是栈顶（SP 指着它）' : ''}`}
            >
              {hex.slice(c * 2, c * 2 + 2)}
            </i>
          );
        })}
      </span>
      <span className="dbg-ram-ascii">{ascii}</span>
    </div>
  );
});

const RamSection = memo(function RamSection() {
  const iram = useMem();
  const { snapshot } = useSim();
  const sp = snapshot ? snapshot.sp : null;

  // 一份转储只算一遍（渲染可能跑多次，用 ref 对掉重复），行内容是字符串/数字，行组件 memo 靠它们跳过
  const lastIram = useRef<Uint8Array | null>(null);
  const rowsRef = useRef<{ hex: string[]; ascii: string[]; masks: number[] }>({ hex: [], ascii: [], masks: [] });
  if (iram && lastIram.current !== iram) {
    const prev = lastIram.current;
    const hex: string[] = [];
    const ascii: string[] = [];
    const masks: number[] = [];
    for (let row = 0; row < 16; row++) {
      let hx = '';
      let as = '';
      let mask = 0;
      for (let c = 0; c < 16; c++) {
        const a = row * 16 + c;
        const v = iram[a];
        if (prev && prev[a] !== v) mask |= 1 << c;
        hx += BYTE_HEX[v];
        as += v >= 32 && v < 127 ? String.fromCharCode(v) : '·';
      }
      hex.push(hx);
      ascii.push(as);
      masks.push(mask);
    }
    lastIram.current = iram;
    rowsRef.current = { hex, ascii, masks };
  }

  if (!iram) return <div className="dbg-sec-empty dim">读取内存中…</div>;
  const rows = rowsRef.current;
  // push/pop 是直接寻址，栈只能长在 0x00~0x7F，高半区不标栈
  const spRow = sp === null ? -1 : sp >> 4;
  const spCol = sp !== null && sp <= 0x7f ? sp & 15 : -1;
  return (
    <>
      <div className="dbg-ram">
        {Array.from({ length: 16 }, (_, row) => {
          const base = row * 16;
          const inStack = sp !== null && row >= spRow && row <= 7;
          const region = inStack ? 'stack' : row <= 1 ? 'bank' : row <= 4 ? 'bit' : row >= 8 ? 'sfr' : 'none';
          return (
            <RamRow
              key={base}
              base={base}
              hex={rows.hex[row]}
              ascii={rows.ascii[row]}
              mask={rows.masks[row]}
              region={region}
              spCol={row === spRow ? spCol : -1}
            />
          );
        })}
      </div>
      <div className="dbg-legend">
        <span>
          <i className="lg-bank" />00~1F 四组工作寄存器
        </span>
        <span>
          <i className="lg-bit" />20~2F 位寻址区（bit 变量住这里）
        </span>
        <span>
          <i className="lg-stack" />栈（从 SP 往上长）
        </span>
        <span>
          <i className="lg-sfr" />80~FF 直接寻址时是 SFR 区，这里显示的是间接寻址读到的上半 RAM
        </span>
        <span>黄格 = 栈顶，变过的字节亮一下</span>
      </div>
    </>
  );
});

/* ───────── 面板骨架 ───────── */

/** 折叠状态存 localStorage sncc.debug.v1：{ 分组id: 是否折叠 } */
const LS_KEY = 'sncc.debug.v1';

function loadCollapse(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, boolean>;
  } catch {
    return {};
  }
}

function Section(props: { id: string; title: string; collapsed: boolean; onToggle: (id: string) => void; children: ReactNode }) {
  const { id, title, collapsed, onToggle, children } = props;
  return (
    <div className="dbg-sec">
      <button type="button" className="dbg-sec-head" aria-expanded={!collapsed} onClick={() => onToggle(id)}>
        <i className="dbg-caret" aria-hidden />
        <span>{title}</span>
      </button>
      {!collapsed && <div className="dbg-sec-body">{children}</div>}
    </div>
  );
}

export function DebugPanel() {
  const started = useApp((s) => s.runState !== 'empty');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapse);

  // 片内 RAM 按需向仿真线程要（每秒 4 次），变量表和 RAM 区都吃这份转储，不跟着每帧走
  useEffect(() => {
    const t = setInterval(() => {
      if (appStore.get().runState !== 'empty') sim.post({ type: 'dump' });
    }, 250);
    return () => clearInterval(t);
  }, []);

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(next));
      } catch {
        // 存不下就存不下，不影响这次使用
      }
      return next;
    });
  }, []);

  if (!started) {
    return (
      <div className="panel debug">
        <div className="panel-title">运行情况</div>
        <div className="debug-body">
          <div className="dbg-sec-empty dim">编译并运行之后，这里实时显示寄存器、口线电平、外设状态、变量值和片内 RAM。</div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel debug">
      <div className="panel-title">运行情况</div>
      <DebugHead />
      <div className="debug-body">
        <Section id="cpu" title="CPU" collapsed={!!collapsed.cpu} onToggle={toggle}>
          <CpuSection />
        </Section>
        <Section id="ports" title="口线电平（P0~P3）" collapsed={!!collapsed.ports} onToggle={toggle}>
          <PortsSection />
        </Section>
        <Section id="periph" title="定时器 · 串口 · 中断" collapsed={!!collapsed.periph} onToggle={toggle}>
          <PeriphSection />
        </Section>
        <Section id="vars" title="变量" collapsed={!!collapsed.vars} onToggle={toggle}>
          <VarsSection />
        </Section>
        <Section id="ram" title="片内 RAM（256 字节）" collapsed={!!collapsed.ram} onToggle={toggle}>
          <RamSection />
        </Section>
      </div>
    </div>
  );
}
