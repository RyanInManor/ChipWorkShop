/**
 * 学生自己填的名字 / 班级：全软件只有这一份。
 * 本机存储里留着两个老键——sncc.student.v1（交作业用的 { name, className }）和 sncc.report.identity.v1
 * （导出学习记录用的 { student, className }）。以前各存各的，学生得填两遍；现在读的时候互为后备、
 * 写的时候两个一起写，旧版本软件和 U 盘存档的合并规则（sync/merge.ts）都照旧能用。
 * 只存这两个字段，别的个人信息不碰。本机存储读写都 try/catch：存不下（无痕模式 / 写满）就只在这次开着的时候有用。
 */
export interface StudentIdentity {
  name: string;
  className: string;
}

const LS_TASK = 'sncc.student.v1';
const LS_REPORT = 'sncc.report.identity.v1';

function read(key: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 现在的名字 / 班级：交作业那份优先，空着就用学习记录那份（都没填回空串） */
export function loadStudentIdentity(): StudentIdentity {
  const task = read(LS_TASK);
  const report = read(LS_REPORT);
  const name = str(task.name);
  const className = str(task.className);
  return {
    name: name.trim() ? name : str(report.student),
    className: className.trim() ? className : str(report.className),
  };
}

/** 记下名字 / 班级，两个老键一起写 */
export function saveStudentIdentity(v: StudentIdentity): void {
  const pairs: Array<[string, string]> = [
    [LS_TASK, JSON.stringify({ name: v.name, className: v.className })],
    [LS_REPORT, JSON.stringify({ student: v.name, className: v.className })],
  ];
  for (const [key, value] of pairs) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // 存不下就下次再填
    }
  }
}
