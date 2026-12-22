/**
 * Q35 守卫：帮助和界面文案要对得上（2026-12-18「三十路」审计后修的一批，防回退）。
 * 背景：q07 只读审计发现帮助写的和界面上看到的有出入（按钮颜色、页签名、设置内容、
 * 顶栏输入框的名字），q16 快捷键审计发现速查表漏了 4 条、PartToolbar 悬停写错键。
 * 这里把这些约定钉住（改文案前先写本文件、确认它红，改完变绿）：
 *  1. 帮助里不写死按钮颜色（按钮颜色跟风景走，认按钮上的字）
 *  2. 底部页签名照 BottomPanel 的 TABS（「烧录」，不是「烧录到单片机」）
 *  3. 设置行照实写（设置里没有音乐音量，音乐音量在顶栏的播放条上）
 *  4. 顶栏输入框照它自己的名字写（界面叫「实验名」，不叫「工程名」）
 *  5. 频率写法带空格（11.0592 MHz，照顶栏 CLOCKS 的写法）
 *  6. 速查表：Ctrl+S / Ctrl+Z / Ctrl+Y / 方向键 / Ctrl+A（画布全选，Q15 落地）/ Shift+F（缩放到选中）
 *     都必须在表里（Ctrl+A 那条 2026-12-18 Q41 从「不许在」改成「必须在」——全选已实现）。
 *  7. 元件小按钮条悬停写「快捷键 空格」，不写 R（Canvas.tsx 只认空格，按 R 没反应）
 *  8. 更新说明里的功能名照卡片（「题库例程」，全局搜索按卡片名收录）
 *  9. 成就文案用「实验」（全软件学生可见文案统一用词）
 * 10. 资料速查的两处半角括号保持全角
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HELP_SECTIONS } from '../src/help/content';
import { ACHIEVEMENTS } from '../src/pet/achievements';
import { REF_SECTIONS } from '../src/reference/data';

const HERE = fileURLToPath(import.meta.url);
const APP = join(HERE, '..', '..');
const helpSrc = readFileSync(join(APP, 'src', 'help', 'content.ts'), 'utf8');
const toolbarSrc = readFileSync(join(APP, 'src', 'components', 'PartToolbar.tsx'), 'utf8');
const notesSrc = readFileSync(join(APP, '..', 'releases', 'notes.md'), 'utf8');

/** 快捷键速查那一节的 keys 行（每行的 keys 数组） */
function shortcutKeyRows(): string[][] {
  const sec = HELP_SECTIONS.find((s) => s.id === 'ui-shortcuts');
  expect(sec, '帮助里要有「快捷键速查」一节').toBeTruthy();
  const rows: string[][] = [];
  for (const b of sec!.blocks) {
    if (b.type === 'keys') for (const item of b.items) rows.push(item.keys);
  }
  return rows;
}

describe('帮助内容与界面对齐（Q35）', () => {
  it('帮助里不写死按钮颜色（颜色跟风景走）', () => {
    expect(helpSrc).not.toContain('绿色按钮');
  });

  it('底部页签名照 TABS 叫「烧录」', () => {
    expect(helpSrc).not.toContain('烧录到单片机');
  });

  it('设置行不写「音乐和蜂鸣器的音量」（设置里只有蜂鸣器音量，音乐音量在播放条）', () => {
    expect(helpSrc).not.toContain('音乐和蜂鸣器的音量');
    expect(helpSrc).toContain('蜂鸣器的音量');
  });

  it('「编译器 · 烧录工具」行照实写（平时收在设置里，缺了才亮黄牌，不是「窗口够宽才显示」）', () => {
    expect(helpSrc).not.toContain('窗口够宽时才显示');
  });

  it('顶栏输入框照界面叫「实验名」', () => {
    expect(helpSrc).not.toContain('工程名输入框');
  });

  it('频率写法带空格（11.0592 MHz，无空格写法不许回来）', () => {
    expect(helpSrc).not.toContain('11.0592MHz');
  });
});

describe('快捷键速查表与实现一致（Q35）', () => {
  it('开头句不再把「帮助」列成没快捷键的一类（编辑器里 F1 会弹英文面板，说法别写死）', () => {
    expect(helpSrc).not.toContain('编译、帮助、全屏这些没有快捷键');
  });

  it('表里有 Ctrl+S / Ctrl+Z / Ctrl+Y / 方向键', () => {
    const rows = shortcutKeyRows();
    const has = (keys: string[]) => rows.some((r) => r.length === keys.length && keys.every((k, i) => r[i] === k));
    expect(has(['Ctrl', 'S']), '速查表要有 Ctrl+S（App.tsx 已实现，任何地方按都保存）').toBe(true);
    expect(has(['Ctrl', 'Z']), '速查表要有 Ctrl+Z（撤销电路改动）').toBe(true);
    expect(has(['Ctrl', 'Y']), '速查表要有 Ctrl+Y（重做电路改动）').toBe(true);
    expect(has(['方向键']), '速查表要有方向键微调（一次一格，Shift 五格）').toBe(true);
  });

  it('表里有 Ctrl+A（画布全选）和 Shift+F（缩放到选中）——2026-12-18 Q15/Q41：两样都实现了，速查表不许再漏', () => {
    const rows = shortcutKeyRows();
    expect(rows.some((r) => r.includes('A') && r.includes('Ctrl')), '速查表要有 Ctrl+A（画布全选，接线点不算）').toBe(true);
    expect(rows.some((r) => r.includes('F') && r.includes('Shift')), '速查表要有 Shift+F（把选中的正好框进画面）').toBe(true);
  });

  it('X / Y 那两行写了「拖着元件走的途中也能按」（代码允许，Canvas.tsx:911/916）', () => {
    const sec = HELP_SECTIONS.find((s) => s.id === 'ui-shortcuts')!;
    const descs: string[] = [];
    for (const b of sec.blocks) {
      if (b.type === 'keys') for (const item of b.items) descs.push(item.keys.join('+') + ' ' + item.desc);
    }
    const xLine = descs.find((d) => d.startsWith('X '));
    const yLine = descs.find((d) => d.startsWith('Y '));
    expect(xLine, 'X 行要在').toBeTruthy();
    expect(yLine, 'Y 行要在').toBeTruthy();
    expect(xLine!).toContain('拖着');
    expect(yLine!).toContain('拖着');
  });
});

describe('界面悬停与更新说明（Q35）', () => {
  it('元件小按钮条悬停写空格，不写 R', () => {
    expect(toolbarSrc).not.toContain('快捷键 R');
    expect(toolbarSrc).toContain('快捷键 空格');
  });

  it('更新说明里功能名照卡片叫「题库例程」', () => {
    expect(notesSrc).not.toContain('题库编程');
    expect(notesSrc).toContain('题库例程');
  });
});

describe('用词与标点（Q35）', () => {
  it('成就文案用「实验」，不用「工程」', () => {
    for (const a of ACHIEVEMENTS) {
      expect(`${a.title} ${a.desc}`).not.toContain('工程');
    }
    const own = ACHIEVEMENTS.find((a) => a.id === 'run-own');
    expect(own?.desc).toBe('第一次运行自己写的实验');
  });

  it('资料速查的两处半角括号保持全角', () => {
    const texts: string[] = [];
    for (const s of REF_SECTIONS) {
      for (const b of s.blocks) {
        const o = b as Record<string, unknown>;
        if (typeof o.text === 'string') texts.push(o.text);
        if (typeof o.code === 'string') texts.push(o.code);
      }
    }
    for (const t of texts) {
      expect(t).not.toContain('t(微秒)');
      expect(t).not.toContain('两边 (电脑按 9600 收)');
    }
  });
});
