/**
 * 界面 ↔ 本机服务的更新接口。服务只在本机 127.0.0.1 上；真正的检查和下载都在服务那头做
 * （界面直接 fetch 外面的清单地址会被 CORS 拦，而且断网失败要在服务里静默）。
 */

export interface AvailableUpdate {
  version: string;
  releasedAt?: string;
  notes: string[];
  minFrom?: string;
  minFromBlocked: boolean;
  from: 'net' | 'local';
  url?: string;
  bytes?: number;
  sha256?: string;
  localPath?: string;
}

export interface UpdateStatus {
  current: string;
  autoCheck: boolean;
  busy: boolean;
  phase: 'idle' | 'checking' | 'downloading' | 'staging';
  error: string | null;
  available: AvailableUpdate | null;
  readyVersion: string | null;
  readyNotes: string[];
  progress: { loaded: number; total: number } | null;
  justUpdated: string | null;
  lastFailure: string | null;
  sources: Array<{ name: string; url: string }>;
  checkedAt: number | null;
}

interface StatusReply {
  ok: boolean;
  error?: string;
  status: UpdateStatus;
}

async function post<T extends StatusReply>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
  return (await r.json()) as T;
}

export async function fetchUpdateStatus(): Promise<UpdateStatus> {
  const r = await fetch('/api/update/status');
  if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
  const j = (await r.json()) as StatusReply;
  return j.status;
}

/** 手动检查一次（网络源 + U 盘）。网络失败在服务里静默：回来时 available 还是 null 就当没有新版 */
export async function checkUpdateNow(): Promise<UpdateStatus> {
  return (await post<StatusReply>('/api/update/check', {})).status;
}

/** 把「有新版」变成「已准备好」（网络源会下载，本地文件直接暂存） */
export async function prepareUpdate(): Promise<UpdateStatus> {
  return (await post<StatusReply>('/api/update/prepare', {})).status;
}

/** 重启并更新：服务启动应用脚本然后自己退出；界面随后关窗口（见 updateStore.applyNow） */
export async function applyUpdate(): Promise<UpdateStatus> {
  return (await post<StatusReply>('/api/update/apply', {})).status;
}

export async function setAutoCheck(on: boolean): Promise<UpdateStatus> {
  return (await post<StatusReply>('/api/update/settings', { autoCheck: on })).status;
}

/**
 * 把拖进来 / 选出来的 zip 交给服务（请求体就是 zip 的字节）。服务校验 + 暂存，回新的状态。
 * 一般更新包 2MB 左右，走本机回环，一瞬间的事。
 */
export async function installUpdateFile(file: File): Promise<UpdateStatus> {
  const r = await fetch('/api/update/install-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
  });
  if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
  const j = (await r.json()) as StatusReply;
  if (!j.ok) throw new Error(j.error || '这个包装不上');
  return j.status;
}
