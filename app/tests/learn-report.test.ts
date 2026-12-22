/**
 * 学情报告的纯逻辑测试：解析两种文件、按学生合并、每题统计、答对率除零、CSV 转义。
 * （界面在 LearnReportPanel.tsx，按规矩不走这套，由无头截图验。）
 */
import { describe, expect, it } from 'vitest';
import { buildReport, mergeEntries, parseReportFile, questionStats, rateOf, studentKey, type ParseResult, type ReportEntry } from '../src/report/model';
import { buildQuestionCsv, buildStudentCsv, csvCell, csvRow, rateText, timeText } from '../src/report/csv';

/** 造一份空 stats（测试里缺的字段全补零） */
function stats(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    activeDays: 0,
    firstAt: null,
    lastAt: null,
    quizDone: 0,
    quizOk: 0,
    quizOkIds: [],
    todayOk: false,
    streakDays: 0,
    buildOk: 0,
    buildFail: 0,
    runCount: 0,
    examplesRun: [],
    flashCount: 0,
    flashOk: 0,
    lastFlashAt: null,
    games: {},
    tasksSubmitted: [],
    ...extra,
  };
}

/** 造一份 .snccreport.json 的内容 */
function reportJson(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ kind: 'sncc-report', version: 1, student: '张三', className: '单片机 1 班', exportedAt: 1000, stats: stats(), quizDetail: [], flashLog: [], gameLog: [], tasksSubmitted: [], ...extra });
}

/** 造一份 .sncchomework.json 的内容 */
function homeworkJson(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ kind: 'sncc-homework', version: 1, taskId: 't-1', taskTitle: '作业一', student: '张三', className: '单片机 1 班', submittedAt: 2000, summary: {}, ...extra });
}

/** 解析必须成功（失败了直接让测试挂掉，说清原因） */
function ok(r: ParseResult): ReportEntry {
  if (!r.ok) throw new Error('测试里解析失败了：' + r.error);
  return r.entry;
}

/** 快捷：解析 → 合并成 MergedStudent 列表 */
function mergeOf(entries: ReportEntry[]) {
  return mergeEntries(entries);
}

describe('解析', () => {
  it('.snccreport.json：基本信息、明细、stats 都读进来', () => {
    const e = ok(
      parseReportFile(
        reportJson({
          stats: stats({ quizDone: 5, quizOk: 3, streakDays: 2, flashCount: 4, flashOk: 1, buildOk: 7, buildFail: 2, runCount: 9, activeDays: 6, examplesRun: ['led-blink', 'uart'] }),
          examplesRun: ['led-blink'],
          quizDetail: [
            { id: 'kou01', ok: true, at: 100 },
            { id: 'kou02', ok: false, at: 200 },
          ],
          flashLog: [{ at: 300, ok: true }],
          gameLog: [{ at: 400, id: 'draw-guess', result: 'win', score: 3 }],
          tasksSubmitted: ['t-01'],
        }),
        '张三.snccreport.json',
      ),
    );
    expect(e.sourceKind).toBe('report');
    expect(e.student).toBe('张三');
    expect(e.className).toBe('单片机 1 班');
    expect(e.at).toBe(1000);
    expect(e.stats.quizDone).toBe(5);
    expect(e.stats.examplesRun).toEqual(['led-blink', 'uart']);
    expect(e.quizDetail).toEqual([
      { id: 'kou01', ok: true, at: 100 },
      { id: 'kou02', ok: false, at: 200 },
    ]);
    expect(e.flashLog).toEqual([{ at: 300, ok: true }]);
    expect(e.gameLog).toEqual([{ at: 400, id: 'draw-guess', result: 'win', score: 3 }]);
    expect(e.homework).toBeNull();
    expect(e.project).toBeNull();
  });

  it('.sncchomework.json：归一化成同一种形态，project 留着给「打开看看」', () => {
    const project = { name: '流水灯', source: 'void main(){}', circuit: { version: 1, parts: [], wires: [] } };
    const e = ok(
      parseReportFile(
        homeworkJson({
          taskId: 't-20261217-01',
          taskTitle: '把流水灯改成呼吸灯',
          student: '李四',
          className: '单片机 2 班',
          submittedAt: 2000,
          project,
          note: '老师看看',
          summary: { quizOk: 3, quizDone: 5, flashCount: 1, runCount: 7, examplesRun: ['led-blink'] },
          quizDetail: [
            { id: 'kou01', ok: true, at: 100 },
            { id: 'kou02', ok: false, at: 200 },
          ],
        }),
        '李四.sncchomework.json',
      ),
    );
    expect(e.sourceKind).toBe('homework');
    expect(e.student).toBe('李四');
    expect(e.at).toBe(2000);
    expect(e.homework?.taskId).toBe('t-20261217-01');
    expect(e.homework?.note).toBe('老师看看');
    expect(e.project).toEqual(project);
    // 摘要和明细对一遍：哪个大信哪个（明细 2 题对 1，摘要 5 题对 3）
    expect(e.stats.quizDone).toBe(5);
    expect(e.stats.quizOk).toBe(3);
    expect(e.stats.flashCount).toBe(1);
    expect(e.stats.runCount).toBe(7);
    expect(e.stats.examplesRun).toEqual(['led-blink']);
    expect(e.stats.tasksSubmitted).toEqual(['t-20261217-01']);
  });

  it('坏文件：说明人话，别抛错', () => {
    expect(parseReportFile('不是 JSON', 'a.json').ok).toBe(false);
    expect(parseReportFile('[]', 'a.json').ok).toBe(false);
    const unknown = parseReportFile(JSON.stringify({ hello: 1 }), 'a.json');
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain('不是学习记录');
    const noName = parseReportFile(JSON.stringify({ kind: 'sncc-homework', taskId: 't1' }), 'a.json');
    expect(noName.ok).toBe(false);
    if (!noName.ok) expect(noName.error).toContain('姓名');
    // 明细里的坏条目悄悄跳过，文件本身还是好的
    const r = ok(parseReportFile(reportJson({ quizDetail: [{ id: 'q1', ok: true, at: 1 }, 'x', null, { ok: true }, { id: '', ok: false, at: 2 }, { id: 'q2', ok: false, at: 3 }] }), 'a.json'));
    expect(r.quizDetail).toEqual([
      { id: 'q1', ok: true, at: 1 },
      { id: 'q2', ok: false, at: 3 },
    ]);
  });

  it('构造出来的报告自己能读回来（导出 → 老师导入，闭环）', () => {
    const file = buildReport(
      [
        { t: 'quiz', id: 'kou01', ok: true, at: 100 },
        { t: 'flash', at: 200, ok: true },
        { t: 'flash', at: 300, ok: false },
        { t: 'game', at: 400, id: 'draw-guess', result: 'win', score: 8 },
        { t: 'app-open', at: 50 },
      ],
      stats({ quizDone: 1, quizOk: 1, flashCount: 2, flashOk: 1, examplesRun: ['led-blink'], tasksSubmitted: ['t-9'] }) as never,
      '王五',
      '单片机 3 班',
      5000,
    );
    const e = ok(parseReportFile(JSON.stringify(file), '王五.snccreport.json'));
    expect(e.student).toBe('王五');
    expect(e.stats.flashCount).toBe(2);
    expect(e.quizDetail).toEqual([{ id: 'kou01', ok: true, at: 100 }]);
    expect(e.flashLog).toEqual([
      { at: 200, ok: true },
      { at: 300, ok: false },
    ]);
    expect(e.gameLog).toEqual([{ at: 400, id: 'draw-guess', result: 'win', score: 8 }]);
    expect(e.stats.tasksSubmitted).toEqual(['t-9']);
  });
});

describe('按学生合并', () => {
  it('同一个学生交两份：明细并集去重不翻倍，没有明细的数字取最大', () => {
    const first = ok(
      parseReportFile(
        reportJson({
          exportedAt: 1000,
          stats: stats({ quizDone: 3, quizOk: 2, buildOk: 5, buildFail: 1, runCount: 6, activeDays: 3, streakDays: 2, flashCount: 2, flashOk: 1 }),
          quizDetail: [
            { id: 'q1', ok: true, at: 10 },
            { id: 'q2', ok: true, at: 20 },
            { id: 'q3', ok: false, at: 30 },
          ],
          flashLog: [
            { at: 40, ok: true },
            { at: 50, ok: false },
          ],
          gameLog: [{ at: 60, id: 'draw-guess', result: 'lose', score: 2 }],
        }),
        'a.json',
      ),
    );
    const second = ok(
      parseReportFile(
        reportJson({
          exportedAt: 2000,
          stats: stats({ quizDone: 5, quizOk: 4, buildOk: 8, buildFail: 2, runCount: 9, activeDays: 5, streakDays: 3, flashCount: 3, flashOk: 2 }),
          // 前三条和第一份重复（同一份记录导出两次），只多了 q4、q5
          quizDetail: [
            { id: 'q1', ok: true, at: 10 },
            { id: 'q2', ok: true, at: 20 },
            { id: 'q3', ok: false, at: 30 },
            { id: 'q4', ok: true, at: 70 },
            { id: 'q5', ok: true, at: 80 },
          ],
          flashLog: [
            { at: 40, ok: true },
            { at: 50, ok: false },
            { at: 90, ok: true },
          ],
          gameLog: [
            { at: 60, id: 'draw-guess', result: 'lose', score: 2 },
            { at: 100, id: 'draw-guess', result: 'win', score: 9 },
          ],
        }),
        'b.json',
      ),
    );
    const [merged] = mergeOf([first, second]);
    expect(merged.fileCount).toBe(2);
    expect(merged.quizDetail).toHaveLength(5); // 并集去重，不是 10
    expect(merged.stats.quizDone).toBe(5);
    expect(merged.stats.quizOk).toBe(4);
    expect(merged.flashLog).toHaveLength(3);
    expect(merged.stats.flashCount).toBe(3);
    expect(merged.stats.flashOk).toBe(2);
    expect(merged.gameLog).toHaveLength(2);
    expect(merged.stats.games['draw-guess']).toEqual({ played: 2, win: 1, best: 9 });
    // 没有明细可对账的：取两份里的最大值
    expect(merged.stats.buildOk).toBe(8);
    expect(merged.stats.buildFail).toBe(2);
    expect(merged.stats.runCount).toBe(9);
    expect(merged.stats.activeDays).toBe(5);
    expect(merged.stats.streakDays).toBe(3);
  });

  it('不同学生分开、不同班级同名分开；作业份数按任务编号去重', () => {
    const zhang = ok(parseReportFile(reportJson({ exportedAt: 1000 }), 'a.json'));
    const zhang2 = ok(parseReportFile(reportJson({ exportedAt: 2000 }), 'b.json'));
    const otherClass = ok(parseReportFile(reportJson({ className: '单片机 2 班' }), 'c.json'));
    const hw1 = ok(parseReportFile(homeworkJson({ submittedAt: 3000, project: { source: '', circuit: { parts: [], wires: [] } } }), 'd.json'));
    const hw2 = ok(parseReportFile(homeworkJson({ submittedAt: 4000 }), 'e.json'));
    const merged = mergeEntries([hw2, otherClass, hw1, zhang2, zhang]);
    expect(merged).toHaveLength(2); // 张三（1 班）+ 张三（2 班）
    const z = merged.find((m) => m.className === '单片机 1 班')!;
    expect(z.entries).toHaveLength(4);
    expect(z.homeworkCount).toBe(1); // 同一个任务交两次算一次
    expect(z.lastHomeworkAt).toBe(4000);
    expect(z.projects).toHaveLength(1); // 只有第一份作业带了工程
    expect(z.fileCount).toBe(4);
    expect(merged.find((m) => m.className === '单片机 2 班')).toBeTruthy();
  });

  it('键：班级或姓名为空也不串行', () => {
    expect(studentKey('', '张三')).not.toBe(studentKey('单片机 1 班', '张三'));
    expect(studentKey('', '张三')).toBe(studentKey('', '张三'));
  });
});

describe('答对率', () => {
  it('分母是 0 回 null，不除零；正常是 0~1', () => {
    expect(rateOf(0, 0)).toBeNull();
    expect(rateOf(3, 0)).toBeNull();
    expect(rateOf(3, 4)).toBe(0.75);
    expect(rateOf(0, 10)).toBe(0);
    expect(rateText(null)).toBe('');
    expect(rateText(0.75)).toBe('75%');
    expect(rateText(0.754)).toBe('75%');
  });
});

describe('每题统计', () => {
  /** 用报告文件造学生（走真的解析，不用手工拼 MergedStudent） */
  const student = (name: string, quiz: Array<{ id: string; ok: boolean; at: number }>) =>
    ok(parseReportFile(reportJson({ student: name, quizDetail: quiz }), `${name}.json`));

  it('人数按学生数（不是按答题次数），答对率按次数，从低到高排', () => {
    const students = mergeOf([
      student('甲', [
        { id: 'easy', ok: true, at: 1 },
        { id: 'hard', ok: false, at: 2 },
      ]),
      student('乙', [
        { id: 'hard', ok: false, at: 3 },
        { id: 'hard', ok: false, at: 4 }, // 同一个学生答两次 hard
      ]),
      student('丙', [{ id: 'hard', ok: true, at: 5 }]),
    ]);
    const stats = questionStats(students);
    // hard：4 次答题答对 1 次（25%）排最前；easy：1 次答对（100%）排后面；没人答过的题不出现
    expect(stats.map((q) => q.id)).toEqual(['hard', 'easy']);
    expect(stats[0]).toEqual({ id: 'hard', students: 3, attempts: 4, okCount: 1, rate: 0.25 });
    expect(stats[1]).toEqual({ id: 'easy', students: 1, attempts: 1, okCount: 1, rate: 1 });
  });

  it('答对率并列时答题次数多的在前，再按题号', () => {
    const students = mergeOf([
      student('甲', [
        { id: 'b', ok: true, at: 1 },
        { id: 'b', ok: true, at: 2 },
        { id: 'c', ok: true, at: 3 },
      ]),
      student('乙', [{ id: 'a', ok: true, at: 4 }]),
    ]);
    expect(questionStats(students).map((q) => q.id)).toEqual(['b', 'a', 'c']);
  });

  it('没有人答过的题不进列表', () => {
    const students = mergeOf([student('甲', [{ id: 'only', ok: false, at: 1 }])]);
    expect(questionStats(students).map((q) => q.id)).toEqual(['only']);
    expect(questionStats(mergeOf([student('甲', [])])).map((q) => q.id)).toEqual([]);
  });
});

describe('CSV', () => {
  it('逗号、引号、换行都转义对', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('他说"你好"')).toBe('"他说""你好"""');
    expect(csvCell('第一行\n第二行')).toBe('"第一行\n第二行"');
    expect(csvCell(42)).toBe('42');
    expect(csvRow(['a', 'b,b', 'c"'])).toBe('a,"b,b","c"""\r\n');
  });

  it('按学生的表：表头中文、一行一个学生、各列对得上', () => {
    const zhang = ok(
      parseReportFile(
        reportJson({
          stats: stats({ quizDone: 8, quizOk: 6, streakDays: 3, activeDays: 5, buildOk: 10, buildFail: 2, runCount: 12, flashCount: 3, flashOk: 2, examplesRun: ['led-blink', 'uart'], games: { draw: { played: 4, win: 2, best: 9 } } }),
        }),
        'a.json',
      ),
    );
    const hw = ok(parseReportFile(homeworkJson({ submittedAt: 1730000000000 }), 'b.json'));
    const csv = buildStudentCsv(mergeOf([zhang, hw]));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('姓名,班级,做题数,答对数,答对率,连对天数,用软件天数,跑过的例程数,编译成功,编译失败,运行次数,烧录次数,烧录成功,游戏局数,交作业次数,最后一次交作业,记录份数');
    // 时间那格按本机时区算，测试里用同样的办法算出期望值（只验格式和数值，不验时区）
    const d = new Date(1730000000000);
    const p = (n: number): string => String(n).padStart(2, '0');
    const expectTime = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    expect(lines[1]).toBe(`张三,单片机 1 班,8,6,75%,3,5,2,10,2,12,3,2,4,1,${expectTime},2`);
    expect(lines[2]).toBe('');
  });

  it('按题目的表：题干用传入的函数取，题干带逗号要转义；没人答对率留空', () => {
    const csv = buildQuestionCsv(
      [
        { id: 'q1', students: 2, attempts: 3, okCount: 1, rate: 1 / 3 },
        { id: 'q,2', students: 1, attempts: 0, okCount: 0, rate: null },
      ],
      (id) => (id === 'q1' ? '一道,带逗号的题' : '未知题'),
    );
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('题号,题干,答过人数,答题次数,答对次数,答对率');
    expect(lines[1]).toBe('q1,"一道,带逗号的题",2,3,1,33%');
    expect(lines[2]).toBe('"q,2",未知题,1,0,0,');
  });

  it('时间格式和空时间', () => {
    expect(timeText(1730000000000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(timeText(null)).toBe('');
    expect(timeText(0)).toBe('');
  });
});
