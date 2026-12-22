# 例程端到端测试（app/tests）

把「例程编译 → 跑仿真 → 检查现象」做成一次调用。给以后加新例程测试的人看。

## 怎么跑

```bash
# 在工程根目录（<仓库目录>）
npx vitest run app/tests            # 跑全部例程测试
npx vitest run app/tests/examples.test.ts -t timer   # 只跑名字带 timer 的
```

- 超时上限 120 秒/条（vitest.config.ts 里配好了）。
- 本机没有 SDCC 时整组自动跳过（`describe.skipIf(!hasSdcc())`）。
- 编译走的是和界面同一条路（service/src/compile.ts → 本机 SDCC），产物写在 `build/` 的独立子目录里，跑完会清理。
- 仿真不限速，跑得比实时快得多；整个文件 8 条测试约 4 秒。

## harness.ts 提供什么

```ts
import { runExample, hasSdcc, cyclesToMs, msToCycles } from './harness';

const r = await runExample('flow-led', {
  ms: 3000,                       // 仿真跑到第几毫秒
  sampleMs: 50,                   // 每隔几毫秒取一帧（不填只在结尾取一帧）
  steps: [                        // 到了指定仿真时刻就操作元件
    { atMs: 300, partLabel: 'KEY1', control: 'press', value: true },
  ],
  serial: [                       // 到了指定仿真时刻就往串口元件塞字（模拟终端输入）
    { atMs: 800, partLabel: 'USB1', text: 'A' },
  ],
});
```

返回值：

| 字段 | 含义 |
| --- | --- |
| `compile` | CompileResponse（编译失败不抛错，看 `compile.ok` / `diagnostics`） |
| `frames` | SimFrame[]（第 0 帧是刚装载的状态，其后按 sampleMs 取样，结尾补一帧） |
| `serial` | 单片机经串口发出来的全部文字（逐字节拼起来的） |
| `warnings` / `notices` | 内核警告 / 引擎提示（掉电、行内死循环这类） |
| `stops` | `{ reason, line, pc }[]`，程序停住（断点/掉电/出错）的记录 |
| `partsByLabel` | 元件 label → partId，取帧里元件状态用 |

也可以不用内置例程，直接传自定义工程：

```ts
await runExample({ source, circuit, clockHz, model }, { ms: 500 });
```

### 常用元件操作（control 名按 packages/circuit/src/parts/ 里的实现）

| 元件 | control | 取值 |
| --- | --- | --- |
| button（轻触按键） | `press` | `true` 按下 / `false` 松开 |
| sw3（拨动开关） | `toggle` | 值忽略，每拨一次换一边 |
| dip4（拨码开关） | `bit:0` ~ `bit:3` | 值忽略，每操作一次翻转一位 |
| keypad4x4 | `key:5`（键名） | `true` 按下 / `false` 松开 |

### 元件运行态（frame.parts[partId].view）里常用什么

| 元件 | view 字段 |
| --- | --- |
| led | `{ on, current, burnt }` |
| buzzer_active / buzzer_passive | `{ on, frequency }` |
| servo | `{ angle, targetAngle }`（targetAngle 由实测脉宽换算成 0~180°） |
| stepper28byj48 | `{ angle }` |
| uart | `{ baud, txd }` |
| stc89c52rc | `{ latch: [P0,P1,P2,P3], pins: [...] }`（字节口锁存值/引脚电平） |

引脚电压/电平/电流在 `frame.parts[partId].pins['P10']` 里（`{ voltage, logic, current }`）。

## 写一条新测试的固定套路

1. **先实测再写断言**：临时写个探针测试（或直接 `console.log`）把 `frames` 里的现象 dump 出来看，
   按**实测数字**定断言和容差（±15% 左右），别按代码“应该是多少”来写。
   仿真时间是确定性的，实测值可以直接当期望值用。
2. 断言“看得见的现象”：LED 就看 `view.on`，声音看 `view.on`，时序类（PWM/八拍）用
   `snapshot.ports[口].latch` 逐位重建波形——比看引脚电压稳。
3. **帧的真实时刻用 `tMs(frame)`**（内核周期数换算），不要用墙钟：不限速跑时墙钟和仿真时间对不上。
4. 需要按口线找 LED 时用本文件里的 `ledByPin()`（按导线接线找，别按元件摆放顺序猜，也别拿 label `'U1'` 当 id——它是 label 不是 id）。
5. 测试名里写清例程 id 和期望现象；失败信息里带上实测值，方便下次对照。
6. 断言里写上“实测 X.Xms”的出处注释，后面内核/电路改了行为，好判断是回归还是该改期望。

## 已知测量结论（2026-12-16，供以后对照）

- `delay_ms` 校准是准的：500/200/600ms 实测误差 ≤0.05ms；3ms 实测 ≈3.06ms（循环开销）。
- 定时器中断（T0）、外部中断（INT0 下降沿）、串口收发、八拍时序都工作正常。
- servo 例程 PWM 周期实测 ≈21.9ms（标称 20ms）：0.5ms 一格的重装写在 ISR 里，重装延迟被累进周期；
  高电平宽度也按同样的比例略长（3 格实测 1.6~1.8ms）。测试按 20ms±15% 断言，并把这条差异写在这里。
- 当天探针的完整原始数据：`../../work/e1/observations.json`。
