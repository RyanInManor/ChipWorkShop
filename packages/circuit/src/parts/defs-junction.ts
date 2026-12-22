/**
 * 接线点（T 形分支）的定义。
 *
 * 接线点**不是元件**：它是「一根导线的中间落上了另一根线头」时自动生成的连接点，
 * 把接在它上面的几根导线连成同一个网络。界面上它不进元件库（registry.listParts 不含它）、
 * 不编号、不计数；画布上由 JunctionLayer 画成一个实心小圆点。
 *
 * 电气上它就是一个「没有工厂的普通元件实例」：一个无源引脚，位置就是那个点（外框 0×0，
 * 引脚在局部 (0,0)，所以翻转 / 旋转都不挪引脚）。引擎的 build() 给每个有 PartDef 的元件
 * 建引脚节点（不要求有 Device 工厂），几根线都接到这个引脚上就自然同网——引擎一个字不用改。
 * 存盘上它走 parts 数组原样展开，旧版本存取也认（12-17 接线点方案定稿）。
 */
import type { PartDef } from '../types';

/** 接线点的元件类型 id（doc.parts 里的 type 字段） */
export const JUNCTION_TYPE = 'junction';

/** 接线点唯一的引脚名 */
export const JUNCTION_PIN = 'pin';

export const junctionDef: PartDef = {
  type: JUNCTION_TYPE,
  name: '接线点',
  category: 'basic',
  description: '导线的 T 形分支点：把线头松在导线上就会生成。它不是元件，只把接到这里的几根线连成同一个网络',
  refPrefix: 'J',
  size: { w: 0, h: 0 },
  pins: [{ name: JUNCTION_PIN, x: 0, y: 0, kind: 'passive', label: '接点', description: '接到这里的线都在同一个网络上' }],
  propDefs: [],
  defaultProps: {},
  // 外观交给界面的 JunctionLayer 画（这里返回空：普通元件层画它就是零大小的空 g）
  svg: (): string => '',
};
