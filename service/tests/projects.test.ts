/**
 * 实验文件存取测试。全部在临时目录里跑，绝不碰真实的「文档」文件夹；
 * 单例 projects 只测 dirPath()（只读），写操作全用注入了临时目录的实例。
 * 默认的 reveal 会真开资源管理器，这里一律注入假实现（这台电脑的主人正在用，不许弹窗口）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProjectsStore, projects, resolveDefaultProjectsDir, sanitizeProjectName } from '../src/projects';
import type { ProjectSaveRequest } from '@sncc/protocol';

let tmpDirs: string[] = [];
function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-r2-'));
  tmpDirs.push(dir);
  return dir;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  tmpDirs = [];
});

/** 一个形状合法的实验内容（和界面导出的格式一样：{ sncc, project }） */
const PROJECT = { sncc: '1', project: { name: 'x', source: 'void main(){}', circuit: { parts: [] }, clockHz: 11059200, model: 'small' } };

function saveReq(name: string, project: unknown = PROJECT, overwrite?: boolean): ProjectSaveRequest {
  return overwrite === undefined ? { name, project } : { name, project, overwrite };
}

function makeStore(extra: { maxBytes?: number; reveal?: (target: string | null) => void } = {}) {
  return createProjectsStore({ dir: makeDir(), reveal: () => {}, ...extra });
}

/* ---------------- 实验名清洗 ---------------- */

describe('实验名清洗', () => {
  it('首尾空白、非法字符、末尾点和空格、控制字符', () => {
    expect(sanitizeProjectName('  流水灯实验  ')).toBe('流水灯实验');
    expect(sanitizeProjectName('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(sanitizeProjectName('灯\x00\x1f\x7f亮')).toBe('灯___亮');
    expect(sanitizeProjectName('abc. . ')).toBe('abc');
    expect(sanitizeProjectName('abc\t')).toBe('abc'); // trim 连制表符一起去掉
  });

  it('清洗完是空的：空串、只有空白、. 和 ..，连同非字符串都回 null', () => {
    for (const bad of ['', '   ', '.', '..', '. . .', null, undefined, 123, {}]) {
      expect(sanitizeProjectName(bad)).toBeNull();
    }
  });

  it('限长 60 个字符，emoji 不劈开', () => {
    expect(Array.from(sanitizeProjectName('甲'.repeat(70)) as string)).toHaveLength(60);
    // 59 个普通字符 + 5 个 emoji：截断正好停在一个 emoji 上，不能留下半个代理对
    const emoji = sanitizeProjectName('a'.repeat(59) + '😀'.repeat(5)) as string;
    expect(Array.from(emoji)).toHaveLength(60);
    expect(emoji.endsWith('😀')).toBe(true);
    expect(/[\ud800-\udbff]$/.test(emoji)).toBe(false); // 末尾不能是落单的高代理
  });

  it('Windows 保留的设备名后面补 _（不区分大小写），普通长名不误伤', () => {
    expect(sanitizeProjectName('CON')).toBe('CON_');
    expect(sanitizeProjectName('con')).toBe('con_');
    expect(sanitizeProjectName('Com3')).toBe('Com3_');
    expect(sanitizeProjectName('lpt9')).toBe('lpt9_');
    expect(sanitizeProjectName('NUL')).toBe('NUL_');
    expect(sanitizeProjectName('CONSOLE')).toBe('CONSOLE'); // 不是保留名本身
    expect(sanitizeProjectName('com10')).toBe('com10'); // COM 只保留 1~9
  });

  it('路径拼接逃逸的各种变体：保存后文件都落在实验文件夹里，文件夹外面一个文件都不多', () => {
    // 「上一级」用一个自己独占的目录：系统临时目录本身有别的进程在写，拿它做前后对比会被别人的文件碰脏
    const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'sncc-r2-outer-'));
    tmpDirs.push(outer);
    const dir = path.join(outer, '实验');
    fs.mkdirSync(dir, { recursive: true });
    const parent = outer;
    const parentBefore = fs.readdirSync(parent).sort();
    const store = createProjectsStore({ dir, reveal: () => {} });
    // '..' 清洗完是空的，存不成；其余变体清洗完都只是普通名字
    for (const raw of ['..', '..\\..\\x', 'C:\\x', 'C:/x', '/etc/passwd', '\\\\server\\share\\x', 'a/../b', '..\\..\\..\\win.ini']) {
      const r = store.save(saveReq(raw, PROJECT, true));
      if (r.ok) {
        expect(r.name).toBe(sanitizeProjectName(raw));
        const file = path.join(dir, r.name + '.sncc.json');
        expect(fs.existsSync(file)).toBe(true);
        // 最终路径确实在实验文件夹里
        expect(path.resolve(file).startsWith(path.resolve(dir) + path.sep)).toBe(true);
      } else {
        expect(r.error).toBeTruthy();
      }
    }
    // '..' 没存成任何东西；其余 7 个清洗后落盘，'C:\x' 和 'C:/x' 清洗成同一个名字互相覆盖，共 6 个文件
    //（名字里带 .. 的只是文件名的组成部分，不是路径的一段，逃不出去）
    const files = fs.readdirSync(dir);
    expect([...files].sort()).toEqual([
      '.._.._.._win.ini.sncc.json',
      '.._.._x.sncc.json',
      'C__x.sncc.json',
      '__server_share_x.sncc.json',
      '_etc_passwd.sncc.json',
      'a_.._b.sncc.json',
    ].sort());
    expect(files.every((f) => f.endsWith('.sncc.json'))).toBe(true);
    // 实验文件夹外面（上一级）没有多出任何新文件
    expect(fs.readdirSync(parent).sort()).toEqual(parentBefore);
  });
});

/* ---------------- 保存 ---------------- */

describe('保存', () => {
  it('保存成功：返回清洗后的名字，savedAt 就是文件改动时间，内容原样落盘', () => {
    const store = makeStore();
    const r = store.save(saveReq('  流水灯  '));
    expect(r.ok).toBe(true);
    expect(r.name).toBe('流水灯');
    const file = path.join(store.dirPath(), '流水灯.sncc.json');
    expect(fs.statSync(file).mtimeMs).toBe(r.savedAt);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(PROJECT);
  });

  it('同名不覆盖：返回 conflict，原文件一个字节都不动；overwrite=true 才覆盖', () => {
    const store = makeStore();
    expect(store.save(saveReq('实验A', PROJECT, true)).ok).toBe(true);
    const file = path.join(store.dirPath(), '实验A.sncc.json');
    const before = fs.readFileSync(file, 'utf8');
    const again = { sncc: '1', project: { name: 'changed' } };
    const conflict = store.save(saveReq('实验A', again));
    expect(conflict.ok).toBe(false);
    expect(conflict.conflict).toBe(true);
    expect(conflict.error).toBe('已经有同名的实验了');
    expect(conflict.name).toBe('实验A');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    const over = store.save(saveReq('实验A', again, true));
    expect(over.ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(again);
  });

  it('project 不是对象（数组 / 字符串 / 数字 / null / 缺失）都拒绝，不落盘', () => {
    const store = makeStore();
    for (const bad of [[], 'x', 1, null, undefined]) {
      const r = store.save({ name: '测试', project: bad });
      expect(r.ok).toBe(false);
      expect(r.error).toBeTruthy();
    }
    expect(fs.readdirSync(store.dirPath())).toEqual([]); // 一个文件都没写
  });

  it('超过大小上限拒绝（上限可注入），没超的正常保存', () => {
    const store = makeStore({ maxBytes: 64 });
    const r = store.save(saveReq('大实验', { sncc: '1', project: { blob: '字'.repeat(50) } }));
    expect(r.ok).toBe(false);
    expect(r.error).toContain('太大');
    expect(fs.readdirSync(store.dirPath())).toEqual([]);
    expect(store.save(saveReq('小实验', { sncc: '1', project: {} })).ok).toBe(true);
  });

  it('目录不存在时保存会一层层建出来', () => {
    const dir = path.join(makeDir(), '一层', '二层');
    const store = createProjectsStore({ dir, reveal: () => {} });
    const r = store.save(saveReq('新实验'));
    expect(r.ok).toBe(true);
    expect(fs.existsSync(path.join(dir, '新实验.sncc.json'))).toBe(true);
  });
});

/* ---------------- 原子性 ---------------- */

describe('原子性（写一半失败不留坏文件）', () => {
  it('临时文件写失败：返回错误，目录里什么都没留下', () => {
    const store = makeStore();
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
      throw new Error('模拟磁盘满');
    });
    const r = store.save(saveReq('断了'));
    expect(spy).toHaveBeenCalled(); // 确认 spy 真的拦到了（不是白测一场）
    expect(r.ok).toBe(false);
    expect(r.error).toBe('实验文件夹写不进去，请检查「文档」文件夹是否可用');
    expect(fs.readdirSync(store.dirPath())).toEqual([]); // 没写成功的临时文件也不留
  });

  it('改名覆盖失败：返回错误，旧文件内容原封不动，临时文件被清理', () => {
    const store = makeStore();
    const old = { sncc: '1', project: { name: 'old' } };
    expect(store.save(saveReq('会断的', old, true)).ok).toBe(true);
    const file = path.join(store.dirPath(), '会断的.sncc.json');
    const spy = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('模拟文件被占用');
    });
    const r = store.save(saveReq('会断的', { sncc: '1', project: { name: 'new' } }, true));
    expect(spy).toHaveBeenCalled();
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(old));
    expect(fs.readdirSync(store.dirPath())).toEqual(['会断的.sncc.json']); // 只剩旧文件，没有 .tmp 残留
  });

  it('正常保存之后目录里不留任何临时文件', () => {
    const store = makeStore();
    for (const name of ['甲', '乙', '丙']) expect(store.save(saveReq(name)).ok).toBe(true);
    expect(fs.readdirSync(store.dirPath()).filter((f) => f.includes('.tmp'))).toEqual([]);
  });
});

/* ---------------- 列表 ---------------- */

describe('列表', () => {
  it('只认 .sncc.json 的普通文件，按修改时间新的在前', () => {
    const store = makeStore();
    for (const name of ['第一', '第二', '第三']) expect(store.save(saveReq(name)).ok).toBe(true);
    const dir = store.dirPath();
    // 保存顺序和改动时间不一定拉开差距（文件系统时间精度不一），手动指定时间再验排序
    fs.utimesSync(path.join(dir, '第一.sncc.json'), new Date(1000), new Date(1000));
    fs.utimesSync(path.join(dir, '第二.sncc.json'), new Date(2000), new Date(2000));
    fs.utimesSync(path.join(dir, '第三.sncc.json'), new Date(3000), new Date(3000));
    // 干扰项：别的扩展名、临时文件、同名文件夹
    fs.writeFileSync(path.join(dir, '笔记.txt'), 'x');
    fs.writeFileSync(path.join(dir, '第三.sncc.json.tmp-1-2.tmp'), 'x');
    fs.mkdirSync(path.join(dir, '冒牌.sncc.json'));
    const r = store.list();
    expect(r.error).toBeUndefined();
    expect(r.dir).toBe(dir);
    expect(r.projects.map((p) => p.name)).toEqual(['第三', '第二', '第一']);
    expect(r.projects[0].savedAt).toBe(3000);
    expect(r.projects[0].size).toBe(fs.statSync(path.join(dir, '第三.sncc.json')).size);
  });

  it('目录不存在：当空的列表，不报错', () => {
    const missing = path.join(makeDir(), '还没有');
    const store = createProjectsStore({ dir: missing, reveal: () => {} });
    const r = store.list();
    expect(r.projects).toEqual([]);
    expect(r.error).toBeUndefined();
    expect(r.dir).toBe(path.resolve(missing));
  });

  it('目录存在但读不了：返回一句中文 error，不抛异常', () => {
    const file = path.join(makeDir(), '这是个文件不是文件夹');
    fs.writeFileSync(file, 'x');
    const store = createProjectsStore({ dir: file, reveal: () => {} });
    const r = store.list();
    expect(r.projects).toEqual([]);
    expect(typeof r.error).toBe('string');
    expect(r.error!.length).toBeGreaterThan(0);
  });

  it('最多返回 200 个', () => {
    const dir = makeDir();
    const store = createProjectsStore({ dir, reveal: () => {} });
    for (let i = 0; i < 205; i++) {
      fs.writeFileSync(path.join(dir, `实验${i}.sncc.json`), JSON.stringify(PROJECT));
    }
    expect(store.list().projects).toHaveLength(200);
  });
});

/* ---------------- 打开 ---------------- */

describe('打开', () => {
  it('打开成功：content 是文件里的完整对象', () => {
    const store = makeStore();
    expect(store.save(saveReq('我的实验')).ok).toBe(true);
    const r = store.open('我的实验');
    expect(r.ok).toBe(true);
    expect(r.content).toEqual(PROJECT);
  });

  it('三种失败：不存在 / JSON 坏了 / 形状不对，都是中文 error', () => {
    const store = makeStore();
    expect(store.open('没有的')).toEqual({ ok: false, error: '没有找到这个实验' });

    const dir = store.dirPath();
    fs.writeFileSync(path.join(dir, '坏的.sncc.json'), '{ 这不是JSON');
    expect(store.open('坏的').ok).toBe(false);
    expect(store.open('坏的').error).toContain('坏');

    fs.writeFileSync(path.join(dir, '外人.sncc.json'), JSON.stringify({ app: '别的软件', data: 1 }));
    expect(store.open('外人').error).toBe('这个文件不是芯工坊的实验文件');
    fs.writeFileSync(path.join(dir, '数组.sncc.json'), JSON.stringify([1, 2]));
    expect(store.open('数组').error).toBe('这个文件不是芯工坊的实验文件');
    fs.writeFileSync(path.join(dir, '空壳.sncc.json'), JSON.stringify({ sncc: '1' }));
    expect(store.open('空壳').error).toBe('这个文件不是芯工坊的实验文件');

    expect(store.open('').error).toBe('实验名不能为空');
    // '../没有的' 清洗成 '.._没有的'，文件夹里没有这个文件 → 当没找到，绝不是越界去读别的地方
    expect(store.open('../没有的').error).toBe('没有找到这个实验');
  });
});

/* ---------------- 删除 ---------------- */

describe('删除', () => {
  it('删除成功后文件没了；再删一次报没有找到', () => {
    const store = makeStore();
    expect(store.save(saveReq('要删的')).ok).toBe(true);
    const file = path.join(store.dirPath(), '要删的.sncc.json');
    expect(fs.existsSync(file)).toBe(true);
    expect(store.remove('要删的')).toEqual({ ok: true });
    expect(fs.existsSync(file)).toBe(false);
    expect(store.remove('要删的')).toEqual({ ok: false, error: '没有找到这个实验' });
  });

  it('删不存在的和空名字都是中文 error，不抛异常', () => {
    const store = makeStore();
    expect(store.remove('从来没有')).toEqual({ ok: false, error: '没有找到这个实验' });
    expect(store.remove('..')).toEqual({ ok: false, error: '实验名不能为空' });
    expect(store.remove('')).toEqual({ ok: false, error: '实验名不能为空' });
  });
});

/* ---------------- reveal（资源管理器） ---------------- */

describe('在资源管理器里显示', () => {
  it('给了名字：注入的实现收到完整文件路径；不给名字或名字非法：收到 null（开文件夹）', () => {
    const dir = makeDir();
    const calls: Array<string | null> = [];
    const store = createProjectsStore({ dir, reveal: (t) => calls.push(t) });
    expect(store.reveal('流水灯')).toEqual({ ok: true });
    expect(store.reveal()).toEqual({ ok: true });
    expect(store.reveal('')).toEqual({ ok: true });
    expect(calls).toEqual([path.join(dir, '流水灯.sncc.json'), null, null]);
  });

  it('注入的实现抛异常：转成 ok=false 的中文 error', () => {
    const store = createProjectsStore({ dir: makeDir(), reveal: () => { throw new Error('炸了'); } });
    const r = store.reveal('x');
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });
});

/* ---------------- 目录与单例 ---------------- */

describe('目录与单例', () => {
  it('dirPath 返回注入的目录；单例的目录是懒解析的默认目录（只读，不碰它）', () => {
    const dir = makeDir();
    expect(createProjectsStore({ dir, reveal: () => {} }).dirPath()).toBe(path.resolve(dir));
    // 单例在模块加载时不能碰文件系统：这里只验证它能给出路径（真身是 文档\SNCC\实验）
    expect(projects.dirPath()).toBe(resolveDefaultProjectsDir());
    expect(path.isAbsolute(projects.dirPath())).toBe(true);
  });
});
