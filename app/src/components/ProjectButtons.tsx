/**
 * 顶栏里的「打开 / 保存」。实验平时直接存在「文档\芯工坊\实验」文件夹里（清浏览器缓存、换窗口都不丢）。
 * - 保存：这个实验以前存过、名字没改 → 直接覆盖那一份；没存过 → 弹“保存实验”对话框起名（同名会问要不要覆盖）；
 *   改了名字 → 先问一声「会另存成一份新的，原来的还在列表里」（Q33），再弹起名对话框。
 * - 打开：弹“打开实验”对话框（列表、删除、打开文件夹），里面还有“从文件导入…”。
 * - “导出成文件…”在保存对话框里：拿到别的电脑、交作业用。
 * 换掉现在这份实验（打开别的、从文件导入）之前都先问一声有没有没保存的改动（actions.ts 的 confirmReplace）。
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { confirmReplace, importProjectFile, openProjectContent, saveProjectFile, setProject } from '../actions';
import { saveProjectToDisk } from '../api';
import { ProjectDialog } from '../projects';
import { appStore, askConfirm, notify, setProjectFile, useApp } from '../store';
import { isProjectDirty, setSavedProject } from '../projectSaved';
import './projectButtons.css';

const wrap = (): unknown => ({ sncc: '1', project: appStore.get().project });

/** 顶栏的保存按钮现在会做什么（Ctrl+S 从页面任何地方调它）。按钮没挂上的时候是空的 */
let saveRef: (() => void) | null = null;

/** Ctrl+S：和点顶栏的「保存」一样 */
export function requestSave(): void {
  saveRef?.();
}

export function ProjectButtons() {
  const name = useApp((s) => s.project.name);
  const file = useApp((s) => s.projectFile);
  const dirty = useApp(isProjectDirty);
  const [dialog, setDialog] = useState<'open' | 'save' | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = async () => {
    // 没存过，或者存过但改了名字：让它重新起名（对话框里会处理同名）
    const target = file && file.name === name.trim() ? file : null;
    if (!target) {
      // 存过但改了名 = 点保存会「另存成一份新的」：先说清楚，免得学生以为旧文件被改掉了、
      // 或者以为改名丢了一份（Q33）。没存过的（file 为空）不用问，本来就是第一次起名
      if (file) {
        const oldName = file.name;
        const newName = name.trim() || '我的实验';
        const go = await askConfirm({
          title: '会另存成一份新的实验',
          body: `实验改了名（${oldName} → ${newName}）。点「继续」会另存成一份新文件（${newName}.sncc.json），原来的 ${oldName}.sncc.json 还在「打开」列表里，不会被改动。旧的那份不要了，就在「打开」窗口里选中它删掉。`,
          okText: '继续，另存一份新的',
          cancelText: '回去不改名',
        });
        if (!go) return;
      }
      setDialog('save');
      return;
    }
    if (!dirty) {
      // 刚存过又按 Ctrl+S：不用再写一遍文件，说一声就好（不说的话学生会以为没反应）
      notify('info', '没有新的改动要保存');
      return;
    }
    setBusy(true);
    try {
      const r = await saveProjectToDisk({ name: target.name, project: wrap(), overwrite: true });
      if (!r.ok) {
        notify('error', r.error ?? '没保存成功，请再试一次');
        return;
      }
      setSavedProject(appStore.get().project);
      setProjectFile({ name: r.name ?? target.name, savedAt: r.savedAt ?? Date.now() });
      notify('info', `已保存到「文档\\芯工坊\\实验\\${r.name ?? target.name}.sncc.json」`);
    } catch {
      notify('error', '没保存成功：连不上本机服务。看看任务栏有没有黑色的窗口被关掉了');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    saveRef = () => void save();
    return () => {
      saveRef = null;
    };
  });

  return (
    <div className="pb-wrap">
      <button className="btn sm" onClick={() => setDialog('open')} title="打开保存在「文档\芯工坊\实验」里的实验">
        打开
      </button>
      <button
        className={`btn sm pb-save${dirty ? ' dirty' : ''}`}
        onClick={() => void save()}
        disabled={busy}
        title={dirty ? '有还没保存的改动。保存到「文档\\芯工坊\\实验」' : '保存到「文档\\芯工坊\\实验」文件夹'}
      >
        {busy ? '保存中…' : '保存'}
        {dirty && <i className="pb-dot" aria-label="有未保存的改动" />}
      </button>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".json,.sncc.json"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importProjectFile(f);
          e.target.value = '';
        }}
      />
      {dialog &&
        // 对话框不能留在顶栏里面：面板带 backdrop-filter（毛玻璃），固定定位的浮层放进去会被关在顶栏那一小条里，
        // 上半截跑到屏幕外。所以挂到页面根节点上。
        createPortal(
          <ProjectDialog
            mode={dialog}
            currentName={name.trim() || '我的实验'}
            project={wrap()}
            onOpened={async (n, content) => {
              // 选“回去保存”的话把这个对话框也收起来，让学生直接去点保存
              if (!(await confirmReplace())) {
                setDialog(null);
                return;
              }
              const r = openProjectContent(content);
              if ('error' in r) {
                notify('error', `打开失败：${r.error}`);
                return;
              }
              setSavedProject(appStore.get().project);
              // 以后点“保存”直接覆盖这一个（保存时间只是给别处显示用的，这里不必再去问服务端）
              setProjectFile({ name: n, savedAt: Date.now() });
              setDialog(null);
              notify('info', `打开了实验「${r.name}」`);
            }}
            onSaved={(n, savedAt) => {
              // 文件里的工程名和文件名保持一致：改名后按新名字再存一次（刚存的内容只差一个名字）
              const renamed = { ...appStore.get().project, name: n };
              setProject({ name: n });
              // 记下现在这一份当基线（内容比），之后的改动才算“没保存”
              setSavedProject(appStore.get().project);
              void saveProjectToDisk({ name: n, project: { sncc: '1', project: renamed }, overwrite: true }).catch(() => undefined);
              setProjectFile({ name: n, savedAt });
              setDialog(null);
              notify('info', `已保存到「文档\\芯工坊\\实验\\${n}.sncc.json」`);
            }}
            onDeleted={(n) => {
              // 删掉的正是现在开着的这份实验在文件夹里的那一份：不能继续当它“已经存过”，
              // 否则顶栏不提示、点保存还会悄悄把文件重新建出来。之后点保存重新起名（默认还是这个名字）。
              if (file?.name === n) {
                setSavedProject(null);
                setProjectFile(null);
              }
            }}
            onClose={() => setDialog(null)}
            onImportFile={() => fileRef.current?.click()}
            onExportFile={saveProjectFile}
          />,
          document.body,
        )}
    </div>
  );
}
