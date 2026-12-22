/**
 * 学情报告导出的 CSV（纯逻辑，测试直接测）。
 * 行结尾 CRLF；下载前在界面那头加 UTF-8 BOM（\uFEFF），Excel 双击打开直接是中文。
 * 两张表：按学生一张、按题目一张，各下一个文件。
 */
import { rateOf, type MergedStudent, type QuestionStat } from './model';

/** 一个格子：带逗号 / 引号 / 换行的用引号包起来，里面的引号翻倍（Excel / 常规 CSV 都认这个写法） */
export function csvCell(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 一行：格子用逗号连，行结尾 CRLF */
export function csvRow(cells: (string | number)[]): string {
  return `${cells.map(csvCell).join(',')}\r\n`;
}

/** 答对率显示成整数百分数（四舍五入）；没人答过是空串 */
export function rateText(rate: number | null): string {
  return rate === null ? '' : `${Math.round(rate * 100)}%`;
}

/** 时间显示成 YYYY-MM-DD HH:mm（本机时区）；没有时间是空串 */
export function timeText(at: number | null): string {
  if (at === null || at <= 0) return '';
  const d = new Date(at);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const STUDENT_HEAD = ['姓名', '班级', '做题数', '答对数', '答对率', '连对天数', '用软件天数', '跑过的例程数', '编译成功', '编译失败', '运行次数', '烧录次数', '烧录成功', '游戏局数', '交作业次数', '最后一次交作业', '记录份数'];

/** 按学生的一张表：一行一个学生。老师平时成绩就看这一张 */
export function buildStudentCsv(students: MergedStudent[]): string {
  const lines = [csvRow(STUDENT_HEAD)];
  for (const s of students) {
    const games = Object.values(s.stats.games).reduce((n, g) => n + g.played, 0);
    lines.push(
      csvRow([
        s.student,
        s.className,
        s.stats.quizDone,
        s.stats.quizOk,
        rateText(rateOf(s.stats.quizOk, s.stats.quizDone)),
        s.stats.streakDays,
        s.stats.activeDays,
        s.stats.examplesRun.length,
        s.stats.buildOk,
        s.stats.buildFail,
        s.stats.runCount,
        s.stats.flashCount,
        s.flashOkKnown ? s.stats.flashOk : '', // 老作业文件没带成功数：留空，别装成 0
        games,
        s.homeworkCount,
        timeText(s.lastHomeworkAt),
        s.fileCount,
      ]),
    );
  }
  return lines.join('');
}

const QUESTION_HEAD = ['题号', '题干', '答过人数', '答题次数', '答对次数', '答对率'];

/** 按题目的一张表：从全班答对率最低的排起，一眼看出哪道题大家都不会 */
export function buildQuestionCsv(stats: QuestionStat[], stemOf: (id: string) => string): string {
  const lines = [csvRow(QUESTION_HEAD)];
  for (const q of stats) {
    lines.push(csvRow([q.id, stemOf(q.id), q.students, q.attempts, q.okCount, rateText(q.rate)]));
  }
  return lines.join('');
}
