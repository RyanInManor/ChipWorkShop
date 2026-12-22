/**
 * 界面 ↔ 本机服务的接口调用。服务只在本机 127.0.0.1 上，不联网。
 */
import type {
  CompileRequest,
  CompileResponse,
  FlashJobInfo,
  FlashListResponse,
  FlashRequest,
  HandoutListResponse,
  HandoutRevealResponse,
  HandoutSaveRequest,
  HandoutSaveResponse,
  HandoutTarget,
  HandoutTargets,
  HealthInfo,
  PortsResponse,
  ProjectDeleteResponse,
  ProjectListResponse,
  ProjectOpenResponse,
  ProjectSaveRequest,
  ProjectSaveResponse,
  SceneryInfo,
} from '@sncc/protocol';

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
  return (await r.json()) as T;
}

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`本机服务返回 ${r.status}`);
  return (await r.json()) as T;
}

export async function fetchHealth(): Promise<HealthInfo> {
  return get<HealthInfo>('/api/health');
}

export async function fetchPorts(): Promise<PortsResponse> {
  return get<PortsResponse>('/api/ports');
}

export async function fetchScenery(): Promise<SceneryInfo> {
  return get<SceneryInfo>('/api/scenery');
}

export async function compileSource(req: CompileRequest): Promise<CompileResponse> {
  return post<CompileResponse>('/api/compile', req);
}

export async function startFlash(req: FlashRequest): Promise<FlashJobInfo> {
  return post<FlashJobInfo>('/api/flash', req);
}

/** 烧录任务列表（按开始时间从新到旧） */
export async function fetchFlashJobs(): Promise<FlashJobInfo[]> {
  const r = await get<FlashListResponse>('/api/flash');
  return [...(r.jobs ?? [])].sort((a, b) => b.startedAt - a.startedAt);
}

export async function getFlashJob(id: string): Promise<FlashJobInfo> {
  return get<FlashJobInfo>(`/api/flash/${encodeURIComponent(id)}`);
}

export async function cancelFlash(id: string): Promise<void> {
  await post<{ cancelled: boolean }>('/api/flash/cancel', { id });
}

// ───────────── 实验文件（存在「文档\SNCC\实验」文件夹里） ─────────────

export async function fetchProjects(): Promise<ProjectListResponse> {
  return get<ProjectListResponse>('/api/projects');
}

export async function saveProjectToDisk(req: ProjectSaveRequest): Promise<ProjectSaveResponse> {
  return post<ProjectSaveResponse>('/api/projects/save', req);
}

export async function openProjectFromDisk(name: string): Promise<ProjectOpenResponse> {
  return post<ProjectOpenResponse>('/api/projects/open', { name });
}

export async function deleteProjectFromDisk(name: string): Promise<ProjectDeleteResponse> {
  return post<ProjectDeleteResponse>('/api/projects/delete', { name });
}

/** 在资源管理器里打开实验文件夹（指定名字就选中那个文件） */
export async function revealProjects(name?: string): Promise<{ ok: boolean; error?: string }> {
  return post<{ ok: boolean; error?: string }>('/api/projects/reveal', { name });
}

/** 退出 SNCC：让本机服务把自己关掉 */
export async function shutdownApp(): Promise<void> {
  await post<{ ok: boolean }>('/api/shutdown', {});
}

// ───────────── 作业文件：本机服务直接存进 U 盘 / 桌面的「芯工坊作业」文件夹 ─────────────
// 路径全由服务决定，界面只说「存到 U 盘还是桌面」。这些接口旧版服务没有（回 404）：调用处 catch 以后退回浏览器下载

/** 现在有没有插 U 盘、桌面上的「芯工坊作业」文件夹在哪 */
export async function fetchHandoutTargets(): Promise<HandoutTargets> {
  return get<HandoutTargets>('/api/handout/targets');
}

export async function saveHandoutFile(req: HandoutSaveRequest): Promise<HandoutSaveResponse> {
  return post<HandoutSaveResponse>('/api/handout/save', req);
}

/** 列出 U 盘上所有的作业 / 学习记录文件（老师收作业） */
export async function listHandoutOnUsb(): Promise<HandoutListResponse> {
  return post<HandoutListResponse>('/api/handout/list', {});
}

/** 在资源管理器里打开 U 盘 / 桌面上的「芯工坊作业」文件夹（用户点了「打开文件夹」才调） */
export async function revealHandout(target: HandoutTarget): Promise<HandoutRevealResponse> {
  return post<HandoutRevealResponse>('/api/handout/reveal', { target });
}
