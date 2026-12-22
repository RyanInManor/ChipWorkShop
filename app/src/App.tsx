/**
 * 界面外壳。两屏：
 * - 启动页（LaunchPage）：全屏每日风景 + 自动播放的音乐 + 今日速览，点“进入仿真平台”才进工作台；
 * - 工作台：左元件库 / 中电路画布 / 右代码 + 调试 / 底部标签页，底下铺着同一张风景。
 * 音乐归 player（app/src/player）管，它不在 React 树里，所以两屏切换时不会断。
 */
import type { ComponentProps } from 'react';
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchHealth, fetchScenery } from './api';
import { connectToWire, downloadHex, duplicateSelection, importProjectFile, loadExample, redoCircuit, undoCircuit } from './actions';
import { buzzerSynth, unlockAudio } from './audio';
import { BottomPanel } from './components/BottomPanel';
import { Canvas } from './components/Canvas';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DebugPanel } from './components/DebugPanel';
import { Editor } from './components/Editor';
import { PartsLibrary } from './components/PartsLibrary';
import { PropertiesPanel } from './components/PropertiesPanel';
import { requestSave } from './components/ProjectButtons';
import { SceneryLayer } from './components/Scenery';
import { TopBar } from './components/TopBar';
import { WindowButtons } from './components/WindowButtons';
import { useDodgeWindowButtons } from './components/dodgeWindowButtons';
import { EXAMPLES } from './examples';
import { HelpPanel } from './help';
import { DailyPanel, LaunchPage } from './launchBridge';
import { player } from './player';
import { isProjectDirty } from './projectSaved';
import { dominantColor, readableAccent } from './sceneryColor';
import { appStore, askConfirm, flushDraft, metaStore, notify, simStore, useApp } from './store';
import { UpdateDropOverlay } from './update/DropOverlay';
import { startUpdateWatcher, updateDragEnd, updateDragOver, updateDrop } from './update/updateStore';

/** 画布说「线头落到了这根线的这一点上、拖出来是这个形状」：这里一步做完拆线 + 接线点 + 接线。回给画布「接没接上」 */
const wireToWireFromCanvas: NonNullable<ComponentProps<typeof Canvas>>['onWireToWire'] = (from, wireId, pts, x, y, via) =>
  connectToWire(from, wireId, pts, x, y, { via }) !== null;
import './scene.css';

/** 两个界面之间过渡的总时长：到这个点把退场的那一层卸掉（动画本身写在 scene.css，最晚结束的要早于它） */
const SCENE_MS = 800;
import { hostBridge, isExitApproved } from './windowBridge';
import { recordLearn } from './home/learnEvents';
import { allExamples } from './home/shared';
import { HomePanelHost } from './home/HomePanelHost';
import { scenePalette, setScenePalette } from './home/palette';
import { launchComponent } from './launch/variants';
import { isTaskFile } from './tasks/types';

/** 课堂任务条（app/src/tasks）：打开任务卡以后才占位置，用到才加载 */
const TaskBar = lazy(() => import('./tasks/TaskBar').then((m) => ({ default: m.TaskBar })));
/** 三样挂在最外层的浮层（app/src/idle 待机风景、app/src/pet 芯片养成、app/src/present 演示模式）：不占布局，用到才加载 */
const IdleScenery = lazy(() => import('./idle').then((m) => ({ default: m.IdleScenery })));
const PetOverlay = lazy(() => import('./pet').then((m) => ({ default: m.PetOverlay })));
const PresentOverlay = lazy(() => import('./present').then((m) => ({ default: m.PresentOverlay })));

function NoticeBar() {
  const notice = useApp((s) => s.notice);
  const n = notice?.n ?? 0;
  useEffect(() => {
    if (!n || notice?.kind === 'error') return undefined;
    const t = setTimeout(() => {
      if (appStore.get().notice?.n === n) appStore.set({ notice: null });
    }, notice?.ms ?? 7000);
    return () => clearTimeout(t);
  }, [n, notice?.kind, notice?.ms]);
  if (!notice) return null;
  return (
    // 条身不接鼠标（styles.css 里 .notice 是 pointer-events:none）：提示条停在底部正中时
    // 会盖住串口输入框这些控件，以前点一下点到的是提示条、把它关掉了，要点第二次才进输入框。
    // 关闭只认右边这颗 ×（只有它单独放开了 pointer-events）
    <div className={`notice ${notice.kind}`}>
      {notice.text}
      {notice.action && (
        <button
          type="button"
          className="notice-action"
          onClick={() => {
            const run = notice.action?.run;
            appStore.set({ notice: null });
            run?.();
          }}
        >
          {notice.action.label}
        </button>
      )}
      <button type="button" className="notice-close" aria-label="关掉这条提示" title="关掉" onClick={() => appStore.set({ notice: null })}>
        ×
      </button>
    </div>
  );
}

/** 错误边界：某一块界面出错时只坏那一块，并在原位说明是哪里出了问题，不整页白屏 */
class Guard extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="panel guard">
        <div className="panel-title">「{this.props.name}」这一块出了点问题</div>
        <div className="pad small">
          <div className="msg error">
            先点下面的「重试」，还不行就把软件关掉重新打开。你写的东西都在（改动会自动留着，下次打开还在）。
          </div>
          <div className="guard-detail dim small">技术细节（找老师排查时用）：{this.state.error.message}</div>
          <button className="btn sm" onClick={() => this.setState({ error: null })}>
            重试
          </button>
        </div>
      </div>
    );
  }
}

function Workbench() {
  return (
    <div className="app view-enter" onPointerDown={unlockAudio}>
      {/* .app 是固定三行的表格布局，所以顶栏和任务条要放在同一个格子里，不能各占一格 */}
      <div className="wb-top">
        <Guard name="顶栏">
          <TopBar />
        </Guard>
        <Suspense fallback={null}>
          <Guard name="课堂任务">
            <TaskBar />
          </Guard>
        </Suspense>
      </div>
      <div className="main">
        <aside className="col left">
          <Guard name="元件库">
            <PartsLibrary />
          </Guard>
          <Guard name="元件参数">
            <PropertiesPanel />
          </Guard>
        </aside>
        <section className="col center">
          <Guard name="电路画布">
            {/* 线头落到导线上 = 接出 T 形分支：拆线 + 接线点 + 接线一步做完（actions.connectToWire，撤销一次全退回去） */}
            <Canvas onWireToWire={wireToWireFromCanvas} />
          </Guard>
        </section>
        <aside className="col right">
          <Guard name="代码编辑器">
            <Editor />
          </Guard>
          <Guard name="运行情况">
            <DebugPanel />
          </Guard>
        </aside>
      </div>
      <Guard name="底部面板">
        <BottomPanel />
      </Guard>
      <NoticeBar />
    </div>
  );
}

/** 帮助中心：盖在整个工作台上的大面板。Esc 或点右上角 × 关闭；点面板外面的暗处也关 */
function HelpOverlay() {
  const open = useApp((s) => s.showHelp);
  // 全局搜索搜到某一节时带着节号进来（openHelp(section)）：面板按它直接跳过去；关的时候清掉，下次从顶栏按钮打开停在上次的位置
  const section = useApp((s) => s.helpSection);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') appStore.set({ showHelp: false });
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (appStore.get().helpSection !== null) appStore.set({ helpSection: null });
    };
  }, [open]);
  // 窗顶伸进右上角窗口按钮区的时候，把窗推到按钮区下面（1100 宽这类小窗口里 × 会被窗口按钮压住）
  const overlayRef = useRef<HTMLDivElement>(null);
  useDodgeWindowButtons(overlayRef, open);
  if (!open) return null;
  const close = () => appStore.set({ showHelp: false });
  return (
    <div
      className="help-overlay"
      ref={overlayRef}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="help-window">
        <button className="help-close" title="关闭帮助（Esc）" aria-label="关闭帮助" onClick={close}>
          ×
        </button>
        <Guard name="帮助中心">
          <HelpPanel key={section ?? 'help'} initialSection={section ?? undefined} />
        </Guard>
      </div>
    </div>
  );
}

function Launch() {
  const scenery = useApp((s) => s.scenery);
  const color = useApp((s) => s.sceneryColor);
  const projectName = useApp((s) => s.project.name);
  const lastEditedAt = metaStore.get().lastEditedAt;
  const enter = () => appStore.set({ view: 'work' });
  const hasDraft = lastEditedAt > 0;
  const openExample = (id: string) => {
    // 自带的例程 + 老师导入的例程（老师的没有编号时拿名字当编号，见 actions.ts 的 loadExample）
    const ex = allExamples(EXAMPLES).find((x) => x.id === id);
    // 现在的实验有没保存的改动时会先问一声；学生选了“回去保存”就不进工作台
    if (ex) void loadExample(ex.name, ex.project).then((ok) => ok && enter());
  };
  // 主界面选哪套样子（几套同时在、给作者挑；没选就是原来的启动页），接口都一样
  const Page = launchComponent() ?? LaunchPage;
  return (
    <>
      <Page
        scenery={scenery}
        color={color}
        onEnter={enter}
        windowButtons={<WindowButtons float />}
        projectName={hasDraft ? projectName : undefined}
        lastEditedAt={hasDraft ? lastEditedAt : undefined}
        onResume={hasDraft ? enter : undefined}
        onOpenExample={openExample}
        daily={
          <DailyPanel
            category="ai"
            projectName={hasDraft ? projectName : undefined}
            lastEditedAt={hasDraft ? lastEditedAt : undefined}
            onResume={hasDraft ? enter : undefined}
            onOpenExample={openExample}
          />
        }
      />
      <NoticeBar />
    </>
  );
}

export default function App() {
  const view = useApp((s) => s.view);
  // 两个界面之间的过渡（主界面 ⇄ 工作台，作者 12-17：「两个界面转换要有动画」）：
  // view 一变，原来那一层不马上卸载，留在上面（.is-leaving）让面板依次退场、整层淡出，到点再走；
  // 新的那一层（.is-entering）同时进来。两层铺的是同一张风景，所以中间不会闪黑。动画在 scene.css。
  const [scene, setScene] = useState<{ live: typeof view; leaving: typeof view | null }>({ live: view, leaving: null });
  if (scene.live !== view) {
    // 系统设了「减少动态效果」就直接换，不演
    const keep = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? null : scene.live;
    setScene({ live: view, leaving: keep });
  }
  useEffect(() => {
    if (!scene.leaving) return undefined;
    const t = window.setTimeout(() => setScene((s) => (s.leaving ? { ...s, leaving: null } : s)), SCENE_MS);
    return () => window.clearTimeout(t);
  }, [scene.leaving, scene.live]);
  const theme = useApp((s) => s.settings.theme);
  const accentFromScenery = useApp((s) => s.settings.accentFromScenery);
  const panelOpacity = useApp((s) => s.settings.panelOpacity);
  const sceneryUrl = useApp((s) => s.scenery?.url);
  const color = useApp((s) => s.sceneryColor);
  const buzzerVolume = useApp((s) => s.settings.buzzerVolume);
  const circuit = useApp((s) => s.project.circuit);

  // 界面挂载好了，把 index.html 里的加载底淡出
  useEffect(() => {
    const splash = document.getElementById('splash');
    if (!splash) return undefined;
    const t = setTimeout(() => splash.remove(), 600);
    requestAnimationFrame(() => splash.classList.add('gone'));
    return () => clearTimeout(t);
  }, []);

  // 本机服务：工具状态 + 每日风景；想一打开就听音乐的话，播放器现在就起
  useEffect(() => {
    fetchHealth()
      .then((h) => appStore.set({ health: h }))
      .catch(() => notify('error', '连不上芯工坊的本机服务。请双击「芯工坊 SNCC」图标打开软件，不要直接双击网页文件。'));
    fetchScenery()
      .then((s) => appStore.set({ scenery: s }))
      .catch(() => undefined);
    if (appStore.get().settings.musicAutoplay) void player.boot();
    void unlockAudio;
  }, []);

  // 风景换了就重新取主色调
  useEffect(() => {
    if (!color) return;
    const root = document.documentElement;
    const accent = accentFromScenery ? readableAccent(color) : '';
    if (accent) {
      root.style.setProperty('--accent', accent);
      root.style.setProperty('--accent-soft', `${accent}33`);
      root.style.setProperty('--accent-glow', `${accent}61`);
    } else {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-soft');
      root.style.removeProperty('--accent-glow');
    }
  }, [color, accentFromScenery]);

  // 配色方案 + 面板透明度
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.style.setProperty('--panel-alpha', String(panelOpacity));
  }, [theme, panelOpacity]);

  // 仿真里的蜂鸣器
  useEffect(() => {
    const passive = new Set(circuit.parts.filter((p) => p.type === 'buzzer_passive').map((p) => p.id));
    let last = 0;
    const update = () => {
      const now = performance.now();
      if (now - last < 50) return;
      last = now;
      const active = new Map<string, { freq: number; passive: boolean }>();
      // 蜂鸣器响不响跟着画布上显示的状态走（R06 #9：以前一暂停 / 一单步就全哑了，画布上却画着“在响”）。
      // 有源蜂鸣器是“引脚给着电就响”，暂停时引脚电平还在，就该还响着；
      // 无源蜂鸣器要靠单片机不停地翻转引脚才出声，仿真一停它就没有声音了
      const rs = appStore.get().runState;
      if (rs === 'running' || rs === 'paused') {
        for (const [id, st] of Object.entries(simStore.get().frame.parts)) {
          const v = st.view as { on?: boolean; frequency?: number } | undefined;
          const isPassive = passive.has(id);
          if (v && v.on && v.frequency && !(isPassive && rs !== 'running')) active.set(id, { freq: v.frequency, passive: isPassive });
        }
      }
      buzzerSynth.update(active, buzzerVolume);
    };
    return simStore.subscribe(update);
  }, [circuit, buzzerVolume]);

  // 风景到了就算主色调（图在界面线程里缩小了算）
  useEffect(() => {
    if (!sceneryUrl) return;
    void dominantColor(sceneryUrl).then((c) => {
      if (appStore.get().scenery?.url === sceneryUrl && c) appStore.set({ sceneryColor: c });
    });
    // 同一张图顺手取一套调色板（--scene-1…5）：主界面的面板、光效按今天的风景换颜色
    void scenePalette(sceneryUrl).then((p) => {
      if (appStore.get().scenery?.url === sceneryUrl) setScenePalette(p);
    });
  }, [sceneryUrl]);

  // 学习事件：打开软件记一笔（芯片养成、学情报告从这一笔知道“今天来过”）
  useEffect(() => {
    recordLearn({ t: 'app-open' });
  }, []);

  // 界面不设全局快捷键（作者 2026-12-17：「不要搞任何快捷键误触，电路图的快捷就可以」）。
  // F1 / F5 / F10 / F11 在这里只拦浏览器自己的默认行为（打开帮助页 / 刷新 / 全屏），不再触发软件动作；
  // 还有动作的只有 Ctrl+S 保存实验，以及电路的撤销重做 / 复制（下面）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return; // 输入法正在选字：这时候的按键不是给软件的
      if (e.key === 'F11') {
        // 浏览器自己的 F11 全屏拦下来，不会两套全屏叠着。全屏 ⇄ 小窗口只从界面按钮走：
        // 全屏时右上角的 ⤢，小窗口时带字的「全屏」按钮
        e.preventDefault();
        return;
      }
      if (appStore.get().view !== 'work') return;
      if (appStore.get().confirm) return; // 正在问“要不要丢掉没保存的改动”：这时候快捷键都不响应，免得顺手按出别的事
      const t = e.target as HTMLElement | null;
      if (e.key === 'F1') {
        // 浏览器默认的 F1 会去打开它自己的帮助页，拦下来；帮助中心从顶栏的「帮助中心」按钮开
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
        // Ctrl+S 在哪里按都是“保存实验”（编辑器里 Monaco 自己不占这个键）。浏览器默认的“保存网页”被桌面窗口关了，
        // 这里再拦一道：走备用窗口（Edge 应用窗口）时也不会弹出浏览器的保存网页框
        e.preventDefault();
        requestSave();
        return;
      }
      // 事件不是从元素上冒上来的话（比如自动化测试直接派发在 window 上）target 没有 closest
      const inside = (sel: string) => t instanceof Element && !!t.closest(sel);
      // F5 会刷新网页，只拦浏览器默认行为；F5 / F10 都不再当编译 / 单步的快捷键，要跑点按钮
      if (e.key === 'F5' || e.key === 'F10') {
        if (inside('.monaco-editor')) return;
        e.preventDefault();
        return;
      }
      if (inside('input, textarea, select')) return;
      const inEditor = inside('.monaco-editor');
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (inEditor) return; // 代码的撤销 / 重做是 Monaco 自己的（Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y）
      if (ctrl && !e.altKey && k === 'd') {
        // Ctrl+D 在浏览器里是“收藏此页”，拦下来换成“复制选中的元件”
        e.preventDefault();
        duplicateSelection();
        return;
      }
      if (ctrl && !e.altKey && (k === 'z' || k === 'y')) {
        // 撤销 / 重做电路的改动（焦点不在编辑器的时候）。浏览器里 Ctrl+Z 没有别的用处，不必留
        const redo = k === 'y' || e.shiftKey;
        e.preventDefault();
        if (redo) redoCircuit();
        else undoCircuit();
        return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 让它像“软件”而不是“网页”（桌面窗口那头另外还关了一批浏览器行为，见 desktop\SnccWindow.cs）：
  //  - 右键菜单只在能打字的地方保留（代码编辑器、输入框：学生要用它复制粘贴）。
  //    其余地方是软件自己的操作（画布有右键菜单、按住右键拖动平移），不要浏览器的“重新加载 / 查看源代码”
  //  - 整个界面不许像网页那样被放大缩小（Ctrl + 滚轮、触摸板捏合、Ctrl + 加减号和 0）：面板是按窗口排的，
  //    一缩放版面就乱。画布自己的滚轮缩放在 Canvas.tsx 里处理，不受影响
  //  - F5 / Ctrl+R 不刷新页面（启动页上也一样：一刷新音乐就停了）。编译运行点编辑器上方的按钮，不走 F5
  //  - 按住鼠标中键不许触发浏览器自带的“自动滚动”（那个带四个箭头的小圆盘，在元件库列表这类能滚的地方
  //    按中键就会冒出来，看着像网页）。中键在画布上是放大缩小；别处按了就当没按
  //  - 把文件拖进窗口 = 导入这个实验文件。不拦的话浏览器会直接“打开”它，整个窗口变成一屏文字
  //  - 关窗口 / 窗口被挡住之前，把还在等的那半秒草稿立刻写下去，免得最后敲的几个字不在草稿里
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor')) return;
      e.preventDefault();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 1) e.preventDefault();
    };
    const filesOf = (e: DragEvent): File[] => {
      const files = [...(e.dataTransfer?.files ?? [])];
      // 元件库往画布拖元件也走浏览器的拖放，那一次没有文件
      return files.length > 0 ? files : [];
    };
    // 拖进来的是 .zip = 更新包（U1），归更新流程管；别的文件还是「导入实验文件」
    const zipOf = (e: DragEvent): File | null => filesOf(e).find((x) => /\.zip$/i.test(x.name)) ?? null;
    const onDragOver = (e: DragEvent) => {
      const zip = zipOf(e);
      if (zip) {
        e.preventDefault();
        updateDragOver(zip);   // 全窗口盖一层「松手，更新到 X.Y.Z」
        return;
      }
      if (filesOf(e).length > 0) e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      // relatedTarget 为空 = 拖出了整个窗口（在窗口里面挪动它不为空），把提示层收掉
      if (e.relatedTarget === null) updateDragEnd();
    };
    const onDrop = (e: DragEvent) => {
      const zip = zipOf(e);
      if (zip) {
        e.preventDefault();
        void updateDrop(zip);  // 交给本机服务校验、暂存；好了去「设置 → 重启并更新」
        return;
      }
      // 拖进来的是作业文件（老师发的 .sncctask.json）：归「作业」面板管，直接开工，别当工程文件导入
      const taskFile = filesOf(e).find((x) => isTaskFile(x.name));
      if (taskFile) {
        e.preventDefault();
        void import('./tasks')
          .then((m) => m.openTaskFile(taskFile))
          .then((err) => {
            if (err) notify('error', err);
          });
        return;
      }
      // 拖进来的是学生交的作业 / 学习记录：直接送进「学情报告 → 收作业汇总」（认的两种和 tasks/handout.ts 的 isHandoutCollectable 一致）
      const handins = filesOf(e).filter((x) => /\.(sncchomework|snccreport)\.json$/i.test(x.name));
      if (handins.length > 0) {
        e.preventDefault();
        void import('./report/collectDrop').then((m) => m.dropHandins(handins));
        return;
      }
      const files = filesOf(e);
      if (files.length === 0) return;
      e.preventDefault();
      // 不认识的文件（txt、图片、exe 这类）：把窗口能收的东西一次说清（Q33），别只回一句“打不开”
      // （认的后缀和上面几段一一对应：实验 .sncc.json/.json、作业 .sncctask.json、收作业 .sncchomework/.snccreport、更新包 .zip）
      const stray = files.find((x) => !/\.(sncc\.json|json|sncctask\.json|sncchomework\.json|snccreport\.json|zip)$/i.test(x.name));
      if (stray) {
        notify(
          'error',
          `「${stray.name}」不是芯工坊能收的文件。拖进窗口能收：实验文件（.sncc.json）、老师发的作业（.sncctask.json）、交的作业和学习记录（.sncchomework.json / .snccreport.json）、更新包（.zip）。代码请复制后贴到右边的编辑器里。`,
        );
        return;
      }
      const f = files.find((x) => /\.(json|sncc\.json)$/i.test(x.name)) ?? files[0];
      void importProjectFile(f);
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushDraft();
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && !e.altKey && k === 'r')) {
        e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === '+' || k === '=' || k === '-' || k === '0')) e.preventDefault();
    };
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('pagehide', flushDraft);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, []);

  // 更新的后台轮询（U1）：查更新状态、更新完成后弹一句「已更新到 X.Y.Z」、上次失败时提醒一次
  useEffect(() => {
    startUpdateWatcher();
  }, []);

  // 桌面窗口（desktop\SnccWindow.cs）来的话：点 × 的时候先问一声有没有没保存的改动；全屏 ⇄ 小窗口切换了要跟着换右上角的按钮。
  // 浏览器 / 备用窗口里没有这条通道：窗口直接关（草稿照常自动留着），也没有那几颗按钮
  useEffect(() => {
    const wv = hostBridge();
    if (!wv) return undefined;
    // 刚起来时和窗口对一下现在是不是全屏（页面加载完之前按过 F11 的话，启动时拿到的标记可能已经过时）。这一次不提示
    let syncing = true;
    wv.postMessage('sncc:get-fullscreen');
    const onMessage = (e: { data: unknown }): void => {
      if (e.data === 'sncc:fullscreen-on' || e.data === 'sncc:fullscreen-off') {
        const on = e.data === 'sncc:fullscreen-on';
        const was = appStore.get().windowFullscreen;
        if (syncing) {
          syncing = false;
          appStore.set({ windowFullscreen: on });
          return;
        }
        if (was === on) return;
        appStore.set({ windowFullscreen: on });
        notify(
          'info',
          on
            ? '已经是全屏了。想变回带标题栏的小窗口：点右上角的 ⤢'
            : '变成小窗口了。想再全屏：点带字的「全屏」按钮',
        );
        return;
      }
      if (e.data !== 'sncc:confirm-close') return;
      flushDraft(); // 先把还在等的那半秒草稿写下去：之后就算窗口被硬关，最后敲的字也在
      // 「退出芯工坊」是学生明确要走的：不问，直接让它关
      if (document.documentElement.dataset.exiting === '1' || isExitApproved() || !isProjectDirty()) {
        wv.postMessage('sncc:close-ok');
        return;
      }
      // 先告诉窗口“我在问了”：它会一直等学生答，不会超时把窗口硬关掉
      wv.postMessage('sncc:close-ask');
      void askConfirm({
        title: '关掉芯工坊？',
        body: '这个实验有还没保存的改动。关掉以后它们会留在这台电脑里，下次打开点「继续上次的实验」还能接着做。\n要带到别的电脑上去的，先保存或导出成文件。',
        okText: '不保存，关掉',
        cancelText: '先不关',
        danger: true,
      }).then((ok) => wv.postMessage(ok ? 'sncc:close-ok' : 'sncc:close-stay'));
    };
    wv.addEventListener('message', onMessage);
    return () => wv.removeEventListener('message', onMessage);
  }, []);

  return (
    <>
      {(scene.live === 'work' || scene.leaving === 'work') && <SceneryLayer />}
      {(['launch', 'work'] as const).map((v) => {
        const live = v === scene.live;
        const leaving = v === scene.leaving;
        if (!live && !leaving) return null;
        return (
          <div
            key={v}
            className={`scene-wrap scene-${v}${live && scene.leaving ? ' is-entering' : ''}${leaving ? ' is-leaving' : ''}`}
            inert={leaving}
            aria-hidden={leaving || undefined}
          >
            {v === 'work' ? <Workbench /> : <Launch />}
          </div>
        );
      })}
      {scene.live === 'work' && <HelpOverlay />}
      <Suspense fallback={null}>
        <Guard name="待机风景">
          <IdleScenery />
        </Guard>
      </Suspense>
      <Suspense fallback={null}>
        <Guard name="芯片养成">
          <PetOverlay />
        </Guard>
      </Suspense>
      <Suspense fallback={null}>
        <Guard name="演示模式">
          <PresentOverlay />
        </Guard>
      </Suspense>
      <HomePanelHost />
      <ConfirmDialog />
      <UpdateDropOverlay />
    </>
  );
}
