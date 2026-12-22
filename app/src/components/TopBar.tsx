/**
 * 工作台顶栏：回启动页、工程名、例程、打开 / 保存、晶振、模式、工具状态、导出 HEX、烧录、播放条、设置。
 * 音乐和风景不在这里开关：风景是整个工作台的底，音乐从启动页一路放进来，这里只有播放条和暂停。
 */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EXAMPLES } from '../examples';
import { downloadHex, loadExample, setClock, setModel, setProject } from '../actions';
import { dockButtonClick } from '../flashDock';
import { FlashButtonLabel, FlashDock, useDockSnapshot } from './FlashDock';
import { shutdownApp } from '../api';
import { player } from '../player';
import { PlayerDock } from '../player';
import { appStore, askConfirm, DEFAULT_SETTINGS, emptyCircuit, flushDraft, notify, setSettings, useApp, type Project } from '../store';
import { hostBridge, requestExit } from '../windowBridge';
import { sceneryCredit } from '../sceneryCredit';
import { CUE_INFO, play } from '../sfx';
import { setSkin } from '../skins';
import { DEFAULT_IDLE_MINUTES, setIdleMinutes } from '../idle/idleLogic';
import { setPresent } from '../present/present';
import { IconExit, IconHelp, IconImage, IconRotate, IconSettings } from './icons';
import { ProjectButtons } from './ProjectButtons';
import { FullscreenButton, WindowButtons } from './WindowButtons';
import { UpdateSection } from '../update/UpdateSection';
import { SkinPicker } from '../skins/SkinPicker';
import { SyncSection } from '../sync/SyncSection';
import './sfxSettings.css';

// 设置弹层里属于别的功能的两行（app/src/idle 待机风景、app/src/present 演示模式）：
// 弹层点开才加载，平时不占启动时间
const IdleSettingRow = lazy(() => import('../idle/IdleSettingRow').then((m) => ({ default: m.IdleSettingRow })));
const PresentToggle = lazy(() => import('../present/PresentToggle').then((m) => ({ default: m.PresentToggle })));

// 选项文字尽量短（下拉框的宽度取决于最长的那一项），解释放在 title 里
const CLOCKS: Array<[number, string]> = [
  [11059200, '11.0592 MHz'],
  [12000000, '12 MHz'],
  [6000000, '6 MHz'],
  [22118400, '22.1184 MHz'],
];

/**
 * 「新建空白实验」（Q33）用的工程：电路空着（连单片机都不摆，元件自己加），
 * 代码给一个能直接编译的空 main——点「编译并运行」不出红字，学生从这里开始写。
 * 走 actions.loadExample 载入：有没保存的改动会先走现成的确认流程。
 */
function blankProject(): Project {
  return {
    name: '空白实验',
    source: `#include <reg52.h>      // 单片机寄存器的名字（P0、P1、TMOD 这些）都在这里

void main(void)
{
    while (1)
    {
        // 在这里写你的程序
    }
}
`,
    circuit: emptyCircuit(),
    clockHz: 11059200,
    model: 'small',
  };
}

type Settings0 = ReturnType<typeof appStore.get>['settings'];
type Checked<T> = { [K in keyof T]: T[K] extends boolean ? K : never }[keyof T];
type Slider<T> = { [K in keyof T]: T[K] extends number ? K : never }[keyof T];

function Switch({ label, hint, k }: { label: string; hint?: string; k: Checked<Settings0> }) {
  const on = useApp((s) => s.settings[k] as boolean);
  return (
    <label className={`pop-item switch ${on ? 'on' : ''}`}>
      <input type="checkbox" checked={on} onChange={(e) => setSettings({ [k]: e.target.checked } as Partial<Settings0>)} />
      <span>
        <b>{label}</b>
        {hint && <span>{hint}</span>}
      </span>
    </label>
  );
}

function SliderRow({ label, k, min, max, step, format, hint }: { label: string; k: Slider<Settings0>; min: number; max: number; step: number; format?: (v: number) => string; hint?: string }) {
  const v = useApp((s) => s.settings[k] as number);
  return (
    <label className="pop-slider">
      {label}
      <span className="pop-slider-value">{format ? format(v) : String(v)}</span>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => setSettings({ [k]: Number(e.target.value) } as Partial<Settings0>)} />
      {hint && <span className="pop-slider-hint">{hint}</span>}
    </label>
  );
}

/**
 * 全部设置恢复默认（Q36）。学生能调的偏好都数了一遍（app/src 里落本机存储的 sncc.* 键）：
 * - sncc.settings.v1：主题、强调色跟风景、面板透明度、开机放音乐、内置音乐音量与预设、蜂鸣器音量、音效开关与音量
 * - sncc.skin：界面皮肤回「默认」
 * - sncc.idle.v1：待机风景等多久回默认 5 分钟（待机那头每次都现读，当场生效）
 * - sncc.present.v1：演示模式关
 * - sncc.player.v1：播放器回默认音量（设置里那个数）、取消静音、播放方式回「默认」；正放着的曲子不跳，播到哪算哪
 * - sncc.editor.v1：编辑器字号 / 小地图 / 自动换行清掉，下次打开编辑器回默认（正开着的编辑器这次不动，免得字突然跳）
 * - sncc.launch / sncc.fun：开发预览用的两个键，顺手清掉
 * 学生的实验、代码、草稿、存档、进度码这些「数据」一样不碰——这里只回「设置」。
 */
function resetAllSettings(): void {
  setSettings({ ...DEFAULT_SETTINGS });
  setSkin('');
  setIdleMinutes(DEFAULT_IDLE_MINUTES);
  setPresent(false);
  player.setVolume(appStore.get().settings.musicVolume);
  player.setMuted(false);
  player.setMode('default');
  try {
    localStorage.removeItem('sncc.editor.v1');
    localStorage.removeItem('sncc.launch');
    localStorage.removeItem('sncc.fun');
  } catch {
    // 本机存储不让用（隐私模式等）：界面上的此刻已经是默认了，存档那步就算了
  }
}

function SettingsPopover() {
  const [open, setOpen] = useState(false);
  const settings = useApp((s) => s.settings);
  const scenery = useApp((s) => s.scenery);
  const health = useApp((s) => s.health);
  // 别的地方想打开设置：往 store 里放 showSettings:true（比如「发现 U 盘里的芯工坊存档」提示条上的「去合并」）。收到就把弹层打开、把请求收掉
  const showReq = useApp((s) => s.showSettings);
  useEffect(() => {
    if (!showReq) return;
    setOpen(true);
    appStore.set({ showSettings: false });
  }, [showReq]);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // 弹层固定在齿轮按钮下方、右边和按钮对齐；窗口高度不够时它自己出滚动条
  const [pos, setPos] = useState({ top: 0, right: 0, maxH: 0 });

  // 打开时和窗口变大小时，按按钮此刻的位置算弹层放在哪
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const top = r.bottom + 8;
      setPos({ top, right: Math.max(8, window.innerWidth - r.right), maxH: Math.max(160, window.innerHeight - top - 12) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  // 点弹层和齿轮以外的地方、按 Esc：关
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (popRef.current?.contains(t) || btnRef.current?.contains(t))) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className="settings">
      <button ref={btnRef} className={`tool-btn ${open ? 'on' : ''}`} title="设置" aria-label="设置" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <IconSettings />
      </button>
      {open &&
        // 弹层不能留在顶栏里面：顶栏为了在窄窗口里不让内容冒出来，把超出自己的部分都裁掉了，
        // 弹层挂在它下面整块都会被裁没（原先只露出顶上几像素，点到的全是后面的编辑器）。
        // 所以挂到页面根节点上，用固定定位放在按钮下方。
        createPortal(
          <div
            ref={popRef}
            className="popover settings-pop"
            role="dialog"
            aria-label="设置"
            style={{ position: 'fixed', top: pos.top, right: pos.right, maxWidth: 'calc(100vw - 16px)', maxHeight: pos.maxH, overflowY: 'auto' }}
          >
            {/* 版本号 + 检查更新 + 有新版本的提示（U1：软件自己更新，见 app/src/update/） */}
            <UpdateSection />

            {/* 本机工具：编译器 / 烧录工具的版本。以前这串常驻在顶栏上（一长串小字，占地方又没人天天看）——
                收进这里；哪个没找到才在顶栏上亮一块黄牌提醒 */}
            <div className="pop-title">本机工具</div>
            <div className="pop-static">
              <b>编译器（SDCC）</b>
              <span>{health ? (health.sdcc.found ? `已就绪 · ${health.sdcc.version}` : `没找到。${health.sdcc.hint ?? ''}`) : '正在检查…'}</span>
            </div>
            <div className="pop-static">
              <b>烧录工具（stcgal）</b>
              <span>{health ? (health.stcgal.found ? `已就绪 · ${health.stcgal.version}` : `没找到。${health.stcgal.hint ?? ''}`) : '正在检查…'}</span>
            </div>

            <div className="pop-title">外观</div>
            {(['dark', 'light'] as const).map((id) => (
              <label key={id} className={`pop-item radio ${settings.theme === id ? 'on' : ''}`}>
                <input type="radio" checked={settings.theme === id} onChange={() => { setSettings({ theme: id }); play('skin'); }} />
                <span>
                  <b>{id === 'dark' ? '深色玻璃' : '浅色清爽'}</b>
                  <span>{id === 'dark' ? '深色半透明面板压在风景上' : '浅色面板，像一张亮堂的书桌'}</span>
                </span>
              </label>
            ))}
            <SkinPicker />
            <Switch label="强调色跟风景走" hint="按钮和选中态每天用风景的主色调" k="accentFromScenery" />
            <SliderRow label="面板透不透" k="panelOpacity" min={0.5} max={1} step={0.02} format={(v) => (v >= 0.98 ? '不透明' : `${Math.round((1 - v) * 100)}% 透出风景`)} />

            <div className="pop-title">今日风景</div>
            <div className="pop-static">
              <b>{scenery?.title || '还没取到今天的风景'}</b>
              <span>{sceneryCredit(scenery) || (scenery?.source === 'pack' ? '来自内置风景包' : '')}</span>
            </div>
            <button className="pop-item" onClick={() => appStore.set({ showScenery: true })}>
              <IconImage />
              <span>
                  <b>全屏看风景</b>
                <span>按 Esc 回来</span>
              </span>
            </button>
            <Suspense fallback={null}>
              <IdleSettingRow />
            </Suspense>

            <div className="pop-title">上课投屏</div>
            <Suspense fallback={null}>
              <PresentToggle />
            </Suspense>

            <div className="pop-title">声音</div>
            <Switch label="打开芯工坊就放音乐" hint="关掉后要自己在播放条里点播放" k="musicAutoplay" />
            {/* Q36：这一项只管内置轻音乐。曲单里真曲目的音量在播放条的音量弹层里，
                学生容易调错地方，所以把「管什么、真曲目去哪调」写在这一行底下 */}
            <SliderRow
              label="音乐音量（内置轻音乐）"
              k="musicVolume"
              min={0}
              max={1}
              step={0.01}
              format={(v) => `${Math.round(v * 100)}%`}
              hint="只管内置轻音乐（曲单拉不到时顶上的备用音乐）的默认音量。曲单里曲目的音量在顶栏播放条的音量按钮里调，那边调过以那边为准"
            />
            <SliderRow label="蜂鸣器音量" k="buzzerVolume" min={0} max={1} step={0.01} />
            <Switch label="操作音效" hint="编译、烧录、放元件这些动作的短提示音，不影响音乐" k="sfxOn" />
            <SliderRow label="音效音量" k="sfxVolume" min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} />
            <div className="sfx-audition-label">点一下试听</div>
            <div className="sfx-audition">
              {CUE_INFO.map((c) => (
                <button key={c.id} type="button" className="sfx-try" title={c.desc} onClick={() => play(c.id, { preview: true })}>
                  {c.name}
                </button>
              ))}
            </div>

            {/* 存档与 U 盘（app/src/sync）：便携模式在这里显示进度存在哪；普通模式在这里找 U 盘上的存档合并 */}
            <SyncSection />

            {/* 恢复默认（Q36）：一键把所有偏好回出厂。放在最底下、「退出芯工坊」上面 */}
            <button
              className="pop-item"
              onClick={() => {
                // 要不要先问一声：这颗一下去，学生调过的皮肤、主题、音量、字号……（散在四五个地方的十几项）
                // 全没了，得一个个重新找回来；误点又容易（弹层里一行挨一行）。
                // 「退出芯工坊」不问是作者定的——退出没有可丢的东西；这里有，所以问。实验 / 代码 / 存档不受影响。
                setOpen(false);
                void askConfirm({
                  title: '把设置全部恢复默认？',
                  body: '皮肤、主题、音量、字号、播放方式这些都会回到刚装好的样子，要自己重新调。实验、代码、存档不受影响。',
                  okText: '恢复默认',
                  cancelText: '先不了',
                  danger: true,
                }).then((yes) => {
                  if (!yes) return;
                  resetAllSettings();
                  notify('info', '已恢复默认设置', 'success');
                });
              }}
            >
              <IconRotate />
              <span>
                <b>恢复默认设置</b>
                <span>皮肤、主题、音量、字号回到刚装好的样子（实验和存档不受影响）</span>
              </span>
            </button>

            <button
              className="pop-item"
              onClick={() => {
                // 作者 12-17：退出就立刻关，不弹确认框、不留「已退出」那一屏。
                // 草稿每半秒自动存一次，这里退出前再存一次，没有什么可丢的。
                // 桌面窗口：直接让它关（后台服务由它顺手收掉）。备用窗口 / 浏览器：没有谁替我们关窗口，才留一屏提示
                flushDraft();
                player.pause();
                if (hostBridge()) {
                  requestExit();
                  return;
                }
                document.documentElement.dataset.exiting = '1';
                const done = document.createElement('div');
                done.className = 'exited';
                done.textContent = '芯工坊已退出。这个窗口可以关掉了。';
                document.body.appendChild(done);
                shutdownApp().catch(() => undefined);
              }}
            >
              <IconExit />
              <span>
                <b>退出芯工坊</b>
                <span>立刻关掉。没保存的改动留在这台电脑里，下次打开能接着做</span>
              </span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function TopBar() {
  const name = useApp((s) => s.project.name);
  const clockHz = useApp((s) => s.project.clockHz);
  const model = useApp((s) => s.project.model);
  const buildInfo = useApp((s) => s.build);
  const health = useApp((s) => s.health);
  const dock = useDockSnapshot();

  return (
    <header className="topbar panel">
      <button className="brand" onClick={() => appStore.set({ view: 'launch' })} title="回到启动页（音乐不会停）">
        <span className="logo">芯</span>
        <b>芯工坊</b>
      </button>
      <span className="sep" />
      <input className="input project-name" value={name} title="实验名（下载的 HEX 和实验文件用它命名）" aria-label="实验名" onChange={(e) => setProject({ name: e.target.value })} />
      <select
        className="input"
        value=""
        onChange={(e) => {
          // Q33：第一项是「新建空白实验」——另起炉灶不用先去翻例程
          if (e.target.value === '__blank') {
            void loadExample('空白实验', blankProject());
            return;
          }
          const ex = EXAMPLES.find((x) => x.id === e.target.value);
          // 现在的实验有没保存的改动时会先问一声（loadExample 里）；选了“回去保存”就什么都不换
          if (ex) void loadExample(ex.name, ex.project);
        }}
        disabled={!EXAMPLES.length}
        title={EXAMPLES.length ? '新建空白实验，或挑一个现成的电路 + 代码' : '例程还在准备中'}
      >
        <option value="">例程…</option>
        <option value="__blank">新建空白实验</option>
        {EXAMPLES.map((ex) => (
          <option key={ex.id} value={ex.id}>
            {ex.name}
            {ex.appBoard ? '（要应用板）' : ex.offboard ? '（要外接）' : ''}
          </option>
        ))}
      </select>
      <ProjectButtons />
      <span className="sep" />
      <select className="input" value={String(clockHz)} onChange={(e) => setClock(Number(e.target.value))} title="板子上的晶振频率。定时器和串口的快慢都跟它有关（多数开发板是 11.0592 MHz）">
        <option value={String(clockHz)}>{clockHz >= 1e6 ? `${clockHz / 1e6} MHz` : `${clockHz / 1000} kHz`}</option>
        {CLOCKS.filter(([hz]) => hz !== clockHz).map(([hz, label]) => (
          <option key={hz} value={String(hz)}>
            {label}
          </option>
        ))}
      </select>
      <select
        className="input"
        value={model}
        onChange={(e) => {
          setModel(e.target.value as 'small' | 'large');
          notify('info', e.target.value === 'large' ? '换成了大模式，变量放片外 RAM。下次编译生效。STC89C52RC 没有片外 RAM，烧进真机跑不起来，只在仿真里用。' : '换成了小模式，变量放片内 RAM，和课本、Keil 的默认一样。');
        }}
        title="变量的存放位置。小模式 = 片内 RAM（和课本、Keil 的默认一样），大模式 = 片外 RAM（只在仿真里用）"
      >
        <option value="small">小模式</option>
        <option value="large">大模式</option>
      </select>
      <span className="spacer" />
      {/* 工具状态：都好好的就什么都不显示；哪个没找到才亮一块黄牌，点开设置能看详情 */}
      {health && (!health.sdcc.found || !health.stcgal.found) ? (
        <span className="toolchip hide-narrow warn" title={`${!health.sdcc.found ? `编译器（SDCC）没找到：${health.sdcc.hint ?? ''}` : ''}${!health.sdcc.found && !health.stcgal.found ? '\n' : ''}${!health.stcgal.found ? `烧录工具（stcgal）没找到：${health.stcgal.hint ?? ''}` : ''}\n（版本和详情在「设置 → 本机工具」）`}>
          {[!health.sdcc.found ? '编译器没找到' : '', !health.stcgal.found ? '烧录工具没找到' : ''].filter(Boolean).join(' · ')}
        </span>
      ) : null}
      <button className="btn sm" onClick={downloadHex} disabled={!buildInfo?.ok} title="把编译出来的程序存成 .hex 文件（想用别的软件烧录时用它）。要把程序烧进板子请点旁边的「烧录」">
        导出 HEX
      </button>
      {/* 一键烧录：点一下就自动编译、自动选口开烧，进度显示在按钮正下方的烧录舱卡片里（FlashDock） */}
      <button
        className="btn primary sm flash-btn"
        data-state={dock.state}
        onClick={dockButtonClick}
        title="点一下就烧：自动选串口、需要时自动编译，把程序直接烧进接在电脑上的 STC 板子（再点一下收起卡片）"
      >
        <FlashButtonLabel snap={dock} />
      </button>
      <FlashDock />
      <span className="sep" />
      {/* 小窗口时的「全屏」放在这里，而不是右上角：右上角正上方是系统标题栏自己的「— □ ×」，摞在一起容易点错 */}
      <FullscreenButton />
      <PlayerDock variant="bar" />
      <button className="tool-btn" title="帮助中心：5 分钟上手、搭电路、写代码、烧录、常见问题" aria-label="帮助中心" onClick={() => appStore.set({ showHelp: true })}>
        <IconHelp />
      </button>
      <SettingsPopover />
      <WindowButtons />
    </header>
  );
}
