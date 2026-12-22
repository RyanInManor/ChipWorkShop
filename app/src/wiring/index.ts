/**
 * 连线顺手（人性化四项里作者选的那项）：导出三样东西——
 *   1. routeWire / createRouter：自动走线绕开元件（route.ts）；
 *   2. pinHints + <WiringHints>：能连的引脚高亮（pinHints.ts + overlays.tsx）；
 *   3. wiringWarnings + <WiringWarningsLayer>：连错了发红光（warnings.ts + overlays.tsx）。
 * 覆盖层挂进画布 SVG 世界坐标组的做法见 work/WI/summary.md 的「接入清单」。
 * 画布真正用的是 smart.ts 的 createSmartRouter：原 Z 形不穿元件就照旧，要穿才让上面的路由器绕（原因写在 smart.ts 顶上）。
 */
export { createRouter, routeWire, laneSpacing, type RouteOptions, type Router, type WireEnd } from './route';
export { createSmartRouter, crossesParts, MAX_DETOURS, SMART_SPACING, THROUGH_MIN, type SmartEnd, type SmartRouter } from './smart';
export { pinHints, railOf, type PinHint, type PinHintState } from './pinHints';
export { wiringWarnings, type WiringWarning, type WiringWarningKind } from './warnings';
export { WiringHints, WiringWarningsLayer } from './overlays';
export { splitWireAt, pruneJunctions, demoJunctionDoc, type SplitResult } from './junction';
export { JunctionLayer } from './JunctionLayer';
