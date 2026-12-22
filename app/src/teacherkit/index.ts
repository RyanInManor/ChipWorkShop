/**
 * 老师工具三「题库例程」（编号 custom-bank）对外的口。
 *
 * - openCustomExample(id)：打开一个「老师的例程」。主界面对自带例程走的是 props.onOpenExample(id)，只认自带的；
 *   老师导入的例程要开就用这里这个（主会话把它接进主界面：老师例程的卡片 / 列表项调它，用法见 summary）。
 * - 其余的读写、校验都在 ./store（轻，不拖 actions）；登记文件 app/src/home/panels/custom-bank.tsx 开机只 import store，
 *   这个文件会拖进 actions（确认对话框、换工程那一套），只在面板（懒加载）和真正要打开例程的地方用。
 */
import { loadExample } from '../actions';
import { appStore } from '../store';
import { loadCustomExamples } from './store';

export * from './store';

/**
 * 按 id 打开一个老师导入的例程，装进工作台（内部会先问一声有没有没保存的改动），开成功就切进工作台。
 * 例程的显示名同时写进工程名，工作台顶栏和「保存」看到的名字跟例程列表里一致。
 * false = 没有这个 id 的例程，或者学生选了「回去保存」。
 */
export async function openCustomExample(id: string): Promise<boolean> {
  const ex = loadCustomExamples().find((e) => e.id === id);
  if (!ex) return false;
  const ok = await loadExample(ex.name, { ...ex.project, name: ex.name });
  if (ok && appStore.get().view !== 'work') appStore.set({ view: 'work' });
  return ok;
}
