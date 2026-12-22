/**
 * 原理图画布：放元件、点引脚拖线、拖动、框选、右键菜单、缩放平移，运行时叠上灯亮 / 数码管 / LCD 的状态，
 * 可点区域（按键 / 开关 / 电位器）照常可点可拖。
 * 鼠标（作者 12-16 定的，按 Proteus 那类软件的习惯）：滚轮 = 以鼠标为锚缩放；Shift + 滚轮 = 左右移；
 * 按住右键拖动 = 平移（原地点右键出菜单）；中键 = 放大缩小（按住上下拖连续缩放，原地点一下放大一档，Shift + 中键缩小一档）；
 * 空格按住拖动也能平移。
 * 加元件只有一条路：从左边元件库把卡片拖到画布上（左键点卡片是看介绍，不会添加）。
 * 坐标：元件的 x,y 是元件原点在“世界坐标”里的位置；世界坐标经平移缩放画到屏幕上。
 * 样式在同目录 canvas.css，覆盖 styles.css「画布」段的旧规则。
 * 连线手感（WI2 2026-12-17，作者「连线还是不顺利」）：
 *   - 引脚可按圈屏幕恒定（≥9px 半径，缩到多小都点得到；低倍率圈重叠时点选 / 悬停都取圈里最近的引脚）；
 *   - 拖线头吸引脚 16 屏幕像素、吸导线线身 12 屏幕像素（那根线亮橙加粗 + 吸附点）；松手那一刻用松手坐标重判；
 *   - 落在导线上 = 接到这根线上（T 形分支）：画布把「起点、哪根线的哪一点、拖出来的形状」交给 onWireToWire，
 *     外面一步做完拆线 + 放接线点 + 接线（actions.connectToWire，撤销一次全退回去）；接不成当取消；
 *   - 点一下起点、再点一下终点的两步模式里预览线全程跟手（以前松手就断，线头钉在原地）；
 *   - pointermove 一律 rAF 合并（一帧最多一次 React 更新），拖线预览的路由器按 doc 缓存、预览不占车道账本。
 */
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent as RDragEvent,
  type MouseEvent as RMouseEvent,
  type PointerEvent as RPointerEvent,
  type ReactNode,
} from 'react';
import {
  JUNCTION_TYPE,
  PART_DEFS,
  type CircuitDoc,
  type HitArea,
  type PartDef,
  type PartInst,
  type PinRef,
  type Wire,
} from '@sncc/circuit';
import { addPart, addWire, deleteSelection, duplicateSelection, flipParts, moveParts, partLabel, rotateParts, select, setPartProps, setWireVia } from '../actions';
import { unlockAudio } from '../audio';
import { mergeCircuitHistory } from '../circuitHistory';
import { hitDragIntent, hitDragMovesPart, hitSend, MOVE_DEAD_PX, type HitPhase } from '../canvas/hitDrag';
import { exampleZoomPost, type ExampleZoomPost } from '../exampleZoom';
import { boxShown, revealBox, type WorldBox } from '../canvas/reveal';
import {
  computeNets,
  defOf,
  edgePanVelocity,
  allPartIds,
  fitViewTo,
  insertViaAt,
  mapHitAreas,
  materializeVia,
  marqueePick,
  nearestSegment,
  newId,
  NOTE_FONT,
  NOTE_PAD,
  noteBox,
  noteLayout,
  orthogonalizeVia,
  MIN_HIT_PX,
  padHitAreas,
  shellKeepFor,
  partMarkup,
  partSize,
  pathOf,
  reanchorVia,
  pinKey,
  pinPositions,
  segmentShiftable,
  shiftViaSegment,
  snapGrid,
  toggleInSelection,
  viewWorldAt,
  wireRoute,
  type Pt,
} from '../circuitUtil';
import { sim } from '../sim/client';
import { appStore, notify, simStore, useApp, useSim } from '../store';
import { runTidy, type TidyMoveMap } from '../tidy';
import { JunctionLayer, WiringHints, WiringWarningsLayer, createSmartRouter, crossesParts, wiringWarnings, type SmartEnd, type SmartRouter } from '../wiring';
import { wireAt } from '../wiring/wireHit';
import { CanvasPet } from '../pet/CanvasPet';
import './canvas.css';

interface View {
  x: number;
  y: number;
  scale: number;
}

const MIN_SCALE = 0.1; // 10%
const MAX_SCALE = 4; // 400%
const ZOOM_STEP = 1.2;
const GRID = 2;
/** 「带回画面」（撤销 / 重做 / 拖出画布松手以后）：换回来的东西离画面边缘至少留这么多像素；滚过去大约这么久（先快后慢） */
const REVEAL_PAD = 40;
const REVEAL_MS = 240;
/** 拖线头的引脚吸附半径（屏幕像素）：离引脚这么近就吸上去，仍取最近的（WI2 前是 10，够不着） */
const PIN_SNAP_PX = 16;
/** 拖线头的导线吸附半径（屏幕像素）：线头离某根已有导线的线身这么近就吸上去，松手可拆线接入 */
const WIRE_SNAP_PX = 12;
/** 引脚可按半径的下限（屏幕像素）：.pin-hit 的世界半径按 max(6, 这个值/scale) 算——缩到 10% 也至少 9px，点得到 */
const PIN_HIT_PX = 9;
/**
 * 按在某个元件身上时，离最近那只引脚的真身超过这么多屏幕像素，就算按元件（抓元件）、不算从引脚拉线。
 * 可按圈在屏幕上恒定 9 像素半径，缩得小时（板子例程 41%）三极管的身位才 8×10 像素，整个被引脚圈盖住——
 * 以前抓小元件一半概率误进连线、多出几根线（12-18 手感审计实测拖 8 个多出 4 根）。空白处照旧 9 像素。
 */
const PIN_DIRECT_PX = 5;
// 拖元件的死区（MOVE_DEAD_PX，屏幕像素）：挪不过这么多不算拖，原地松手只是点选、不记撤销（和右键平移、拖线段一个门槛）。
// 常量在 canvas/hitDrag.ts：运行态可点区域上「按住后要拖走」用的是同一个数，别在这再写一份
/** 引脚点的屏幕半径下限（像素）：缩得小时引脚点不至于小到看不见（3.2 世界单位在 41% 下只有 1.3 像素） */
const PIN_DOT_MIN_PX = 2;
/** 边缘自动平移（Q15）：鼠标离画布边这么近（或拖出画布）就开始平移 */
const EDGE_PAN_PX = 24;
/** 边缘自动平移的封顶速度（屏幕像素 / 秒）：越靠边越快，贴到边满速 */
const EDGE_PAN_SPEED = 900;

type Drag =
  /** button：2 = 按住右键拖动（原地点右键还是出菜单，所以要先挪过几像素才算拖，moved 记这件事） */
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number; button?: number; moved?: boolean }
  /** 中键：按住上下拖 = 以按下时指的位置 (ax, ay) 为锚连续缩放（start 是按下时的倍数）；原地按一下 = 放大一档 */
  | { kind: 'zoom'; sx: number; sy: number; start: number; ax: number; ay: number }
  /** cx / cy 是按下时的屏幕坐标，started = 已经挪过了死区（见 MOVE_DEAD_PX） */
  | { kind: 'move'; ids: string[]; sx: number; sy: number; dx: number; dy: number; cx: number; cy: number; started: boolean }
  /** 空白处按下拖动 = 框选；base 是框选前已经选中的；mode：Shift = 追加、Alt = 从选择里去掉（Q41），
   *  两个都不按 = 换成只选框住的 */
  | { kind: 'marquee'; sx: number; sy: number; wx: number; wy: number; base: string[]; moved: boolean; mode: 'add' | 'remove' | 'set' }
  | { kind: 'wire'; sx: number; sy: number }
  /** 拖导线的拐点手柄：base 是按下时物化好的拐点列表（自动线的中间点先照抄一份），viaIndex 是正在拖的那个 */
  | { kind: 'viadrag'; wireId: string; viaIndex: number; base: Array<[number, number]> }
  /**
   * 按在导线中段上拖 = 整段平移。segIndex 是按下时折线里的段号；horiz 记段的走向（横段只改 y，竖段只改 x）；
   * segCoord 是被拖段的坐标（横段取 y / 竖段取 x）；basePts 是按下时的整条折线；挪过 4px 才算真的在拖（不然只是点选）
   */
  | { kind: 'segshift'; wireId: string; segIndex: number; horiz: boolean; segCoord: number; basePts: Array<[number, number]>; started: boolean; sx: number; sy: number };

interface Draft {
  from: PinRef;
  to: { x: number; y: number };
  snap: PinRef | null;
  /** 线头吸到已有导线线身上时的命中：哪根线、身上哪个点（高亮 + 松手拆线接入用） */
  wire: { id: string; x: number; y: number } | null;
}

/** 这一把拖动要不要带边缘自动平移（Q15）：拖元件（过了死区）、拉线头、框选（挪过）、拖拐点、拖线段（过了死区） */
const panDragKind = (d: Drag): boolean =>
  d.kind === 'wire' || d.kind === 'viadrag' || (d.kind === 'move' && d.started) || (d.kind === 'marquee' && d.moved) || (d.kind === 'segshift' && d.started);

interface CtxMenu {
  x: number;
  y: number;
  partId?: string;
  wireId?: string;
}

interface PinTipInfo {
  label: string;
  desc: string;
  net: string;
  partId: string;
  pinName: string;
}

interface PinEntry {
  ref: PinRef;
  x: number;
  y: number;
  netId: number | undefined;
}

interface WireGeom {
  w: Wire;
  pts: Array<[number, number]>;
  d: string;
  power: 'vcc' | 'gnd' | null;
  netId: number | undefined;
}

const clampScale = (s: number): number => Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
/** 测量专用（?renderprobe 才开）：svg 上记一个渲染序号，量「悬停 / 拖动时画布真的重渲染了几次」。不带参数零开销 */
const RENDER_PROBE = typeof location !== 'undefined' && location.search.includes('renderprobe');
let renderSeq = 0;

/** 把缩放改成 scale，并且让画布上 (mx, my) 这一点（相对画布左上角的像素）底下的图纸内容原地不动 */
const zoomAt = (v: View, mx: number, my: number, scale: number): View => ({ scale, x: mx - ((mx - v.x) / v.scale) * scale, y: my - ((my - v.y) / v.scale) * scale });

/** 运行态的“指纹”：没变的元件拿到同一个字符串，useSyncExternalStore 就不会叫它重渲染 */
const viewSig = (view: unknown): string => (view === undefined || view === null ? '' : JSON.stringify(view));

const PartBody = memo(function PartBody({ inst, def, selected, label, dx, dy }: { inst: PartInst; def: PartDef; selected: boolean; label: string; dx: number; dy: number }) {
  // 翻转（左右 / 上下镜像）和旋转（空格，每按一下 90°）只动图形；图形里的文字（引脚名、段标号这些）不反着写也不倒着，见 partMarkup。
  // 占位宽高按转过的算（partSize）：转了 90° / 270° 时宽高对调，选中框和点选范围才是对的
  const markup = partMarkup(def.svg(inst), inst, def);
  const ps = partSize(inst, def);
  return (
    <g transform={`translate(${inst.x + dx} ${inst.y + dy})`} data-kind="body" data-part={inst.id} className={selected ? 'part sel' : 'part'}>
      {selected && <rect x={-7} y={-19} width={ps.w + 14} height={ps.h + 26} rx={7} className="part-sel-box" />}
      <g dangerouslySetInnerHTML={{ __html: markup }} />
      <rect x={0} y={0} width={ps.w} height={ps.h} fill="transparent" />
      <text className="part-label" x={0} y={-7}>
        {label}
      </text>
    </g>
  );
});

/**
 * 一块可点区域。area 是画出来、接鼠标的矩形（已经按缩放补到屏幕上至少 MIN_HIT_PX 像素见方，见 padHitAreas）；
 * range 是元件定义里原本那一块——「拖动改数值」的比例按它算，补出来的边不改变数值的范围。
 * pick 有值 = 这是垫在几块下面的「兜底」层（拨码、键盘这种几块挤在一起的元件）：点到它身上算离鼠标最近的那一块，
 * 按下去到松手之前一直算这一块。缩得很小时单块只剩几个像素高（拨码 4 位在 41% 下总共 25 像素），
 * 有了这一层，点到元件上哪儿都有反应，没有「点了没动静」的死区。
 *
 * 按住拖走（2026-12-19 Q49，作者「还是不能移动时翻转元件」）：以前按下去就立刻当成操作，运行态想挪一个开关 / 按键
 * 怎么拖都不动、空格和 X / Y 也没反应（这些矩形整个盖在元件身上，画布自己的按下处理根本收不到）。现在：
 *   - 按住不动就松开 = 操作它，和以前一样（按键按下就生效；开关松手那一下拨，一次点击只算一次）；
 *   - 按住拖过了死区（和编辑态拖元件同一个门槛）= 拖整个元件，这一次不算操作：开关不许被顺带拨一下，
 *     自复位按键要当作已经松开。转成拖元件以后，选中 / 跟手 / 空格转 / X Y 翻 / 吸附 / 撤销全走画布原来那一套。
 * 发不发、发什么看 canvas/hitDrag 的判定表；电位器（拖着调数值）不在这套里，见 hitDragMovesPart。
 */
function AreaRect({
  inst,
  area,
  range,
  pick,
  onGrab,
}: {
  inst: PartInst;
  area: HitArea;
  range: HitArea;
  pick?: HitArea[];
  /** 按住这块区域拖过了死区 = 学生要拖走整个元件：告诉画布把这一下转成拖元件。带按下时的屏幕坐标（拖动的起点按它算，
   *  第一下挪出去的那段不丢）和当时按没按 Shift（加进 / 去掉选择，和编辑态点元件一样） */
  onGrab?: (partId: string, press: { x: number; y: number; shift: boolean }) => void;
}) {
  // 这一次按下认的是哪一块（兜底层按下去以后到松手都不换；转成拖元件了就清掉）
  const held = useRef<HitArea | null>(null);
  // 按下那一刻的屏幕坐标和修饰键；dragging = 这一下已经转成拖元件了（之后热区自己什么都不做，移动和松手都归画布）
  const press = useRef<{ x: number; y: number; shift: boolean; dragging: boolean } | null>(null);
  const toLocal = (e: RPointerEvent<SVGRectElement>): { x: number; y: number } => {
    const ctm = (e.currentTarget.ownerSVGElement as SVGSVGElement).querySelector('[data-world="1"]') as SVGGElement | null;
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.getScreenCTM()!.inverse());
    return { x: p.x - inst.x, y: p.y - inst.y };
  };
  const ratioOf = (e: RPointerEvent<SVGRectElement>, r: HitArea): number => {
    const l = toLocal(e);
    // 横着的热区按 x 算、竖着的按 y 算：元件转过 90° 以后热区是竖的，拖动的手感方向还是跟着热区的长边走
    const horiz = r.w >= r.h;
    return Math.max(0, Math.min(1, ((horiz ? l.x : l.y) - (horiz ? r.x : r.y)) / Math.max(1, horiz ? r.w : r.h)));
  };
  const nearest = (e: RPointerEvent<SVGRectElement>): HitArea => {
    const l = toLocal(e);
    let best = pick![0];
    let bestD = Infinity;
    for (const r of pick!) {
      const d = Math.hypot(l.x - (r.x + r.w / 2), l.y - (r.y + r.h / 2));
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  };
  const post = (t: HitArea, value: boolean | number | null): void => {
    sim.post({ type: 'control', partId: inst.id, control: t.control, value });
  };
  /** 这一下该不该发、发给仿真什么，看 canvas/hitDrag 的判定表（回 undefined = 什么都不发） */
  const send = (phase: HitPhase, t: HitArea): void => {
    const v = hitSend(phase, t.action);
    if (v !== undefined) post(t, v);
  };
  const down = (e: RPointerEvent<SVGRectElement>) => {
    if (e.button !== 0) return; // 右键拖动是平移画面，不算是按了这个键
    e.stopPropagation();
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    const t = pick ? nearest(e) : range;
    held.current = t;
    press.current = { x: e.clientX, y: e.clientY, shift: e.shiftKey, dragging: false };
    // 按键立刻按下；电位器按点下去的位置给数值；开关先不发，松手才拨（见 hitSend）
    if (t.action === 'drag') post(t, ratioOf(e, t));
    else send('down', t);
  };
  const move = (e: RPointerEvent<SVGRectElement>) => {
    const t = held.current;
    const p = press.current;
    if (!t || !p || p.dragging || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    // 按住没松、挪过了死区 = 学生要拖走这个元件（和编辑态拖元件同一个门槛；电位器不算，见 hitDragMovesPart）。
    // 转成拖元件以后，后面的移动和松手都由画布原来的拖动逻辑接手（这个矩形还抓着指针，事件照常冒泡到画布）
    if (hitDragMovesPart(t.action) && onGrab && hitDragIntent(p, e.clientX, e.clientY)) {
      p.dragging = true;
      held.current = null;
      send('dragaway', t); // 自复位按键：当作已经松开，不能卡在「按住」；开关什么都不发
      onGrab(inst.id, p);
      return;
    }
    if (t.action === 'drag') post(t, ratioOf(e, t));
  };
  const up = () => {
    const t = held.current;
    held.current = null;
    press.current = null;
    if (!t || t.action === 'drag') return; // 没按着，或者这一下已经转成拖元件了（松手归画布）
    send('up', t); // 开关到这儿才拨；按键松开
  };
  return (
    <rect
      className={pick ? 'hit-cover' : 'hit-area'}
      data-kind="area"
      x={area.x}
      y={area.y}
      width={area.w}
      height={area.h}
      rx={Math.min(4, area.h / 4)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <title>{pick ? pick.map((p) => p.label ?? '').filter(Boolean).join(' / ') : (area.label ?? '')}</title>
    </rect>
  );
}

/** 几块可点区域的外接矩形（给兜底层用） */
function unionOf(areas: HitArea[]): HitArea | null {
  if (areas.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const a of areas) {
    x0 = Math.min(x0, a.x);
    y0 = Math.min(y0, a.y);
    x1 = Math.max(x1, a.x + a.w);
    y1 = Math.max(y1, a.y + a.h);
  }
  return { ...areas[0], x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * 按下点落在哪个元件的身体里（接线点不算），回它的编号；不在任何元件身上回 null。
 * 离最近那只引脚的真身不超过 PIN_DIRECT_PX 屏幕像素时也回 null——那是在点引脚。
 * 例外：单引脚的元件（电源旗 GND / VCC）不算这条——它的引脚圈几乎盖满整个身位
 * （Q01 实测 41% 下旗子中心离自己的引脚只有 3.6px < 5px），按旗子永远「算点引脚」，
 * 旗子本尊就永远点不中。所以按在旗子身位里就算抓它（拖过死区再变成从它的引脚拉线，见 moveLogic）。
 * 几个元件叠着时取身位最小的那个（最像是想抓它）。
 */
function partBodyAt(doc: CircuitDoc, wx: number, wy: number, near: { x: number; y: number } | null, scale: number): string | null {
  let best: PartInst | null = null;
  let bestArea = Infinity;
  for (const inst of doc.parts) {
    if (inst.type === JUNCTION_TYPE) continue;
    const def = defOf(inst);
    if (!def) continue;
    const ps = partSize(inst, def);
    if (wx < inst.x || wx > inst.x + ps.w || wy < inst.y || wy > inst.y + ps.h) continue;
    if (ps.w * ps.h < bestArea) {
      bestArea = ps.w * ps.h;
      best = inst;
    }
  }
  if (!best) return null;
  const bestDef = defOf(best);
  if (bestDef && bestDef.pins.length <= 1) return best.id; // 单引脚（电源旗）：按在身位里就抓它
  if (near && Math.hypot((wx - near.x) * scale, (wy - near.y) * scale) <= PIN_DIRECT_PX) return null;
  return best.id;
}

/**
 * 单个元件的运行态：状态外观（灯亮、数码管这些）+ 可点区域。
 * 订阅是按元件算的：这一份的运行态没变（指纹相同），useSyncExternalStore 根本不会叫它重渲染，
 * 所以 useSim() 每 50ms 来一帧时，只有真的在动的元件才重画。
 */
const PartRuntime = memo(function PartRuntime({
  inst,
  def,
  dx,
  dy,
  showState,
  interactive,
  scale,
  onGrab,
}: {
  inst: PartInst;
  def: PartDef;
  dx: number;
  dy: number;
  showState: boolean;
  interactive: boolean;
  /** 画布缩放：可点区域要补到屏幕上至少 MIN_HIT_PX 像素见方 */
  scale: number;
  /** 可点区域上按住拖过死区 = 拖走这个元件（Q49，见 AreaRect）。画布给的是稳定引用，别让它打破这里的 memo */
  onGrab?: (partId: string, press: { x: number; y: number; shift: boolean }) => void;
}) {
  const wantState = showState && !!def.svgState;
  const wantAreas = interactive && !!def.hitAreas;
  useSyncExternalStore(simStore.subscribe, () => (wantState || wantAreas ? viewSig(simStore.get().frame.parts[inst.id]?.view) : ''));
  const view = wantState || wantAreas ? simStore.get().frame.parts[inst.id]?.view : undefined;
  const stateHtml = wantState ? def.svgState?.(inst, view) : undefined;
  const ranges = mapHitAreas(wantAreas ? def.hitAreas?.(inst, view) ?? [] : [], inst, def);
  const areas = padHitAreas(ranges, scale, MIN_HIT_PX, shellKeepFor(ranges, def.size));
  // 几块挤在一起的（拨码、键盘）：外面垫一层兜底的，点到元件上哪儿都算离鼠标最近的那一块（见 AreaRect 的 pick）
  const cover = ranges.length > 1 ? padHitAreas([unionOf(ranges)!], scale)[0] : null;
  if (!stateHtml && areas.length === 0) return null;
  return (
    <>
      {stateHtml && (
        <g
          transform={`translate(${inst.x + dx} ${inst.y + dy})`}
          pointerEvents="none"
          className="part-state"
          dangerouslySetInnerHTML={{ __html: partMarkup(stateHtml, inst, def) }}
        />
      )}
      {areas.length > 0 && (
        // data-part：右键点在这些矩形上时，画布靠它找到底下那个元件、给它出菜单（Q49）
        <g transform={`translate(${inst.x + dx} ${inst.y + dy})`} className="hit-areas" data-part={inst.id}>
          {cover ? <AreaRect inst={inst} area={cover} range={cover} pick={ranges} onGrab={onGrab} /> : null}
          {areas.map((a, i) => (
            <AreaRect key={`${inst.id}:${a.control}`} inst={inst} area={a} range={ranges[i]} onGrab={onGrab} />
          ))}
        </g>
      )}
    </>
  );
});

const WiresLayer = memo(function WiresLayer({
  geom,
  hoverNet,
  selectedNet,
  selectedWire,
  hitWire,
}: {
  geom: WireGeom[];
  hoverNet: number | undefined;
  selectedNet: number | undefined;
  selectedWire: string | null;
  /** 拖线头吸住的那根导线：亮橙加粗（WI2，「可以直接连到导线上」的可视反馈） */
  hitWire: string | null;
}) {
  return (
    <g className="wires">
      {geom.map((g) => {
        if (!g || !g.d) return null;
        const hl = (hoverNet !== undefined && g.netId === hoverNet) || (selectedNet !== undefined && g.netId === selectedNet);
        return (
          <g key={g.w.id}>
            {/* 好点的透明粗描边：屏幕上约 10px 宽（不随缩放变细），悬停 / 点选 / 右键都容易命中 */}
            <path d={g.d} data-kind="wire" data-wire={g.w.id} className="wire-hit" vectorEffect="non-scaling-stroke" />
            <path
              d={g.d}
              data-kind="wire"
              data-wire={g.w.id}
              className={`wire${g.power === 'vcc' ? ' vcc' : g.power === 'gnd' ? ' gnd' : ''}${g.w.id === selectedWire ? ' sel' : ''}${hl ? ' hl' : ''}${g.w.id === hitWire ? ' wire-target' : ''}`}
            />
          </g>
        );
      })}
    </g>
  );
});

/**
 * 选中导线的手柄层：中间每个拐点一个小方块（拖它改这一个拐点；自动线的拐点是算出来的，先拖先转手动），
 * 两端引脚画圆环表示焊死在这里、不可拖。方块大小按缩放反着补，屏幕上看恒定约 8px。
 */
const WireHandles = memo(function WireHandles({ geom, scale }: { geom: WireGeom | undefined; scale: number }) {
  if (!geom || geom.pts.length < 2) return null;
  const pts = geom.pts;
  const manual = !!(geom.w.via && geom.w.via.length);
  const s = 1 / scale;
  const last = pts[pts.length - 1];
  return (
    <g className="wire-handles">
      <circle cx={pts[0][0]} cy={pts[0][1]} r={4.5 * s} className="wire-end" />
      <circle cx={last[0]} cy={last[1]} r={4.5 * s} className="wire-end" />
      {pts.slice(1, -1).map((p, i) => (
        <rect
          key={i}
          x={p[0] - 4 * s}
          y={p[1] - 4 * s}
          width={8 * s}
          height={8 * s}
          rx={1.5 * s}
          className={`via-handle${manual ? ' manual' : ' auto'}`}
          data-kind="via-handle"
          data-wire={geom.w.id}
          data-via={i}
        />
      ))}
    </g>
  );
});

/** 引脚层：真实相连的多根线在同一引脚汇成结点（wireCount>=2）；交叉但不相连的线不在半路画结点 */
const PinsLayer = memo(function PinsLayer({
  pins,
  netPower,
  hoverNet,
  selectedNet,
  hoverPin,
  srcKey,
  snapKey,
  draftActive,
  wireCount,
  offsets,
  anim,
  scale,
}: {
  pins: PinEntry[];
  netPower: Map<number, 'vcc' | 'gnd' | null>;
  hoverNet: number | undefined;
  selectedNet: number | undefined;
  hoverPin: string | null;
  srcKey: string | null;
  snapKey: string | null;
  draftActive: boolean;
  wireCount: Map<string, number>;
  offsets: { dx: number; dy: number; ids: string[] };
  anim: Record<string, { dx: number; dy: number }> | null;
  scale: number;
}) {
  // 可按圈屏幕上至少约 9px 半径（不随缩放缩没，WI2；照 overlays 的「世界尺寸除以 scale」算法）：
  // 放大时按原来的 6 世界单位算（9/scale 比 6 小），缩小时圈放大——点选 / 悬停都按圈里最近的那只算（见指针处理）
  const hitR = Math.max(6, PIN_HIT_PX / scale);
  return (
    <g className="pins">
      {pins.map((p) => {
        // 「帮我整理」的滑动过渡（anim，按元件各挪各的）优先；拖动中的整体偏移（offsets）其次
        const t = anim ? anim[p.ref.part] : undefined;
        const o = t ?? (offsets.ids.includes(p.ref.part) ? offsets : null);
        const key = pinKey(p.ref);
        let c = 'pin';
        if ((hoverNet !== undefined && p.netId === hoverNet) || (selectedNet !== undefined && p.netId === selectedNet)) c += ' hl';
        if (key === hoverPin) c += ' hot';
        if (draftActive) c += key === srcKey ? ' src' : ' can';
        if (key === snapKey) c += ' snap';
        const pw = p.netId !== undefined ? netPower.get(p.netId) : null;
        if (pw === 'vcc') c += ' vcc';
        if (pw === 'gnd') c += ' gnd';
        if ((wireCount.get(key) ?? 0) >= 2) c += ' joint';
        return (
          <g key={key} transform={`translate(${p.x + (o ? o.dx : 0)} ${p.y + (o ? o.dy : 0)})`} className={c} data-kind="pin" data-part={p.ref.part} data-pin={p.ref.pin}>
            <circle r={hitR} className="pin-hit" />
            <circle r={Math.max(3.2, PIN_DOT_MIN_PX / scale)} className="pin-dot" />
          </g>
        );
      })}
    </g>
  );
});

/**
 * 引脚气泡的内容（电压要跟着仿真帧走，订阅收在这个小组件里，别让整个画布每 50ms 重画）。
 * 定位的外壳 div 由 Canvas 自己渲染并持有 ref（WI2）：悬停移动时直接改 style，不整画布重渲染。
 */
function PinTipContent({ info, warns }: { info: PinTipInfo; warns?: string[] }) {
  const frame = useSim();
  const st = frame.parts[info.partId]?.pins?.[info.pinName];
  let volt = '';
  if (st) {
    volt = st.logic === 'Z' || !Number.isFinite(st.voltage) ? '高阻（悬空）' : `${st.voltage.toFixed(2)} V · ${st.logic === 1 ? '高电平' : '低电平'}`;
  }
  return (
    <>
      <div className="canvas-tip-title">{info.label}</div>
      {info.desc && <div className="canvas-tip-row">{info.desc}</div>}
      {info.net && <div className="canvas-tip-row">同网络：{info.net}</div>}
      {volt && <div className="canvas-tip-row canvas-tip-volt">{volt}</div>}
      {/* 连线体检说这个元件有问题（app/src/wiring）：画布上它发着红光，这里告诉学生为什么 */}
      {warns?.map((t, i) => (
        <div key={i} className="canvas-tip-row canvas-tip-warn">
          {t}
        </div>
      ))}
    </>
  );
}

function ToolIcon({ children }: { children: ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

/** 空状态的小示意：单片机 + 电阻 + LED，画在浅色纸面上 */
function EmptyArt() {
  return (
    <svg className="canvas-empty-art" viewBox="0 0 260 132" aria-hidden="true">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <rect x="24" y="34" width="92" height="64" rx="6" />
        <text x="70" y="70" textAnchor="middle">
          MCU
        </text>
        {[46, 62, 78, 94].map((y) => (
          <g key={y}>
            <line x1="14" y1={y} x2="24" y2={y} />
            <line x1="116" y1={y} x2="126" y2={y} />
          </g>
        ))}
        <rect x="176" y="40" width="44" height="14" rx="4" />
        <line className="dash" x1="126" y1="47" x2="176" y2="47" />
        <circle cx="206" cy="94" r="10" />
        <line className="dash" x1="206" y1="54" x2="206" y2="84" />
        <line className="dash" x1="196" y1="94" x2="126" y2="94" />
      </g>
    </svg>
  );
}

/**
 * 画布的可选回调：线头松手 / 点按落在一根已有导线上时调。画布只管说「从哪个引脚、落到哪根线的哪一点、
 * 拖出来的线是什么形状」，拆线 + 放接线点 + 接线由外面一步做完（actions.connectToWire，撤销一次就全退回去）。
 * 回 true = 接上了；false / 不传 = 没接成（离引脚太近之类），画布按没吸上处理。
 */
export function Canvas({
  onWireToWire,
}: {
  onWireToWire?: (from: PinRef, wireId: string, pts: Array<[number, number]>, x: number, y: number, via: Array<[number, number]>) => boolean;
} = {}) {
  const doc = useApp((s) => s.project.circuit);
  const projectLoads = useApp((s) => s.projectLoads);
  const selected = useApp((s) => s.selected);
  const selectedWire = useApp((s) => s.selectedWire);
  const runState = useApp((s) => s.runState);
  /** 撤销 / 重做发来的「带回画面」请求的编号（见 actions.ts 的 undoCircuit）；变了就看一眼 */
  const revealN = useApp((s) => s.reveal?.n ?? 0);
  const [view, setView] = useState<View>({ x: 60, y: 40, scale: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  /** 刚松开的那次右键拖动有没有真的拖过（用来决定随后的右键菜单出不出现） */
  const rightDragRef = useRef<{ moved: boolean; at: number } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  /** 这根拖线预览用的 id：正式线和预览用同一个 id，自动走线的错位量就一致，松手不会跳一下 */
  const draftIdRef = useRef('');
  const [hoverPin, setHoverPin] = useState<string | null>(null);
  const [hoverWire, setHoverWire] = useState<string | null>(null);
  /**
   * 悬停气泡只存「停在哪」不存坐标（WI2）：坐标在 ref 里，移动时直接改 DOM 的 style，
   * 一帧最多一次 React 更新都省了——以前每个 move 一次 setState，整张画布跟着重渲染
   */
  const [tipKey, setTipKey] = useState<string | null>(null);
  const [wireTipId, setWireTipId] = useState<string | null>(null);
  const tipPosRef = useRef({ x: 0, y: 0 });
  const wireTipPosRef = useRef({ x: 0, y: 0 });
  const tipElRef = useRef<HTMLDivElement | null>(null);
  const wireTipElRef = useRef<HTMLDivElement | null>(null);
  /** pointermove 的 rAF 泵：事件本身只记坐标，每帧最多处理一次（拖动 / 悬停都走这条，WI2） */
  const pendingMoveRef = useRef<{ x: number; y: number; alt: boolean } | null>(null);
  const moveRafRef = useRef(0);
  /** 拐点编辑的视觉预览：拖动中只改画法不落盘，松手才经 setWireVia 写进工程 */
  const [viaPreview, setViaPreview] = useState<{ id: string; via: Array<[number, number]> } | null>(null);
  const viaPreviewRef = useRef<{ id: string; via: Array<[number, number]> } | null>(null);
  /** rAF 泵真正干活的处理逻辑：每渲染一次就换成最新的（闭包里的 draft / view / 命中表都是新的） */
  /** pointermove 泵里真正的拖动逻辑；wx / wy 有值 = 调用方（边缘自动平移那一帧）已经按新视图算好了世界坐标 */
  const moveLogicRef = useRef<(ev: { x: number; y: number; alt: boolean; wx?: number; wy?: number }) => void>(() => {});
  const [offsets, setOffsets] = useState({ dx: 0, dy: 0, ids: [] as string[] });
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [menu, setMenu] = useState<CtxMenu | null>(null);
  const [gridOn, setGridOn] = useState(true);
  const [overlayOn, setOverlayOn] = useState(true);
  const [spacePan, setSpacePan] = useState(false);
  /** 按住右键平移中（光标 grabbing；右键平移记在 ref 里，光标要跟着状态变就得有一份 state，Q41） */
  const [panning, setPanning] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const dragRef = useRef<Drag | null>(null);
  /** 方向键连发：这一串的第一下之前电路长什么样（连发并成一步撤销用，见 onKey 的方向键分支） */
  const nudgeRef = useRef<{ base: CircuitDoc | null }>({ base: null });
  const spaceRef = useRef(false);
  /** 边缘自动平移（Q15）：循环自己记最后一帧的时刻；raf 挂着说明循环在转 */
  const edgePanRef = useRef<{ raf: number; last: number }>({ raf: 0, last: 0 });
  /** 最后一次鼠标位置（clientX/Y + Alt）：自动平移的循环鼠标停着也要继续算，靠它重跑拖动逻辑 */
  const lastPointerRef = useRef<{ x: number; y: number; alt: boolean } | null>(null);
  /** 鼠标在不在画布上（Ctrl+A 只在画布有焦点或鼠标停在画布上时接管，Q15） */
  const pointerInRef = useRef(false);
  /** 这一发按键「落下时」有没有模态浮层开着（捕获阶段盖章，Q15/Q16）：确认框的 Esc 处理比画布先跑，
   *  等冒泡到画布时弹窗已经关了，光看 store 会漏——照章办事才知道这一发不能碰画布 */
  const modalKeyRef = useRef(false);
  /** 已经为第几次“装载工程”摆好过电路了 */
  const fittedFor = useRef(-1);
  /** 「带回画面」的滚动：raf 挂着说明还在滚，timer 是窗口看不见（动画帧不走）时的看门狗 */
  const scrollRef = useRef<{ raf: number; timer: number }>({ raf: 0, timer: 0 });
  /**
   * 「帮我整理」的滑动过渡：元件从旧位置滑到新位置（300 毫秒左右），导线和引脚跟着走。
   * SVG 的 transform 是属性、CSS 过渡不跟属性变，所以按帧插值：state 里存的是「离新位置还差多少」
   * （随时间衰减到 0），画的时候加在元件坐标上。窗口看不见时 requestAnimationFrame 不走，
   * 有一个 setTimeout 看门狗兜底直接跳到终点，不会把电路停在半路上。
   */
  const [tidyAnim, setTidyAnim] = useState<Record<string, { dx: number; dy: number }> | null>(null);
  const tidyAnimRef = useRef<{ raf: number; timer: number } | null>(null);
  const stopTidyAnim = useCallback(() => {
    if (tidyAnimRef.current) {
      cancelAnimationFrame(tidyAnimRef.current.raf);
      clearTimeout(tidyAnimRef.current.timer);
      tidyAnimRef.current = null;
    }
    setTidyAnim(null);
  }, []);
  const startTidyAnim = useCallback(
    (moved: TidyMoveMap) => {
      if (!moved.size) return;
      stopTidyAnim();
      if (typeof document !== 'undefined' && document.hidden) return; // 窗口看不见就不演了，直接到位
      const base: Record<string, { dx: number; dy: number }> = {};
      const cur = appStore.get().project.circuit;
      for (const [id, old] of moved) {
        const now = cur.parts.find((p) => p.id === id);
        if (now && (now.x !== old.x || now.y !== old.y)) base[id] = { dx: old.x - now.x, dy: old.y - now.y };
      }
      if (!Object.keys(base).length) return;
      const t0 = performance.now();
      const DURATION = 320;
      const step = (): void => {
        const live = tidyAnimRef.current;
        if (!live) return;
        const t = Math.min(1, (performance.now() - t0) / DURATION);
        const eased = 1 - Math.pow(1 - t, 3); // 先快后慢，挪到位的时候轻轻停下
        const k = 1 - eased;
        const frame: Record<string, { dx: number; dy: number }> = {};
        for (const [id, d] of Object.entries(base)) frame[id] = { dx: d.dx * k, dy: d.dy * k };
        setTidyAnim(frame);
        if (t >= 1) {
          stopTidyAnim();
          return;
        }
        live.raf = requestAnimationFrame(step);
      };
      tidyAnimRef.current = { raf: requestAnimationFrame(step), timer: window.setTimeout(stopTidyAnim, DURATION + 400) };
    },
    [stopTidyAnim],
  );
  useEffect(() => stopTidyAnim, [stopTidyAnim]); // 画布卸载时把没演完的过渡收掉
  /** 渲染时元件的实际偏移：「帮我整理」的滑动优先，拖动中的整体偏移其次 */
  const offsetOf = (id: string): { dx: number; dy: number } => {
    const t = tidyAnim ? tidyAnim[id] : undefined;
    if (t) return t;
    return offsets.ids.includes(id) ? offsets : { dx: 0, dy: 0 };
  };

  const nets = useMemo(() => computeNets(doc), [doc]);
  const netPower = useMemo(() => {
    const m = new Map<number, 'vcc' | 'gnd' | null>();
    for (const n of nets.nets) m.set(n.id, n.power);
    return m;
  }, [nets]);
  const pinList = useMemo<PinEntry[]>(() => {
    const out: PinEntry[] = [];
    for (const inst of doc.parts) {
      const def = defOf(inst);
      if (!def) continue;
      // 引脚坐标统一走 pinPositions（考虑翻转），画布 / 走线 / 吸附都从这份表里拿
      for (const p of pinPositions(inst, def)) {
        const ref = { part: inst.id, pin: p.name };
        out.push({ ref, x: p.x, y: p.y, netId: nets.netOf.get(pinKey(ref)) });
      }
    }
    return out;
  }, [doc, nets]);
  const pinLabels = useMemo(() => {
    const m = new Map<string, string>();
    for (const inst of doc.parts) {
      const def = defOf(inst);
      if (!def) continue;
      const lab = partLabel(inst, doc);
      for (const pin of def.pins) m.set(pinKey({ part: inst.id, pin: pin.name }), `${lab} · ${pin.label || pin.name}`);
    }
    return m;
  }, [doc]);

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const g = worldRef.current;
    if (!g) return { x: 0, y: 0 };
    const ctm = g.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);

  /**
   * 运行态的可点区域（按键 / 开关 / 键盘的键）上按住拖过了死区（Q49，见 AreaRect 和 canvas/hitDrag）：转成拖整个元件。
   * 选中规矩和编辑态按在元件身上一样（Shift = 加进 / 去掉，点已选中的保持整组）；拖动的起点是按下时的那个点。
   * 直接当成「已经挪过死区」（started）：死区是可点区域那边判的，到了这儿就是确定要拖。
   * 只用 ref 和 store（依赖只有稳定的 toWorld）：引用每次渲染都不变，PartRuntime 的 memo 才不会被打破。
   */
  const grabFromArea = useCallback(
    (partId: string, press: { x: number; y: number; shift: boolean }) => {
      const cur = appStore.get();
      if (!cur.project.circuit.parts.some((p) => p.id === partId)) return; // 按着按着元件没了（撤销 / 删除）
      const ids = press.shift ? toggleInSelection(cur.selected, partId) : cur.selected.includes(partId) ? cur.selected : [partId];
      select(ids, press.shift ? cur.selectedWire : null);
      if (!ids.length) return; // Shift 把最后一只点掉了：不进拖动（和编辑态一样）
      // 拖起来悬停的高亮和气泡就灭（画布自己的按下处理也这么做；值没变时 React 不会白重渲染）
      setHoverPin(null);
      setHoverWire(null);
      setTipKey(null);
      setWireTipId(null);
      const w = toWorld(press.x, press.y);
      dragRef.current = { kind: 'move', ids, sx: w.x, sy: w.y, dx: 0, dy: 0, cx: press.x, cy: press.y, started: true };
    },
    [toWorld],
  );

  const nearestPin = useCallback(
    (wx: number, wy: number, maxDist: number) => {
      let best: PinEntry | null = null;
      let bd = maxDist;
      for (const p of pinList) {
        const d = Math.hypot(p.x - wx, p.y - wy);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      return best;
    },
    [pinList],
  );

  /** 拐点编辑预览：状态和 ref 一起改（松手落盘时用 ref 拿最新值，不赌渲染时机） */
  const setPreview = useCallback((p: { id: string; via: Array<[number, number]> } | null) => {
    viaPreviewRef.current = p;
    setViaPreview(p);
  }, []);

  /** 拖完 / 删完拐点收尾：tidy = 把折线整理回横平竖直（去掉重复点、斜段补直角拐点）；空了就回到自动走线 */
  const finishViaEdit = useCallback(
    (wireId: string, via: Array<[number, number]> | null | undefined, tidy: boolean) => {
      setPreview(null);
      const wire = appStore.get().project.circuit.wires.find((q) => q.id === wireId);
      if (!wire) return;
      const a = pinList.find((p) => pinKey(p.ref) === pinKey(wire.a));
      const b = pinList.find((p) => pinKey(p.ref) === pinKey(wire.b));
      if (!a || !b) return;
      let pts = via ? [...via] : [];
      if (tidy) pts = orthogonalizeVia(pts, a, b);
      if (!pts.length) {
        setWireVia(wireId, null);
        return;
      }
      // 拖完又回到原地：整理完的拐点和自动走线算出来的一模一样、这根线本来也没拐点——不算改动，
      // 别把自动线白白转成手动（学生只是点着晃了一下）
      const manual = wire.via && wire.via.length;
      if (!manual) {
        const autoMids = materializeVia(wireRoute({ id: wire.id }, a, b));
        const same = autoMids.length === pts.length && autoMids.every(([x, y], i) => x === pts[i][0] && y === pts[i][1]);
        if (same) return;
      }
      setWireVia(wireId, pts);
    },
    [pinList, setPreview],
  );

  /** 边缘自动平移的动画帧（Q15）：拖着东西贴到画布边缘 / 拖出画布时，画面朝那边匀速走——
   *  鼠标停下来也继续走（这个循环自己转），松手或离开边缘就停。每一帧都拿最后一次鼠标位置
   *  按挪完的视图重算世界坐标，把拖动逻辑重跑一遍——画面走了，被拖的东西跟着鼠标底下走，不会「画面走了、元件没走」。
   *  三个函数都是普通函数（每渲染重建一个，跑着的循环握着旧的那个也没关系：里面全是 ref，永远读得到最新的）。 */
  const edgePanTick = (): void => {
    const ep = edgePanRef.current;
    ep.raf = 0;
    const d = dragRef.current;
    const p = lastPointerRef.current;
    const el = svgRef.current;
    if (!d || !p || !el || !panDragKind(d)) return;
    const r = el.getBoundingClientRect();
    const v = edgePanVelocity(p.x, p.y, r, EDGE_PAN_PX, EDGE_PAN_SPEED);
    if (!v.vx && !v.vy) return;
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0.001, (now - ep.last) / 1000));
    ep.last = now;
    const cur = viewRef.current;
    const nv = { scale: cur.scale, x: cur.x + v.vx * dt, y: cur.y + v.vy * dt };
    viewRef.current = nv; // 循环自己记最新视图：不等 React 渲染，下一帧接着这一帧算
    setView(nv);
    ep.raf = requestAnimationFrame(edgePanTick); // 先挂下一帧再重跑拖动逻辑：拖动逻辑里也会想开循环，看见 raf 挂着就不重复开
    const w = viewWorldAt(nv, p.x - r.left, p.y - r.top);
    moveLogicRef.current({ x: p.x, y: p.y, alt: p.alt, wx: w.x, wy: w.y });
  };
  const startEdgePan = (): void => {
    if (edgePanRef.current.raf) return;
    edgePanRef.current.last = performance.now();
    edgePanRef.current.raf = requestAnimationFrame(edgePanTick);
  };
  const stopEdgePan = (): void => {
    if (edgePanRef.current.raf) {
      cancelAnimationFrame(edgePanRef.current.raf);
      edgePanRef.current.raf = 0;
    }
  };

  const fit = useCallback((post?: ExampleZoomPost) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const inst of doc.parts) {
      const def = defOf(inst);
      if (!def) continue;
      const ps = partSize(inst, def);
      minX = Math.min(minX, inst.x);
      minY = Math.min(minY, inst.y - 20);
      maxX = Math.max(maxX, inst.x + ps.w);
      maxY = Math.max(maxY, inst.y + ps.h);
    }
    // 注记卡片也算进「要看得见的范围」：例程写在电路旁边的提醒文字要一起看得见（Q15）
    for (const n of doc.notes ?? []) {
      const b = noteBox(n);
      minX = Math.min(minX, b.minX);
      minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX);
      maxY = Math.max(maxY, b.maxY);
    }
    const el = svgRef.current;
    if (!el || !Number.isFinite(minX)) {
      setView({ x: 60, y: 40, scale: 1 });
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 50;
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min((r.width - pad * 2) / (maxX - minX), (r.height - pad * 2) / (maxY - minY)), 1.5));
    // Q46：有单片机就把单片机中心当聚焦点，没有用电路包围盒中心（readable 档摆到画布中间用）
    const mcu = doc.parts.find((p) => p.type === 'stc89c52rc');
    const mdef = mcu ? defOf(mcu) : null;
    const msize = mdef && mcu ? partSize(mcu, mdef) : null;
    const focus = msize && mcu ? { x: mcu.x + msize.w / 2, y: mcu.y + msize.h / 2 } : null;
    const fitView = { scale, x: (r.width - (maxX - minX) * scale) / 2 - minX * scale, y: (r.height - (maxY - minY) * scale) / 2 - minY * scale };
    setView(post ? post(scale, r.width, r.height, focus?.x ?? (minX + maxX) / 2, focus?.y ?? (minY + maxY) / 2) ?? fitView : fitView);
  }, [doc]);

  /** 缩放到选中的东西（Q15，Shift+F）：选中的元件（和选中的那根线）正好框进画面、摆在中间；没选中就照旧适应整图 */
  const zoomToSelection = useCallback(() => {
    const s = appStore.get();
    const ids = new Set(s.selected);
    const wire = s.selectedWire ? s.project.circuit.wires.find((w) => w.id === s.selectedWire) : null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const inst of s.project.circuit.parts) {
      if (!ids.has(inst.id)) continue;
      const def = defOf(inst);
      if (!def) continue;
      const ps = partSize(inst, def);
      minX = Math.min(minX, inst.x);
      minY = Math.min(minY, inst.y - 20); // 编号字在元件上方，留出它的位置（和适应整图同一算法）
      maxX = Math.max(maxX, inst.x + ps.w);
      maxY = Math.max(maxY, inst.y + ps.h);
    }
    if (wire) {
      for (const q of [wire.a, wire.b]) {
        const p = pinList.find((x) => pinKey(x.ref) === pinKey(q));
        if (p) {
          minX = Math.min(minX, p.x);
          minY = Math.min(minY, p.y);
          maxX = Math.max(maxX, p.x);
          maxY = Math.max(maxY, p.y);
        }
      }
      for (const [x, y] of wire.via ?? []) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    const el = svgRef.current;
    if (!el || !Number.isFinite(minX)) {
      fit(); // 没选中：照旧适应整图
      return;
    }
    const r = el.getBoundingClientRect();
    setView(fitViewTo({ minX, minY, maxX, maxY }, r.width, r.height, { pad: 50, minScale: MIN_SCALE, maxScale: MAX_SCALE }));
  }, [pinList, fit]);

  /** 缩放到指定倍数，以画布中心为锚（工具条按钮用；滚轮缩放另以鼠标为锚） */
  const zoomTo = useCallback((next: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    const mx = r ? r.width / 2 : 0;
    const my = r ? r.height / 2 : 0;
    setView((v) => {
      const scale = clampScale(next);
      const wx = (mx - v.x) / v.scale;
      const wy = (my - v.y) / v.scale;
      return { scale, x: mx - wx * scale, y: my - wy * scale };
    });
  }, []);

  // ── 带回画面（12-19 作者定的，算法在 canvas/reveal.ts）──
  // 撤销 / 重做把元件换回原来的位置、拖着元件拖出画布松手：那个位置在屏幕外的话，画面自己滚过去让它出现。
  // 以前元件是回来了，但眼前什么都没有，学生以为没撤销成。整个在画面里的不动。
  const stopScroll = (): void => {
    const sp = scrollRef.current;
    if (sp.raf) cancelAnimationFrame(sp.raf);
    if (sp.timer) clearTimeout(sp.timer);
    sp.raf = 0;
    sp.timer = 0;
  };
  /** 把视图滚到 target（REVEAL_MS 毫秒，先快后慢）；已经在那儿就不动。一按鼠标、一滚轮就停（人要自己操作时别跟他抢） */
  const scrollTo = (target: View): void => {
    stopScroll();
    const from = viewRef.current;
    if (Math.abs(target.x - from.x) < 0.5 && Math.abs(target.y - from.y) < 0.5 && Math.abs(target.scale - from.scale) < 1e-4) return;
    const sp = scrollRef.current;
    const finish = (): void => {
      stopScroll();
      viewRef.current = target;
      setView(target);
    };
    // 窗口看不见时动画帧不走：到点直接落到终点，不让画面停在半路
    sp.timer = window.setTimeout(finish, REVEAL_MS + 300);
    const t0 = performance.now();
    const tick = (): void => {
      sp.raf = 0;
      const t = Math.min(1, (performance.now() - t0) / REVEAL_MS);
      const k = 1 - (1 - t) ** 3;
      const v: View = { x: from.x + (target.x - from.x) * k, y: from.y + (target.y - from.y) * k, scale: from.scale + (target.scale - from.scale) * k };
      viewRef.current = v; // 和边缘自动平移一样：循环自己记最新视图
      setView(v);
      if (t < 1) sp.raf = requestAnimationFrame(tick);
      else stopScroll();
    };
    sp.raf = requestAnimationFrame(tick);
  };
  /** 这些元件、导线在世界坐标里占的那一块（元件上方 20 给编号字留位，和适应整图同一个算法）；一样都没有返回 null */
  const boxOf = (ids: string[], wireIds: string[]): WorldBox | null => {
    const circuit = appStore.get().project.circuit;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const take = (x0: number, y0: number, x1: number, y1: number): void => {
      minX = Math.min(minX, x0);
      minY = Math.min(minY, y0);
      maxX = Math.max(maxX, x1);
      maxY = Math.max(maxY, y1);
    };
    const idSet = new Set(ids);
    for (const inst of circuit.parts) {
      if (!idSet.has(inst.id)) continue;
      const def = defOf(inst);
      if (!def) continue;
      const ps = partSize(inst, def);
      take(inst.x, inst.y - 20, inst.x + ps.w, inst.y + ps.h);
    }
    const wireSet = new Set(wireIds);
    for (const w of circuit.wires) {
      if (!wireSet.has(w.id)) continue;
      for (const q of [w.a, w.b]) {
        const p = pinList.find((x) => pinKey(x.ref) === pinKey(q));
        if (p) take(p.x, p.y, p.x, p.y);
      }
      for (const [x, y] of w.via ?? []) take(x, y, x, y);
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  };
  /** 把这一块带回画面。minShown = 看得见几成才算数：撤销 / 重做换回来的要整个看得见（1，边上留 4 像素）；
   *  拖出去松手的元件看得见一半以上就不动（12-19 整套冒烟：单片机拖到紧贴画布边松手、露在外面的不到一半，
   *  第一版这也滚，一松手画面就滑走，太爱动）。看不见的就滚过去，落到离画面边缘 REVEAL_PAD 的地方 */
  const revealIds = (ids: string[], wireIds: string[], minShown = 1): void => {
    const el = svgRef.current;
    const box = boxOf(ids, wireIds);
    if (!el || !box) return;
    const r = el.getBoundingClientRect();
    const cur = viewRef.current;
    if (boxShown(cur, box, r.width, r.height, minShown >= 1 ? 4 : 0) >= minShown - 1e-9) return;
    scrollTo(revealBox(cur, box, r.width, r.height, { pad: REVEAL_PAD, minScale: MIN_SCALE }));
  };
  // 撤销 / 重做以后（actions.ts 发来的请求）看一眼。只认挂上来以后发来的请求：挂上来那一刻的编号记下，
  // 编号没变就不做（比如离开工作台再回来时留下的旧请求，不然会和「装载工程摆到中间」抢画面）
  const revealRef = useRef(revealIds);
  revealRef.current = revealIds;
  const revealSeen = useRef(revealN);
  useEffect(() => {
    if (revealN === revealSeen.current) return;
    revealSeen.current = revealN;
    const req = appStore.get().reveal;
    if (req) revealRef.current(req.ids, req.wireIds);
  }, [revealN]);

  // 装载一份工程 / 例程时自动把电路摆到中间。只认“装载”这件事（projectLoads 变了），
  // 平时加元件、连线、挪动虽然也会换一份电路数据，但不该动缩放——否则学生刚用滚轮放大，一挪元件就被弹回去。
  const partCount = doc.parts.length;
  useEffect(() => {
    if (projectLoads === fittedFor.current) return undefined;
    fittedFor.current = projectLoads;
    if (!partCount) return undefined;
    const t = setTimeout(() => fit(exampleZoomPost((text) => notify('info', text)) ?? undefined), 60);
    return () => clearTimeout(t);
  }, [projectLoads, partCount, fit]);

  // 滚轮 = 缩放，指针指着哪里就往哪里放大（像桌面软件一样，不用按 Ctrl）。
  // 触摸板捏合发来的也是带 Ctrl 的滚轮事件，照样缩放。Shift + 滚轮 = 左右平移；
  // 平移画面用“按住右键拖动”或“空格 + 拖动”，放大缩小还可以用中键（见下面的指针处理）。
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      stopScroll(); // 自己滚画面：「带回画面」的滚动停下，听滚轮的
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      // 有的鼠标一次滚“一行”而不是若干像素，按 16 像素一行换算
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.shiftKey) {
        // Chromium 里 Shift + 滚轮仍然只报 deltaY（没有 deltaX），所以横向距离取两者里不为 0 的那个
        const dx = e.deltaX * unit || e.deltaY * unit;
        setView((v) => ({ ...v, x: v.x - dx }));
        return;
      }
      if (e.deltaX !== 0) {
        // 带横向分量的滚动是触摸板的双指滑动（鼠标滚轮没有横向分量）：当平移处理，不然两指斜着滑一下画面就乱缩放
        setView((v) => ({ ...v, x: v.x - e.deltaX * unit, y: v.y - e.deltaY * unit }));
        return;
      }
      // 普通鼠标一格滚轮约 100，对应放大 / 缩小约 17%；能细滚的滚轮一次只滚几个像素，按比例累加。
      // 一次事件最多按 150 算，免得拨得快时一下子跳太多
      const dy = Math.max(-150, Math.min(150, e.deltaY * unit));
      setView((v) => zoomAt(v, mx, my, clampScale(v.scale * Math.exp(-dy * 0.0016))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 右键菜单开着时，点菜单外面就关掉（capture 先于菜单自己的 onClick，所以要放行菜单内部的按下）
  useEffect(() => {
    if (!menu) return undefined;
    const close = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.('.canvas-menu')) return;
      setMenu(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [menu]);

  useEffect(() => {
    const isTyping = (t: EventTarget | null): boolean => {
      const el = t as HTMLElement | null;
      return !!(el && (el.closest?.('.monaco-editor') || el.closest?.('input, textarea, select, [contenteditable="true"]')));
    };
    // 有模态浮层开着（确认框、打开 / 保存实验、帮助中心、首页的浮窗面板）时，画布的键一概不响应，
    // Esc 也不抢——让浮层自己关自己（Q15/Q16 实测：以前弹窗背后按 Delete 会把选中的元件删掉，
    // 按 Esc 还顺手清了画布的选中）。确认框走 store（和 App.tsx 的闸同款），其余浮层认 DOM 上的 aria-modal / 浮层类。
    // 全屏看风景的覆盖层和画布边的小芯片面板也当弹窗：它们开着时画布不许吃键盘（12-18 实测：风景盖着按 Delete 把背后的电路删光了）
    // 顶栏齿轮的设置弹层同理（12-19 R3 复核实测：它开着时按 Delete，背后选中的元件照样被删）
    const modalOpen = (): boolean => !!appStore.get().confirm || !!document.querySelector('[aria-modal="true"], .pj-overlay, .help-overlay, .scenery-overlay, .fun-chip-panel, .popover.settings-pop');
    // 确认框自己的 Esc 处理挂在 window 的捕获阶段，比画布的冒泡处理先跑：它一跑弹窗就关了，
    // 等事件冒泡到 onKey 再看 store 已经「没弹窗」——所以这一发按键落下时有没有模态，
    // 要在捕获阶段先盖个章（modalKeyRef，见组件体里的声明），冒泡时照章办事，不重算。
    const stampModal = (e: KeyboardEvent) => {
      modalKeyRef.current = isTyping(e.target) ? false : modalOpen();
    };
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (modalKeyRef.current || modalOpen()) return;
      if (e.key === ' ') {
        // 焦点在某个按钮 / 输入框上时空格归它们，下面两样都不做
        const ae = document.activeElement;
        const free = !ae || ae === document.body || (ae instanceof Element && ae.closest?.('.canvas-wrap') && !ae.closest?.('.canvas-tools, .canvas-menu'));
        if (!free) return;
        // 选中了元件：空格 = 逆时针转 90°（Shift+空格 顺时针）——和立创EDA / Altium 一个习惯（作者 2026-12-17 定）。
        // 拖元件的途中也照转（作者 2026-12-18：「应该在我移动元件时就能翻转，而不是选中才能翻转」）：
        // 旋转是绕元件中心做的（rotateInst 挪原点让中心不动），拖动的偏移照旧叠在上面，不会跳位。
        // 拉线、框选、拖拐点的途中不转（那几种拖的是线和框，不是元件）
        const ids = appStore.get().selected;
        if (ids.length) {
          e.preventDefault();
          const dragging = dragRef.current;
          const moving = dragging?.kind === 'move' ? dragging : null;
          if (!e.repeat && (!dragging || moving)) rotateParts(moving ? moving.ids : ids, e.shiftKey ? 1 : -1);
          return;
        }
        // 没选中元件：空格按住 = 准备平移（平移也能按住右键 / 中键拖）
        if (e.repeat) return;
        e.preventDefault();
        spaceRef.current = true;
        setSpacePan(true);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (dragRef.current) return;
        e.preventDefault();
        deleteSelection();
      } else if (e.key === 'Escape') {
        // 拖到一半的线：Esc 只取消这根线，别把已经选中的元件也清掉（学生想接着删它们）
        if (draft) {
          setDraft(null);
          dragRef.current = null;
          return;
        }
        // 拖动 / 拐点编辑 / 框选 / 菜单 / 选择，全都退回干净状态（拖了一半的拐点：扔掉预览就回到没拖的样子）
        dragRef.current = null;
        setPanning(false); // 右键平移要是被 Esc 打断，grabbing 光标也得还回来（Q41）
        setPreview(null);
        setOffsets({ dx: 0, dy: 0, ids: [] });
        setMarquee(null);
        setMenu(null);
        setDraft(null);
        select([], null);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'a' || e.key === 'A')) {
        // Ctrl+A 全选元件（Q15）：电路图有键盘焦点、或鼠标正停在画布上时才归画布管——
        // 焦点在代码编辑器 / 输入框里时上面 isTyping 已经让路，绝不误触（作者 12-17：「不要搞任何快捷键误触」）。
        // 接线点不算（它跟着连线走，删连线时自动清理）；preventDefault 也拦掉了浏览器把整页文字选蓝的默认动作
        if (dragRef.current) return;
        if (!pointerInRef.current && document.activeElement !== svgRef.current) {
          // 没碰过画布（鼠标不在画布上、键盘焦点也不在）：这一下不归画布管、也不选元件，
          // 但要拦掉浏览器默认的整页全选——不然整个页面被选中变蓝（2026-12-19 Q49 E，作者报的）。
          // 焦点在代码编辑器 / 输入框里时上面 isTyping 已经 return，不受这里影响
          e.preventDefault();
          return;
        }
        e.preventDefault();
        select(allPartIds(appStore.get().project.circuit), null);
      } else if (e.key === 'f' || e.key === 'F') {
        // F = 适应整图；Shift+F = 把选中的正好框进画面（没选中时一样退回适应整图）
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          if (e.shiftKey) zoomToSelection();
          else fit();
        }
      } else if (e.key.startsWith('Arrow')) {
        const ids = appStore.get().selected;
        if (!ids.length || dragRef.current) return;
        e.preventDefault();
        const stepPx = e.shiftKey ? 10 : 2; // 一次挪一格（吸附格 GRID=2 的倍数，和拖动摆放的对得齐）；Shift 一次 5 格
        const dx = e.key === 'ArrowLeft' ? -stepPx : e.key === 'ArrowRight' ? stepPx : 0;
        const dy = e.key === 'ArrowUp' ? -stepPx : e.key === 'ArrowDown' ? stepPx : 0;
        // 按住不放的连发（系统会一个劲儿地发 repeat）算一步撤销：头一下记下改之前的那一份，后面的并进这一步
        //（以前按住方向键 1 秒 ≈ 30 步，撤销要按 30 下才退得回去；松开再按是新的一步。中间做过别的操作也不会并错，见 mergeCircuitHistory）
        const burst = nudgeRef.current;
        if (burst.base && e.repeat) {
          moveParts(ids, dx, dy);
          mergeCircuitHistory(burst.base);
        } else {
          nudgeRef.current = { base: appStore.get().project.circuit };
          moveParts(ids, dx, dy);
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'x' || e.key === 'X')) {
        // X = 左右翻转选中的元件（Y = 上下翻转）；没选中元件时不拦，留着给别处用。
        // 拖元件的途中也可以翻（翻转不改变占位框，拖动不会跳）；拉线 / 框选 / 拖拐点的途中不翻
        if (appStore.get().selected.length && (!dragRef.current || dragRef.current.kind === 'move')) {
          e.preventDefault();
          flipParts(appStore.get().selected, 'h');
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'y' || e.key === 'Y')) {
        if (appStore.get().selected.length && (!dragRef.current || dragRef.current.kind === 'move')) {
          e.preventDefault();
          flipParts(appStore.get().selected, 'v');
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (modalKeyRef.current || modalOpen()) return; // 弹窗开着（这一串按键期间）：松键也不碰画布的状态（和 onKey 同一道闸）
      if (e.key === ' ') {
        spaceRef.current = false;
        setSpacePan(false);
      } else if (e.key.startsWith('Arrow')) {
        nudgeRef.current.base = null; // 松开方向键：这一串连发到此为止，下次按是新的一步
      }
    };
    const onBlur = () => {
      spaceRef.current = false;
      setSpacePan(false);
    };
    window.addEventListener('keydown', stampModal, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', stampModal, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [fit, draft, zoomToSelection]);

  const describeNet = useCallback(
    (key: string): string => {
      const id = nets.netOf.get(key);
      const net = nets.nets.find((n) => n.id === id);
      if (!net) return '';
      const names = net.pins.map((r) => pinLabels.get(pinKey(r)) ?? r.pin);
      const pw = net.power === 'vcc' ? 'VCC' : net.power === 'gnd' ? 'GND' : null;
      return [pw, ...names].filter(Boolean).join('  ·  ');
    },
    [nets, pinLabels],
  );

  const tipInfo = useMemo<PinTipInfo | null>(() => {
    if (!tipKey) return null;
    const p = pinList.find((q) => pinKey(q.ref) === tipKey);
    if (!p) return null;
    const inst = doc.parts.find((q) => q.id === p.ref.part);
    const def = inst ? defOf(inst) : undefined;
    const pinDef = def?.pins.find((q) => q.name === p.ref.pin);
    return {
      label: pinLabels.get(tipKey) ?? `${p.ref.part}:${p.ref.pin}`,
      desc: pinDef?.description ?? '',
      net: describeNet(tipKey),
      partId: p.ref.part,
      pinName: p.ref.pin,
    };
  }, [tipKey, pinList, pinLabels, doc, describeNet]);

  /** 空格按住时，按在元件 / 引脚上也只平移，所以要在捕获阶段拦下来 */
  const onPointerDownCapture = (e: RPointerEvent<SVGSVGElement>) => {
    stopScroll(); // 一按鼠标：「带回画面」的滚动停下，听他的
    if (!spaceRef.current || e.button !== 0) return;
    e.stopPropagation();
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (hoverPin) setHoverPin(null); // 拖起来悬停的高亮就灭（拖动中不触发，Q15）
    if (hoverWire) setHoverWire(null);
    dragRef.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    if (spaceRef.current) return; // 已在捕获阶段当平移处理
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (wireTipId) setWireTipId(null); // 按下就收起悬停气泡（拖动 / 菜单里不需要它）
    if (hoverPin) setHoverPin(null); // 悬停的网络高亮也一并收掉：拖动中不亮着上一眼的网络（Q15）
    if (hoverWire) setHoverWire(null);
    if (dragRef.current) return; // 左键正拖着元件 / 拉着线 / 框选时按了右键或中键：不打断它（打断会让元件的残影留在半空）
    if (e.button === 2) {
      // 按住右键拖动 = 平移画面（和 Proteus 这类软件一样）；原地点一下右键仍然出菜单，见 onContextMenu / onPointerMove
      const v = viewRef.current;
      dragRef.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: v.x, vy: v.y, button: 2 };
      setPanning(true); // 光标变 grabbing（Q41）
      return;
    }
    if (e.button === 1) {
      // 中键 = 放大缩小：记下按住时的倍数和指的位置，拖动 / 松手时按它算（见 onPointerMove / onPointerUp）
      const r = e.currentTarget.getBoundingClientRect();
      dragRef.current = { kind: 'zoom', sx: e.clientX, sy: e.clientY, start: viewRef.current.scale, ax: e.clientX - r.left, ay: e.clientY - r.top };
      return;
    }
    const target = (e.target as Element).closest('[data-kind]') as Element | null;
    const kind = target?.getAttribute('data-kind');
    const w = toWorld(e.clientX, e.clientY);
    if (kind === 'via-handle') {
      // 拖拐点手柄：自动线的中间点先物化成拐点（这一下就转成手动走线），拖动中只改预览，松手落盘
      if (draft) return;
      const wireId = target!.getAttribute('data-wire')!;
      const vi = Number(target!.getAttribute('data-via'));
      const wire = doc.wires.find((q) => q.id === wireId);
      const g = wireGeom.find((q) => q.w.id === wireId && q.pts.length);
      if (!wire || !g) return;
      const base = wire.via && wire.via.length ? wire.via.map(([x, y]) => [x, y] as [number, number]) : materializeVia(g.pts);
      if (!(vi >= 0 && vi < base.length)) return;
      select([], wireId);
      dragRef.current = { kind: 'viadrag', wireId, viaIndex: vi, base };
      return;
    }
    if (kind === 'wire') {
      const wireId = target!.getAttribute('data-wire')!;
      if (draft) {
        // 点-点模式下点到导线上 = 接到这根线（拆线接入，WI2「可以直接连到导线上」）；
        // 接不成（离两头太近之类）说一声再当取消——2026-12-18 Q41：以前静默失败，学生不知道为什么没连上。
        // 点在起点引脚自带的线上不算（Q49 B）：那是起线时自己脚下的线，不是要接的——不吭声，点-点模式照旧
        const hit = wireAt(wireHits, w.x, w.y, WIRE_SNAP_PX / view.scale);
        const atFrom = !!hit && hitAtFromPin(hit, draft.from);
        const joined = !!hit && !atFrom && wireToWire(draft.from, hit);
        if (hit && !joined && !atFrom) notify('warn', '这一下没连上。落点离线两头太近，往线中间拖一点再松手。');
        if (!atFrom) setDraft(null);
        return;
      }
      if (e.shiftKey) {
        // Shift+点导线 = 这根线加进 / 移出选择（Q15）：选中的元件保持不动。画布一次只认一根选中的线，
        // 「加进」= 让这根线成为选中线（原来选中的那根让位）；已选着这根 = 移出
        const cur = appStore.get();
        select(cur.selected, cur.selectedWire === wireId ? null : wireId);
        return;
      }
      select([], wireId);
      // 按在“两头都不碰引脚”的中间段上：挪过 4px 就整段平移；原地松手只是选中
      const wire = doc.wires.find((q) => q.id === wireId);
      const g = wireGeom.find((q) => q.w.id === wireId && q.pts.length);
      const seg = g ? nearestSegment(g.pts, w.x, w.y) : null;
      if (wire && g && seg && seg.dist <= 12 / view.scale && segmentShiftable(g.pts, seg.index)) {
        const p1 = g.pts[seg.index];
        const p2 = g.pts[seg.index + 1];
        const horiz = Math.abs(p1[1] - p2[1]) < 0.5;
        dragRef.current = { kind: 'segshift', wireId, segIndex: seg.index, horiz, segCoord: horiz ? p1[1] : p1[0], basePts: g.pts.map(([x, y]) => [x, y] as [number, number]), started: false, sx: e.clientX, sy: e.clientY };
      }
      return;
    }
    // 按在了引脚的可按圈里，但同时也按在某个元件身上、离那只引脚的真身又有几像素远：算抓那个元件（见 PIN_DIRECT_PX）。
    // 正拖着线头的时候不算（那时点哪儿都是接线）
    const grabId =
      kind === 'pin' && !draft
        ? partBodyAt(doc, w.x, w.y, nearestPin(w.x, w.y, Math.max(6, PIN_HIT_PX / view.scale)), view.scale)
        : null;
    // 接线点的隐藏可按圈（看着是空白的地方）：圈里离它的真身超过 PIN_DIRECT_PX 屏幕像素＝当空白，
    // 起的是框选 / 清选择，不是拉线（2026-12-19 Q49 C）。真点在接线点上（≤5px）照样拉线；
    // 正拖着线头时不判（那时点哪儿都是接线，圈里松手也要能接到接线点上）
    let pinAsBlank = false;
    if (kind === 'pin' && !draft && !grabId) {
      const near0 = nearestPin(w.x, w.y, Math.max(6, PIN_HIT_PX / view.scale));
      const ref0: PinRef = near0 ? near0.ref : { part: target!.getAttribute('data-part')!, pin: target!.getAttribute('data-pin')! };
      const jinst = doc.parts.find((q) => q.id === ref0.part);
      const jdef = jinst ? defOf(jinst) : undefined;
      if (jinst && jdef && jinst.type === JUNCTION_TYPE) {
        const jp = pinPositions(jinst, jdef).find((p) => p.name === ref0.pin);
        pinAsBlank = !jp || Math.hypot((w.x - jp.x) * view.scale, (w.y - jp.y) * view.scale) > PIN_DIRECT_PX;
      }
    }
    if (kind === 'pin' && !grabId && !pinAsBlank) {
      // 可按圈屏幕恒定后低倍率下圈会互相重叠：取圈里最近的那只引脚（WI2），别信 DOM 上最上面那只
      const near = nearestPin(w.x, w.y, Math.max(6, PIN_HIT_PX / view.scale));
      const ref: PinRef = near ? near.ref : { part: target!.getAttribute('data-part')!, pin: target!.getAttribute('data-pin')! };
      if (draft) {
        addWire(draft.from, ref, draftIdRef.current);
        setDraft(null);
      } else {
        // 预览和正式线用同一个 id：自动走线的错位量按 id 算，松手后形状和预览一模一样
        draftIdRef.current = newId('w');
        setDraft({ from: ref, to: { x: w.x, y: w.y }, snap: null, wire: null });
      }
      dragRef.current = { kind: 'wire', sx: e.clientX, sy: e.clientY };
      return;
    }
    if (kind === 'body' || grabId) {
      const partId = grabId ?? target!.getAttribute('data-part')!;
      const cur = appStore.get();
      // Shift+点 = 加进 / 去掉（toggle，Q15）：已经选着的那根线保持不动；
      // 不带 Shift：点已选中的保持整组（好整组拖）、点没选中的换成只选它，选中的线照旧让位
      const ids = e.shiftKey ? toggleInSelection(cur.selected, partId) : cur.selected.includes(partId) ? cur.selected : [partId];
      select(ids, e.shiftKey ? cur.selectedWire : null);
      if (!ids.length) return; // Shift 把最后一只点掉了：不进拖动
      dragRef.current = { kind: 'move', ids, sx: w.x, sy: w.y, dx: 0, dy: 0, cx: e.clientX, cy: e.clientY, started: false };
      return;
    }
    // 空白处：正拖着线就取消；拖动 = 框选，只点一下 = 清除选择。
    // Shift = 在原选择上追加（框住的并进去）；Alt = 从选择里去掉（Q41：框住的从原选择里减掉）。
    // 两个都不按 = 换成只选框住的。Alt 只在鼠标按在画布上时生效（框选本来就是从画布空白处起手的）。
    if (draft) {
      setDraft(null);
      return;
    }
    const curSel = appStore.get().selected;
    const mode: 'add' | 'remove' | 'set' = e.altKey ? 'remove' : e.shiftKey ? 'add' : 'set';
    const base = mode === 'set' ? [] : curSel;
    if (mode === 'set') select([], null);
    dragRef.current = { kind: 'marquee', sx: e.clientX, sy: e.clientY, wx: w.x, wy: w.y, base, moved: false, mode };
  };

  /** 线头挪到 (wx, wy)（拖动中和点-点模式共用，WI2）：先吸引脚（取最近），吸不到再吸导线的线身 */
  const draftMoveTo = (wx: number, wy: number) => {
    if (!draft) return;
    const near = nearestPin(wx, wy, PIN_SNAP_PX / view.scale);
    const different = near && !(near.ref.part === draft.from.part && near.ref.pin === draft.from.pin) ? near : null;
    const hit = different ? null : wireAt(wireHits, wx, wy, WIRE_SNAP_PX / view.scale);
    const next: Draft = different
      ? { ...draft, to: { x: different.x, y: different.y }, snap: different.ref, wire: null }
      : hit
        ? { ...draft, to: { x: hit.x, y: hit.y }, snap: null, wire: { id: hit.id, x: hit.x, y: hit.y } }
        : { ...draft, to: { x: wx, y: wy }, snap: null, wire: null };
    // 鼠标停在原地 / 在同一个吸点里打转时别折腾 React（状态一样就不重渲染）
    const kOf = (r: PinRef | null): string => (r ? `${r.part}:${r.pin}` : '');
    if (next.to.x === draft.to.x && next.to.y === draft.to.y && kOf(next.snap) === kOf(draft.snap) && (next.wire?.id ?? '') === (draft.wire?.id ?? '')) return;
    setDraft(next);
  };

  /**
   * 线头落在一根已有导线上：交给外面拆线接入（actions.connectToWire：拆线 + 接线点 + 接线一步做完）。
   * 新线的拐点就用预览线的形状——拖的时候线长什么样，松手就是什么样，不跳
   * （正式走线会把拆出来的两半登记成车道、堵住终点，不写拐点的话会退回 Z 形）。回 true = 接上了
   */
  const wireToWire = (from: PinRef, hit: { id: string; x: number; y: number }): boolean => {
    if (!onWireToWire) return false;
    const g = wireGeom.find((q) => q.w.id === hit.id);
    if (!g || g.pts.length < 2) return false;
    const via = (draftPts ?? []).slice(1, -1).filter(([x, y]) => Math.hypot(x - hit.x, y - hit.y) > 0.25);
    return onWireToWire(from, hit.id, g.pts, hit.x, hit.y, via);
  };
  /** 吸到的这根线是不是就接在起点引脚上（它的一头正好落在起点引脚的位置）：点一下接着线的引脚想起新线
   *  （两步连线的第一步），松手时吸到的是它自带的线——这不是「接线失败」，不吭声、也不许把点-点模式取消
   *  （2026-12-19 Q49 B）。 */
  const hitAtFromPin = (hit: { id: string }, from: PinRef): boolean => {
    const p = pinList.find((q) => pinKey(q.ref) === pinKey(from));
    const pts = wireHits.find((q) => q.id === hit.id)?.pts;
    if (!p || !pts || !pts.length) return false;
    const eps = 0.75; // 世界单位：线头和引脚重合才算「自带的线」；吸到别的线哪怕贴得近也不算
    return Math.hypot(pts[0][0] - p.x, pts[0][1] - p.y) <= eps || Math.hypot(pts[pts.length - 1][0] - p.x, pts[pts.length - 1][1] - p.y) <= eps;
  };

  /**
   * pointermove 的 rAF 泵（WI2，流畅度的主改造）：事件本身只记坐标，真正处理（拖动 / 悬停 /
   * 点-点模式的预览跟手）放到下一帧回调里，一帧最多一次 React 更新——以前 120Hz 鼠标一来一发，
   * 每发都整画布重渲染一遍。
   */
  moveLogicRef.current = (ev) => {
    const d = dragRef.current;
    // wx / wy 有值 = 边缘自动平移那一帧已经把视图算好了（DOM 还没重渲染，SVG 矩阵是旧的），
    // 直接用它带来的世界坐标，别再走 toWorld——不然画面挪了、拖着的元件算出来没挪（Q15）
    const w = ev.wx !== undefined && ev.wy !== undefined ? { x: ev.wx, y: ev.wy } : toWorld(ev.x, ev.y);
    if (!d) {
      // 悬停（rAF 里 e.target 已经不可信）：pointer-events 命中用 elementFromPoint 重算
      const target = (document.elementFromPoint(ev.x, ev.y)?.closest('[data-kind]') as Element | null) ?? null;
      const kind = target?.getAttribute('data-kind');
      if (kind === 'pin') {
        // 可按圈屏幕恒定（低倍率下互相重叠）：取圈里最近的那只引脚，别认 DOM 上最上面那只
        const near = nearestPin(w.x, w.y, Math.max(6, PIN_HIT_PX / view.scale));
        const key = near ? pinKey(near.ref) : `${target!.getAttribute('data-part')}:${target!.getAttribute('data-pin')}`;
        if (key !== hoverPin) setHoverPin(key);
        if (key !== tipKey) {
          tipPosRef.current = { x: ev.x, y: ev.y };
          setTipKey(key);
        } else if (tipElRef.current) {
          // 同一个引脚上挪动：坐标直接改 DOM，不重渲染
          tipElRef.current.style.left = `${ev.x + 14}px`;
          tipElRef.current.style.top = `${ev.y + 14}px`;
        }
        if (hoverWire) setHoverWire(null);
        if (wireTipId) setWireTipId(null);
      } else if (kind === 'wire') {
        const id = target!.getAttribute('data-wire') ?? '';
        if (id !== hoverWire) setHoverWire(id);
        if (hoverPin) setHoverPin(null);
        if (tipKey) setTipKey(null);
        if (id !== wireTipId) {
          wireTipPosRef.current = { x: ev.x, y: ev.y };
          setWireTipId(id);
        } else if (wireTipElRef.current) {
          wireTipElRef.current.style.left = `${ev.x + 14}px`;
          wireTipElRef.current.style.top = `${ev.y + 14}px`;
        }
      } else {
        if (hoverPin) setHoverPin(null);
        if (hoverWire) setHoverWire(null);
        if (tipKey) setTipKey(null);
        if (wireTipId) setWireTipId(null);
      }
      // 点-点模式（draft 挂着、没在拖）：预览线跟着鼠标走，一样能吸引脚 / 吸导线（WI2 补的洞）
      if (draft) draftMoveTo(w.x, w.y);
      return;
    }
    if (d.kind === 'pan') {
      if (d.button === 2 && !d.moved) {
        // 右键：先挪过几像素才算拖动（原地点右键要出菜单）。起点一直是按下时的那个位置——
        // 画面跟着鼠标走，不丢也不多挪（以前过了门槛才把起点挪过来，第一下挪出去的那段就白白丢了）
        if (Math.hypot(ev.x - d.sx, ev.y - d.sy) <= 4) return;
        d.moved = true;
      }
      setView((v) => ({ ...v, x: d.vx + (ev.x - d.sx), y: d.vy + (ev.y - d.sy) }));
    } else if (d.kind === 'zoom') {
      // 中键上下拖：往上拖放大、往下拖缩小，每 200 像素约 2.7 倍；以按下时指的位置为锚
      setView((v) => zoomAt(v, d.ax, d.ay, clampScale(d.start * Math.exp(-(ev.y - d.sy) * 0.005))));
    } else if (d.kind === 'move') {
      // 死区（MOVE_DEAD_PX 像素，和右键平移、拖线段一个门槛）：手抖一两像素不算拖；
      // 原地松手只是点选，不挪、不记撤销（以前 1 像素手抖 = 挪一格 + 一步撤销）
      if (!d.started) {
        if (Math.hypot(ev.x - d.cx, ev.y - d.cy) <= MOVE_DEAD_PX) return;
        d.started = true;
        // 单引脚的元件（电源旗 GND / VCC）：按在身位上不动 = 选中它；按在引脚跟前（≤ PIN_DIRECT_PX
        // 屏幕像素，和「按下去算点引脚」的判据同一个圈）拖过死区 = 从它的引脚拉线；按在旗子身上
        // 离引脚远的地方拖 = 照旧抓着挪（12-18 手感审计定的「按小元件身上离引脚很近也是抓元件」保留
        // ——feel-grab 在旗子身上离引脚 6.5px 的地方按下去要能抓走它）。
        // 改写成拉线的拖动后，松手走的是拉线的收尾，不用另写。
        if (d.ids.length === 1) {
          const inst = doc.parts.find((p) => p.id === d.ids[0]);
          const idef = inst ? defOf(inst) : undefined;
          const pin = inst && idef && idef.pins.length === 1 ? pinPositions(inst, idef)[0] : null;
          const nearPin = !!pin && Math.hypot(d.sx - pin.x, d.sy - pin.y) * view.scale <= PIN_DIRECT_PX;
          if (pin && nearPin) {
            dragRef.current = { kind: 'wire', sx: d.cx, sy: d.cy };
            draftIdRef.current = newId('w');
            setDraft({ from: { part: inst!.id, pin: pin.name }, to: { x: w.x, y: w.y }, snap: null, wire: null });
            return;
          }
        }
      }
      const dx = Math.round((w.x - d.sx) / GRID) * GRID;
      const dy = Math.round((w.y - d.sy) / GRID) * GRID;
      d.dx = dx;
      d.dy = dy;
      setOffsets({ dx, dy, ids: d.ids });
    } else if (d.kind === 'marquee') {
      if (Math.hypot(ev.x - d.sx, ev.y - d.sy) > 4) d.moved = true;
      setMarquee({ x0: d.wx, y0: d.wy, x1: w.x, y1: w.y });
    } else if (d.kind === 'viadrag') {
      // 拐点吸附 10 的网格（按住 Alt 自由）；只改预览，松手才写进工程
      const via = d.base.map(([x, y]) => [x, y] as [number, number]);
      via[d.viaIndex] = [ev.alt ? w.x : snapGrid(w.x), ev.alt ? w.y : snapGrid(w.y)];
      setPreview({ id: d.wireId, via });
    } else if (d.kind === 'segshift') {
      // 按住拖的门槛：先挪过几像素才算拖（原地松手只是点选这根线）
      if (!d.started) {
        if (Math.hypot(ev.x - d.sx, ev.y - d.sy) <= 4) return;
        d.started = true;
      }
      // 横段只上下移、竖段只左右移（整段平移，自动补拐点保持横平竖直）；Alt 自由不吸附
      const raw = d.horiz ? w.y - d.segCoord : w.x - d.segCoord;
      const delta = ev.alt ? raw : snapGrid(raw);
      setPreview({ id: d.wireId, via: shiftViaSegment(d.basePts, d.segIndex, delta) });
    } else if (d.kind === 'wire' && draft) {
      draftMoveTo(w.x, w.y);
    }
    // 这一发处理完还拖着（拖元件 / 拉线 / 框选 / 拖拐点 / 拖线段）：要是鼠标正贴着画布边缘，
    // 让自动平移的循环转起来（Q15）。循环自己会看速度是不是 0，不在边缘就停。
    if (dragRef.current && panDragKind(dragRef.current)) startEdgePan();
  };
  const runPendingMove = (): void => {
    moveRafRef.current = 0;
    const ev = pendingMoveRef.current;
    pendingMoveRef.current = null;
    if (ev) moveLogicRef.current(ev);
  };
  useEffect(
    () => () => {
      // 画布卸载时把挂着的 rAF 收掉（pointermove 泵 + 边缘自动平移循环）
      if (moveRafRef.current) cancelAnimationFrame(moveRafRef.current);
      if (edgePanRef.current.raf) cancelAnimationFrame(edgePanRef.current.raf);
      edgePanRef.current.raf = 0;
      stopScroll();
    },
    [],
  );
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    lastPointerRef.current = { x: e.clientX, y: e.clientY, alt: e.altKey }; // 边缘自动平移的循环靠它（Q15）
    pendingMoveRef.current = { x: e.clientX, y: e.clientY, alt: e.altKey };
    if (!moveRafRef.current) moveRafRef.current = requestAnimationFrame(runPendingMove);
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    stopEdgePan(); // 松手：边缘自动平移停（Q15）
    // 先把挂着没处理的那一发 move 处理掉（rAF 还没来得及跑）：拖元件的最终位移、拐点的最后位置都靠它
    if (moveRafRef.current) {
      cancelAnimationFrame(moveRafRef.current);
      runPendingMove();
    }
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.kind === 'pan') setPanning(false); // 平移结束（哪个键起的都算）：光标还回来（Q41）
    if (d?.kind === 'pan' && d.button === 2) {
      // 记下这次右键有没有真的拖动过：紧接着（或刚刚）来的 contextmenu 据此决定出不出菜单。
      // 带上时间是因为两种事件的先后顺序各浏览器不一样，别让这个记录留到下一次右键
      rightDragRef.current = { moved: d.moved === true, at: performance.now() };
    } else if (d?.kind === 'zoom') {
      // 中键原地按一下（没拖动）= 以按下的位置为锚放大一档；Shift + 中键 = 缩小一档
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) {
        const next = (v: View): View => zoomAt(v, d.ax, d.ay, clampScale(v.scale * (e.shiftKey ? 1 / ZOOM_STEP : ZOOM_STEP)));
        setView(next);
      }
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d) return;
    const w = toWorld(e.clientX, e.clientY);
    if (d.kind === 'move') {
      setOffsets({ dx: 0, dy: 0, ids: [] });
      if (d.dx || d.dy) {
        moveParts(d.ids, d.dx, d.dy);
        // 拖出画布松手的：大半在画面外才滚过去，让他看到它落在了哪（见 canvas/reveal.ts）；看得见一半以上就不动
        revealIds(d.ids, [], 0.5);
      }
    } else if (d.kind === 'marquee') {
      setMarquee(null);
      if (!d.moved) return;
      // 框住的 = 元件外框和选框相交（marqueePick：接线点不算元件，2026-12-18 Q41——以前面板会说「选中了 5 个」其实只有 4 个）；
      // Shift = 追加、Alt = 从选择里去掉、都不按 = 换成只选框住的
      const x0 = Math.min(d.wx, w.x);
      const x1 = Math.max(d.wx, w.x);
      const y0 = Math.min(d.wy, w.y);
      const y1 = Math.max(d.wy, w.y);
      const ids = marqueePick(doc, x0, y0, x1, y1);
      if (d.mode === 'remove') {
        const gone = new Set(ids);
        select(d.base.filter((id) => !gone.has(id)), null);
      } else if (d.mode === 'add') {
        select(d.base.length ? [...new Set([...d.base, ...ids])] : ids, null);
      } else {
        select(ids, null);
      }
    } else if (d.kind === 'wire' && draft) {
      // 松手那一刻用松手的坐标重新判一遍（WI2，不信最后一次 move 存下的吸附结果——手和事件偶尔差着一帧）：
      // 引脚优先（16 屏幕像素、取最近），吸不到引脚但吸到了导线的线身（12 屏幕像素）→ 拆线接入
      const near = nearestPin(w.x, w.y, PIN_SNAP_PX / view.scale);
      const different = near && !(near.ref.part === draft.from.part && near.ref.pin === draft.from.pin) ? near : null;
      if (different) {
        addWire(draft.from, different.ref, draftIdRef.current);
        setDraft(null);
      } else {
        const hit = wireAt(wireHits, w.x, w.y, WIRE_SNAP_PX / view.scale);
        // 起点引脚自带的线（线头正好落在这只引脚上）不算「吸上导线」：点一下接着线的引脚想起一根新线
        //（两步连线的第一步），松手时吸到的是它自己的线——不是接线失败，不吭声，照旧进点-点模式（2026-12-19 Q49 B）
        const atFrom = !!hit && hitAtFromPin(hit, draft.from);
        const joined = !!hit && !atFrom && wireToWire(draft.from, hit);
        // 吸上别的导线但没接成：说一声（2026-12-18 Q41——以前静默，学生不知道为什么没连上），
        // 然后按现在的规矩——挪过 8px 就取消，几乎没动就进点-点模式
        if (joined) setDraft(null);
        else {
          if (hit && !atFrom) notify('warn', '这一下没连上。落点离线两头太近，往线中间拖一点再松手。');
          if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 8) setDraft(null);
        }
      }
    } else if (d.kind === 'viadrag') {
      // 拐点松手才落盘：整理回横平竖直再写进工程
      finishViaEdit(d.wireId, viaPreviewRef.current && viaPreviewRef.current.id === d.wireId ? viaPreviewRef.current.via : null, true);
    } else if (d.kind === 'segshift' && d.started) {
      finishViaEdit(d.wireId, viaPreviewRef.current && viaPreviewRef.current.id === d.wireId ? viaPreviewRef.current.via : null, true);
    } else if (d.kind === 'segshift') {
      setPreview(null); // 没真拖动过：不物化拐点，保持原来的自动走线
    }
  };

  /**
   * 一根线此刻的形状。oa / ob = 两头所在元件此刻的偏移（拖元件的预览 / 「帮我整理」的滑动）；via = 这根线此刻按哪组拐点画。
   * 没手排拐点的线走「聪明走线」的 route()（会登记车道）。拖着元件走的那些帧也走它：路由器和松手落定以后是同一套算法、
   * 同一个顺序，所以松手前后线的形状一模一样（12-18 手感审计：以前松手那一帧 12/12 根线变了样）。
   */
  const geomOf = (w: Wire, smart: SmartRouter, oa: { dx: number; dy: number } | null, ob: { dx: number; dy: number } | null, via: Wire['via']): WireGeom => {
    const a = pinList.find((p) => pinKey(p.ref) === pinKey(w.a));
    const b = pinList.find((p) => pinKey(p.ref) === pinKey(w.b));
    if (!a || !b) return { w, pts: [], d: '', power: null, netId: undefined };
    // 拖动元件 / 「帮我整理」滑动时连线跟着走：端点所在的元件正在动，就把偏移加到端点上
    // （拖动改的是 offsets，整理动画改的是 tidyAnim；否则线要等落定才“啪”地接回去）
    const pa = oa ? { ...a, x: a.x + oa.dx, y: a.y + oa.dy } : a;
    const pb = ob ? { ...b, x: b.x + ob.dx, y: b.y + ob.dy } : b;
    // 拖动预览里带手排拐点的线：首 / 末拐点照松手落盘时 moveParts 的同一个做法（reanchorVia 贴轴 +
    // orthogonalizeVia 兜底，旧引脚位置就是还没加偏移的 a / b）挂回新引脚的横 / 竖延长线。
    // 两处必须同一套算法、同一份入参：拖动中是什么形状，松手后就是什么形状（feel-* 冒烟钉着这件事；
    // 2026-12-18 Q41 以前这里和 moveParts 都漏了兜底，贴错轴就出斜线）。
    // via 还是元件里存的那一组（不是拖拐点的预览）时才这样做
    let v = via;
    if (v && v.length && v === w.via && (oa || ob)) v = orthogonalizeVia(reanchorVia(v, pa, pb, !!oa, !!ob, { a, b }), pa, pb);
    const hasVia = !!(v && v.length);
    // 没手排过拐点的线走「聪明走线」：不穿件就和原来的 Z 形一模一样，要穿过别的元件才绕（见 wiring/smart.ts）
    const pts = hasVia ? wireRoute({ id: w.id, via: v }, pa, pb) : smart.route(w.id, pa, pb);
    const netId = nets.netOf.get(pinKey(w.a));
    return { w, pts, d: pathOf(pts), power: netId !== undefined ? netPower.get(netId) ?? null : null, netId };
  };

  /** 静止时每根线的形状（聪明走线按文档顺序走一遍）：只在电路本身变了的时候重算 */
  const idleWires = useMemo(() => {
    const smart = createSmartRouter(doc);
    const shape = new Map<string, WireGeom>();
    for (const w of doc.wires) shape.set(w.id, geomOf(w, smart, null, null, w.via));
    return shape;
    // geomOf 只读 pinList / nets / netPower 和传进去的参数
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, pinList, nets, netPower]);

  const wireGeom = useMemo<WireGeom[]>(
    () => {
      const moving = offsets.ids.length > 0 || !!tidyAnim;
      if (!moving && !viaPreview) return doc.wires.map((w) => idleWires.get(w.id)!);
      const off = (part: string) => (tidyAnim ? tidyAnim[part] ?? null : offsets.ids.includes(part) ? offsets : null);
      // 正在挪的元件此刻的占位框（已经挪到新位置）：压在它们身上的线也要重算——松手以后这些线会让开，拖着时就该让开
      const moved: Array<{ id: string; x0: number; y0: number; x1: number; y1: number }> = [];
      for (const inst of doc.parts) {
        const o = off(inst.id);
        const def = defOf(inst);
        if (!o || (!o.dx && !o.dy) || !def) continue;
        const ps = partSize(inst, def);
        moved.push({ id: inst.id, x0: inst.x + o.dx, y0: inst.y + o.dy, x1: inst.x + ps.w + o.dx, y1: inst.y + ps.h + o.dy });
      }
      // 一根没连着正在挪的元件的线，有没有被这些元件压到（手排了拐点的线不让件，不用管）
      const touches = (w: Wire, idle: WireGeom): boolean => {
        if (!moved.length || (w.via && w.via.length)) return false;
        if (crossesParts(idle.pts, moved, [])) return true;
        // 静止时已经绕过路的线：它「本来的 Z 形」压到了也算（路由器按 Z 形判穿不穿）
        const a = pinList.find((p) => pinKey(p.ref) === pinKey(w.a));
        const b = pinList.find((p) => pinKey(p.ref) === pinKey(w.b));
        return !!a && !!b && !!crossesParts(wireRoute({ id: w.id }, a, b), moved, []);
      };
      // 这一帧的路由器：占位框按元件此刻的位置算。按文档顺序过一遍：没受影响的线把静止时的形状登记进车道账本
      //（和松手以后重走线是同一本账），受影响的线正式走一遍 route()——和松手落定以后的算法、顺序都一样，松手不跳
      const smart = createSmartRouter(doc, off);
      return doc.wires.map((w) => {
        const idle = idleWires.get(w.id)!;
        const edited = !!viaPreview && viaPreview.id === w.id;
        const oa = off(w.a.part);
        const ob = off(w.b.part);
        // 不连着正在挪的元件、没被它们压到、也没在拖它的拐点：沿用静止时的形状
        //（以前拖动中全体重算，绕过元件的线拖谁的元件都会跟着变形）
        if (!edited && !oa && !ob && !touches(w, idle)) {
          smart.occupy(idle.pts, w.id);
          return idle;
        }
        return geomOf(w, smart, oa, ob, edited ? viaPreview!.via : w.via);
      });
    },
    [doc, pinList, nets, netPower, offsets, viaPreview, idleWires, tidyAnim],
  );

  /** 拖线头「吸到导线上」的候选表：每根线此刻显示的折线（跟着 wireGeom 一起更新） */
  const wireHits = useMemo<Array<{ id: string; pts: Array<[number, number]> }>>(() => wireGeom.filter((g) => g.pts.length >= 2).map((g) => ({ id: g.w.id, pts: g.pts })), [wireGeom]);
  /**
   * 拖线预览的路由器（WI2）：按 doc + 现有导线的显示折线缓存——以前每个 move 全量重建、
   * 把所有线重新登记一遍。预览走 router.preview()：形状和正式走线一样，但不往车道账本登记
   * 自己的旧形状（不然下一帧要为躲上一帧的「鬼影」换车道，拖起来一格一格跳）。
   */
  const draftRouter = useMemo<SmartRouter>(() => {
    const r = createSmartRouter(doc);
    for (const g of wireGeom) if (g.pts.length >= 2) r.occupy(g.pts);
    return r;
  }, [doc, wireGeom]);

  const hoverNet = hoverPin
    ? nets.netOf.get(hoverPin)
    : hoverWire
      ? (() => {
          const w = doc.wires.find((x) => x.id === hoverWire);
          return w ? nets.netOf.get(pinKey(w.a)) : undefined;
        })()
      : undefined;
  /** 选中导线时同一根网的线也淡淡亮一点，学生能看出这根线连到哪头 */
  const selectedNet = selectedWire
    ? (() => {
        const w = doc.wires.find((x) => x.id === selectedWire);
        return w ? nets.netOf.get(pinKey(w.a)) : undefined;
      })()
    : undefined;
  /** 接线点的编号集合：悬停一条网络时接线点也跟着亮（Q15） */
  const junctionIds = useMemo(() => new Set(doc.parts.filter((p) => p.type === JUNCTION_TYPE).map((p) => p.id)), [doc]);
  /** 悬停网络里的接线点位置：接线点也有一只引脚（引脚表里就有），网络编号照旧拿算好的那份，不重算 */
  const junctionHl = useMemo(
    () => (hoverNet === undefined ? [] : pinList.filter((p) => junctionIds.has(p.ref.part) && p.netId === hoverNet)),
    [hoverNet, pinList, junctionIds],
  );

  const drop = (e: RDragEvent<SVGSVGElement>) => {
    const type = e.dataTransfer.getData('application/x-sncc-part');
    if (!type) return;
    e.preventDefault();
    const def = PART_DEFS[type];
    const w = toWorld(e.clientX, e.clientY);
    addPart(type, w.x - def.size.w / 2, w.y - def.size.h / 2);
  };

  const onContextMenu = (e: RMouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    // 按住右键拖动过（平移画面）：这次不是“点右键”，不出菜单。
    // 两个时机都认：菜单事件在松手之后来（看 rightDragRef 的记录），或者抢在松手之前来（拖动状态还在）
    const rd = rightDragRef.current;
    const live = dragRef.current;
    if ((rd && rd.moved && performance.now() - rd.at < 400) || (live?.kind === 'pan' && live.button === 2 && live.moved)) {
      rightDragRef.current = null;
      return;
    }
    rightDragRef.current = null;
    if (dragRef.current) return;
    if (draft) {
      // 拖线中途右键 = 取消拖线
      setDraft(null);
      return;
    }
    const target = (e.target as Element).closest('[data-kind]') as Element | null;
    const kind = target?.getAttribute('data-kind');
    if (kind === 'via-handle') {
      // 右键拐点手柄 = 删掉这个拐点（删完把线整理回横平竖直；删空了就回自动走线）。
      // 自动线的拐点是算出来的、单个删没有意义：照常给导线菜单
      const wireId = target!.getAttribute('data-wire')!;
      const vi = Number(target!.getAttribute('data-via'));
      const wire = doc.wires.find((q) => q.id === wireId);
      if (wire && wire.via && wire.via.length && vi >= 0 && vi < wire.via.length) {
        finishViaEdit(wireId, wire.via.filter((_, i) => i !== vi), true);
      } else {
        select([], wireId);
        setMenu({ x: e.clientX, y: e.clientY, wireId });
      }
      return;
    }
    if (kind === 'body') {
      const id = target!.getAttribute('data-part')!;
      if (!appStore.get().selected.includes(id)) select([id], null);
      setMenu({ x: e.clientX, y: e.clientY, partId: id });
    } else if (kind === 'wire') {
      const id = target!.getAttribute('data-wire')!;
      select([], id);
      setMenu({ x: e.clientX, y: e.clientY, wireId: id });
    } else if (kind === 'area') {
      // 运行态的可点区域（按键 / 开关 / 键盘的键）盖在元件身上：右键它 = 右键底下那个元件，出同一份元件菜单（Q49）。
      // 以前走到下面的 else 把菜单收掉，运行态这些元件右键什么都不出
      const id = target!.closest('[data-part]')?.getAttribute('data-part') ?? null;
      if (id && doc.parts.some((p) => p.id === id)) {
        if (!appStore.get().selected.includes(id)) select([id], null);
        setMenu({ x: e.clientX, y: e.clientY, partId: id });
      } else {
        setMenu(null);
      }
    } else {
      setMenu(null);
    }
  };

  /** 复制元件：走 actions 里的 duplicateSelection（参数照抄、显示名不抄、连线不带过去） */
  const duplicatePart = (id: string) => {
    if (!doc.parts.some((p) => p.id === id)) return;
    select([id], null);
    duplicateSelection();
  };

  // 接线点不是元件：数元件、判断「画布是不是空的」都不算它
  const realParts = doc.parts.filter((p) => p.type !== JUNCTION_TYPE);
  const empty = realParts.length === 0;
  const draftFrom = draft ? pinList.find((p) => pinKey(p.ref) === pinKey(draft.from)) : undefined;
  const draftPts = useMemo<Pt[] | null>(() => {
    if (!draft || !draftFrom) return null;
    // 预览和正式连线走同一条走线（同一个 id、同一个错位量）：吸附住引脚时，松手后的线就是这个形状，不会跳。
    // 路由器在 draftRouter 里按 doc 缓存（WI2）：这里只算这一根的形状，不再每个 move 重建 / 重登记。
    // 线头吸在导线上时告诉路由器跳过这根线自己的车道（它的车道会把终点周围堵死，A* 能把格子搜穿）
    const to: SmartEnd = draft.snap ? { x: draft.to.x, y: draft.to.y, ref: draft.snap } : draft.to;
    return draftRouter.preview(draftIdRef.current, draftFrom, to, draft.wire ? { skipWireId: draft.wire.id } : undefined);
  }, [draft, draftFrom, draftRouter]);
  const draftPath = draftPts && draftPts.length > 1 ? pathOf(draftPts) : null;
  /** 引脚提示的光圈从哪个引脚看出去：拖线时是线的起点，平时是鼠标停着的那个引脚 */
  const hintFrom = draft ? draft.from : hoverPin ? (pinList.find((p) => pinKey(p.ref) === hoverPin)?.ref ?? null) : null;
  /** 连线体检的结果：红光由 WiringWarningsLayer 画，这里拿它的话给悬停气泡看（为什么变红） */
  const wiringWarns = useMemo(() => wiringWarnings(doc), [doc]);
  const selectedWireGeom = selectedWire ? wireGeom.find((g) => g.w.id === selectedWire) : undefined;

  /** 双击导线：在点击处插一个拐点（吸附 10 的网格，Alt 自由），之后就能拖它调形状 */
  const onDoubleClick = (e: RMouseEvent<SVGSVGElement>) => {
    const target = (e.target as Element).closest('[data-kind]') as Element | null;
    if (target?.getAttribute('data-kind') !== 'wire' || draft) return;
    const wireId = target.getAttribute('data-wire')!;
    const g = wireGeom.find((q) => q.w.id === wireId && q.pts.length);
    if (!g) return;
    const w = toWorld(e.clientX, e.clientY);
    const seg = nearestSegment(g.pts, w.x, w.y);
    if (!seg || seg.dist > 12 / view.scale) return;
    const q: [number, number] = [e.altKey ? w.x : snapGrid(w.x), e.altKey ? w.y : snapGrid(w.y)];
    select([], wireId);
    setWireVia(wireId, insertViaAt(g.pts, seg.index, q));
  };

  return (
    <div className="canvas-wrap">
      <svg
        ref={svgRef}
        className={`canvas${gridOn ? '' : ' no-grid'}${spacePan ? ' space' : ''}${draft ? ' wiring' : ''}${panning ? ' panning' : ''}`}
        {...(RENDER_PROBE ? { 'data-r': ++renderSeq } : null)}
        onPointerDownCapture={onPointerDownCapture}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerEnter={() => {
          pointerInRef.current = true; // Ctrl+A 的「鼠标停在画布上」判定（Q15）
        }}
        onPointerLeave={() => {
          pointerInRef.current = false;
          if (moveRafRef.current) {
            // 鼠标出画布了：挂着的那发 move 作废（不是拖动中的话）
            if (!dragRef.current) {
              cancelAnimationFrame(moveRafRef.current);
              moveRafRef.current = 0;
              pendingMoveRef.current = null;
            }
          }
          if (!dragRef.current) {
            setHoverPin(null);
            setHoverWire(null);
            setTipKey(null);
            setWireTipId(null);
          }
        }}
        tabIndex={-1}
        onMouseDown={(e) => {
          // 画布上按下鼠标（哪个键都一样）：拦掉浏览器的默认动作——中键的“自动滚动”小圆盘、像网页那样开始选中文字、
          // 原生拖拽——然后把键盘焦点挪到画布上：之后按 Delete / 方向键是作用在电路上，不会还留在代码编辑器里
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
        }}
        onDragStart={(e) => {
          // 元件库里拖卡片进来走的是画布外层的 drop；画布自己里面的东西不许被原生拖走
          e.preventDefault();
}}
        onDragOver={(e) => {
          // 让鼠标旁边显示“复制”的小加号，而不是“不许放”的圆圈
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={drop}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <g ref={worldRef} data-world="1" transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          <WiresLayer geom={wireGeom} hoverNet={hoverNet} selectedNet={selectedNet} selectedWire={selectedWire} hitWire={draft?.wire?.id ?? null} />
          {draftPath && <path d={draftPath} className="wire draft" />}
          {draft?.wire && <circle className="wire-snap-dot" cx={draft.wire.x} cy={draft.wire.y} r={4.2 / view.scale} />}
          <WireHandles geom={selectedWireGeom} scale={view.scale} />
          <g className="parts">
            {doc.parts.map((inst) => {
              const def = defOf(inst);
              if (!def || inst.type === JUNCTION_TYPE) return null; // 接线点由 JunctionLayer 画（一个实心点），不进元件层
              return <PartBody key={inst.id} inst={inst} def={def} selected={selected.includes(inst.id)} label={partLabel(inst, doc)} dx={offsetOf(inst.id).dx} dy={offsetOf(inst.id).dy} />;
            })}
          </g>
          {doc.parts.map((inst) => {
            const def = defOf(inst);
            if (!def || inst.type === JUNCTION_TYPE) return null;
            const off = offsetOf(inst.id);
            return <PartRuntime key={inst.id} inst={inst} def={def} dx={off.dx} dy={off.dy} showState={overlayOn} interactive={runState !== 'empty'} scale={view.scale} onGrab={grabFromArea} />;
          })}
          {marquee && (
            <rect
              className="canvas-marquee"
              x={Math.min(marquee.x0, marquee.x1)}
              y={Math.min(marquee.y0, marquee.y1)}
              width={Math.abs(marquee.x1 - marquee.x0)}
              height={Math.abs(marquee.y1 - marquee.y0)}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
          {/* 连线顺手的两层（app/src/wiring）：拖线 / 悬停引脚时别的引脚上的光圈，连错了的地方发红光。都不接鼠标 */}
          <WiringHints doc={doc} from={hintFrom} scale={view.scale} />
          <WiringWarningsLayer doc={doc} scale={view.scale} />
          {/* 接线点（线头落到导线上自动生成的 T 形分支）：纯视觉层，画在引脚层下面——点它、从它拖线都走引脚层的热区 */}
          <JunctionLayer doc={doc} offsets={offsets} />
          {/* 悬停网络里的接线点也一起亮（Q15）：JunctionLayer 的样式不归这边改，这里叠一层橙色点，纯视觉、不接鼠标 */}
          {junctionHl.length > 0 && (
            <g className="canvas-junction-hl" pointerEvents="none">
              {junctionHl.map((p) => (
                <circle key={p.ref.part} cx={p.x} cy={p.y} r={4.6} />
              ))}
            </g>
          )}
          <PinsLayer
            pins={pinList}
            netPower={netPower}
            hoverNet={hoverNet}
            selectedNet={selectedNet}
            hoverPin={hoverPin}
            srcKey={draft ? pinKey(draft.from) : null}
            snapKey={draft?.snap ? pinKey(draft.snap) : null}
            draftActive={!!draft}
            wireCount={nets.wireCount}
            offsets={offsets}
            anim={tidyAnim}
            scale={view.scale}
          />
          {/* 画布文字注记（doc.notes）：例程写在电路旁边的提醒小卡片（Q15：以前整个画布没有任何地方画它，
              学生根本看不见）。纯视觉、点它等于点穿到下面的东西；跟着图纸一起缩放平移 */}
          {(doc.notes ?? []).map((n) => {
            const L = noteLayout(n);
            return (
              <g key={n.id} className="canvas-note" transform={`translate(${n.x} ${n.y})`} pointerEvents="none">
                <rect className="canvas-note-box" x={-NOTE_PAD} y={-NOTE_PAD} width={L.w + NOTE_PAD * 2} height={L.h + NOTE_PAD * 2} rx={5} />
                {L.lines.map((ln, i) => (
                  <text key={i} className="canvas-note-text" x={0} y={NOTE_FONT * (i + 0.9)}>
                    {ln}
                  </text>
                ))}
              </g>
            );
          })}
        </g>
      </svg>
      {/* 芯片养成的小挂件：画布纸右上角（作者挑的位置），点开「芯片养成」面板 */}
      <CanvasPet />
      {!empty && (
        <div className="canvas-stats">
          {realParts.length} 个元件 · {doc.wires.length} 根线
        </div>
      )}
      {empty && (
        <div className="canvas-empty">
          <EmptyArt />
          <b>这里是电路图纸</b>
          <span>从左边元件库拖一个元件到这里，或在顶栏「例程」里选一个现成的实验。</span>
          <span className="canvas-empty-sub">放好后点住一个引脚，拖到另一个引脚，线就自动连上了。</span>
        </div>
      )}
      <div className="canvas-tools">
        <button title="缩小" onClick={() => zoomTo(view.scale / ZOOM_STEP)}>
          <ToolIcon>
            <path d="M3.5 8h9" />
          </ToolIcon>
        </button>
        <button className="canvas-zoom" title="回到实际大小（100%）" onClick={() => zoomTo(1)}>
          {Math.round(view.scale * 100)}%
        </button>
        <button title="放大" onClick={() => zoomTo(view.scale * ZOOM_STEP)}>
          <ToolIcon>
            <path d="M3.5 8h9M8 3.5v9" />
          </ToolIcon>
        </button>
        <span className="canvas-tools-sep" />
        <button title="把整个电路摆到中间（F）" onClick={() => fit()}>
          <ToolIcon>
            <path d="M6 2.5H3.5a1 1 0 0 0-1 1V6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M2.5 10v2.5a1 1 0 0 0 1 1H6" />
          </ToolIcon>
        </button>
        <button className={gridOn ? 'on' : ''} title={gridOn ? '隐藏网格' : '显示网格'} onClick={() => setGridOn((s) => !s)}>
          <ToolIcon>
            <path d="M2.5 5.5h11M2.5 10.5h11M5.5 2.5v11M10.5 2.5v11" />
          </ToolIcon>
        </button>
        <button className={overlayOn ? 'on' : ''} title={overlayOn ? '隐藏运行状态（灯亮、数码管这些）' : '显示运行状态'} onClick={() => setOverlayOn((s) => !s)}>
          <ToolIcon>
            <path d="M8 2.5 13.5 5.2 8 7.9 2.5 5.2 8 2.5ZM2.5 8.2l5.5 2.7 5.5-2.7M2.5 11.2l5.5 2.7 5.5-2.7" />
          </ToolIcon>
        </button>
        <span className="canvas-tools-sep" />
        {/* 帮我整理：把摆歪的元件和绕路的线理整齐（改之前先列清单问一声，改完可以 Ctrl+Z 一步撤销）。
            按钮带文字，比图标好懂；工具条的按钮是固定 28px 宽的图标位，这里用行内样式放开宽度（样式没单独进 css）。
            不许被挤窄：小窗口（1100 宽）里它折成过两行「帮我整 / 理」 */}
        <button
          className="canvas-tidy"
          data-action="tidy"
          title="把元件和导线整理整齐（改之前会先问你）"
          style={{ width: 'auto', flex: 'none', whiteSpace: 'nowrap', padding: '0 10px', gap: 5, fontSize: 12, fontWeight: 600 }}
          onClick={() => void runTidy(startTidyAnim)}
        >
          <ToolIcon>
            <path d="M2.5 13.5 8 8M11 2.5v3M9.5 4h3M13.5 7.5v2.4M12.3 8.7h2.4" />
          </ToolIcon>
          帮我整理
        </button>
      </div>
      {draft && <div className="canvas-hint">再点一个引脚或一根导线把线连上（点空白处取消，按 Esc 或点右键也可以）</div>}
      {/* 两个悬停气泡的外壳由这里渲染并持有 ref（WI2）：同一个目标上挪动只改 style，不重渲染 */}
      {tipKey && tipInfo && (
        <div ref={tipElRef} className="canvas-tip" style={{ left: tipPosRef.current.x + 14, top: tipPosRef.current.y + 14 }}>
          <PinTipContent info={tipInfo} warns={wiringWarns.filter((w) => w.partId === tipInfo.partId).map((w) => w.message)} />
        </div>
      )}
      {wireTipId &&
        !tipKey &&
        (() => {
          const w = doc.wires.find((q) => q.id === wireTipId);
          const desc = w ? describeNet(pinKey(w.a)) : '';
          const warns = wiringWarns.filter((x) => x.wireId === wireTipId);
          return desc || warns.length ? (
            <div ref={wireTipElRef} className="canvas-tip" style={{ left: wireTipPosRef.current.x + 14, top: wireTipPosRef.current.y + 14 }}>
              <div className="canvas-tip-title">导线</div>
              {desc && <div className="canvas-tip-row">{desc}</div>}
              {warns.map((x, i) => (
                <div key={i} className="canvas-tip-row canvas-tip-warn">
                  {x.message}
                </div>
              ))}
              {desc && <div className="canvas-tip-row">点选中线后可拖小方块调整走线</div>}
            </div>
          ) : null;
        })()}
      {menu && (
        <div
          className="canvas-menu"
          style={{ left: Math.min(menu.x, window.innerWidth - 150), top: Math.min(menu.y, window.innerHeight - (menu.partId ? 240 : 92)) }}
        >
          {menu.partId && (
            <>
              <button
                onClick={() => {
                  rotateParts([menu.partId!], -1);
                  setMenu(null);
                }}
              >
                转方向（空格）
              </button>
              <button
                onClick={() => {
                  flipParts([menu.partId!], 'h');
                  setMenu(null);
                }}
              >
                左右翻转（X）
              </button>
              <button
                onClick={() => {
                  flipParts([menu.partId!], 'v');
                  setMenu(null);
                }}
              >
                上下翻转（Y）
              </button>
              <button
                onClick={() => {
                  duplicatePart(menu.partId!);
                  setMenu(null);
                }}
              >
                复制
              </button>
              <button
                onClick={() => {
                  // 属性面板跟着“选中”走，没有单独的“打开属性”入口
                  select([menu.partId!], null);
                  setMenu(null);
                }}
              >
                属性
              </button>
              {/* 删除放最后：手一滑点错代价最大 */}
              <button
                onClick={() => {
                  select([menu.partId!], null);
                  deleteSelection();
                  setMenu(null);
                }}
              >
                删除
              </button>
            </>
          )}
          {menu.wireId && (
            <>
              <button
                disabled={!doc.wires.find((q) => q.id === menu.wireId)?.via?.length}
                title={doc.wires.find((q) => q.id === menu.wireId)?.via?.length ? '删掉手排的拐点，回到自动走线' : '这根线本来就是自动走线'}
                onClick={() => {
                  setWireVia(menu.wireId!, null);
                  setMenu(null);
                }}
              >
                恢复自动走线
              </button>
              <button
                onClick={() => {
                  select([], menu.wireId!);
                  deleteSelection();
                  setMenu(null);
                }}
              >
                删除
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
