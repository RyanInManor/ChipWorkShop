/**
 * 元件插座：多人并行加元件时，各写各的文件（这个目录下一个芯片一个文件），不用都来改 registry.ts。
 * 每个文件导出一组 ExtraPart：元件定义（画法、引脚、参数，给界面和帮助用）+ 造运行模型的函数（给引擎用）。
 * registry.ts 会把 index.ts 里列出的 ExtraPart 并进元件库。类型 id 不许和内置的重复（extra-socket.test.ts 会查）。
 */
import type { Device } from '../../internal/device';
import type { PartDef, PartInst } from '../../types';

export interface ExtraPart {
  def: PartDef;
  create: (part: PartInst) => Device;
}
