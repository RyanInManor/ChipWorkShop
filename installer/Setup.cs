// 芯工坊 SNCC 安装程序（2026-12-21 加）。
//
// 老师拿到的是「芯工坊SNCC-0.4.5-安装.exe」这一个文件：双击 → 选装到哪 → 装 → 桌面出图标。
// 不用解压，不用点 bat，不要管理员（装在自己账户的 AppData 下面，注册表也只写自己的那一块）。
//
// 同一份源码编两个程序（scripts\build-installer.mjs）：
//   安装程序  身上带着完整包的 zip（payload.zip）、卸载程序（uninstall.exe）和图标
//   卸载程序  同一个文件加 /define:UNINSTALLER 编，很小，装完放在软件文件夹里叫「卸载芯工坊.exe」
// 装进去的文件和完整包 zip 里的逐字节一样：安装程序不造任何文件，只把那个 zip 的内容铺进安装文件夹。
//
// 命令行（平时用不到，给无人值守的测试和排错用）：
//   --uninstall           卸载（卸载程序不带参数也是卸载）
//   --quiet               不出窗口，只靠退出码说话：0 成功 / 1 失败 / 2 用户停下 / 3 有文件被占用
//   --dir <文件夹>        装到哪（不给就用上一次装的位置，没装过用 %LOCALAPPDATA%\Programs\芯工坊 SNCC）
//   --no-desktop-icon / --no-start-menu / --no-launch   不建桌面图标 / 不建开始菜单 / 装完不自动打开
//   --reg-test <名字>     注册表不写「应用和功能」那一条，改写到 Software\芯工坊\安装测试\<名字>（在本机试装用）
//   --shot <文件夹>       不出窗口，把每一页画成 png 存进去，然后退出（看排版用）
//   --redirect-shell-folders <文件夹>   试装用：桌面图标和开始菜单改放到这个文件夹下面的 Desktop、Programs 里，不碰真的桌面
//   --uninstall-clean <文件夹> <父进程号>   内部用：卸载程序从临时文件夹回来删掉最后剩下的那几个文件
//
// 用到的都是系统自带的 .NET Framework 4.5 以上（Win10 起就有）。语法按 C# 5 写（系统自带的 csc 只认到 5）。
// 日志：%TEMP%\芯工坊安装日志.txt / 芯工坊卸载日志.txt（每种失败都留一行，界面上只说人话）。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Program
{
#if UNINSTALLER
    private const bool UninstallerBuild = true;
#else
    private const bool UninstallerBuild = false;
#endif

    [STAThread]
    private static int Main(string[] args)
    {
        Options o = Options.Parse(args);
        if (o.CleanDir != null) return Cleaner.Run(o.CleanDir, o.ParentPid, o.KeepUserDirs);

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool uninstall = o.Uninstall || UninstallerBuild;
        Log.Start(uninstall);
        Log.Line("启动：" + Assembly.GetExecutingAssembly().Location + "  参数：" + string.Join(" ", args));
#if !UNINSTALLER
        if (o.ShotDir != null) return Shots.Save(o.ShotDir);
#endif
        Engine.ShellFolders = o.ShellFolders;
        if (o.Quiet) return Quiet.Run(o, uninstall);

        WizardForm form;
        try
        {
            form = new WizardForm(o, uninstall, null);
        }
        catch (Engine.Fail f)
        {
            // 比如 --dir 给的位置不行：说一句人话，别让它变成一个看不懂的报错框
            Log.Line("停下：" + f.Message.Replace("\n", " "));
            MessageBox.Show(f.Message, "芯工坊 SNCC", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
        catch (Exception ex)
        {
            Log.Line("出错：" + ex);
            MessageBox.Show("安装程序出了个错。\n记录在这个文件里：\n" + (Log.Path ?? "（没有日志文件）"), "芯工坊 SNCC", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        Application.Run(form);
        return form.ExitCode;
    }
}

internal sealed class Options
{
    public bool Quiet, Uninstall, NoDesktopIcon, NoStartMenu, NoLaunch, KeepUserDirs;
    public string Dir, RegTest, ShotDir, CleanDir, ShellFolders;
    public int ParentPid;

    public static Options Parse(string[] args)
    {
        Options o = new Options();
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i].ToLowerInvariant();
            if (a == "--quiet") o.Quiet = true;
            else if (a == "--uninstall") o.Uninstall = true;
            else if (a == "--no-desktop-icon") o.NoDesktopIcon = true;
            else if (a == "--no-start-menu") o.NoStartMenu = true;
            else if (a == "--no-launch") o.NoLaunch = true;
            else if (a == "--dir" && i + 1 < args.Length) o.Dir = args[++i];
            else if (a == "--reg-test" && i + 1 < args.Length) o.RegTest = args[++i];
            else if (a == "--shot" && i + 1 < args.Length) o.ShotDir = args[++i];
            else if (a == "--redirect-shell-folders" && i + 1 < args.Length) o.ShellFolders = args[++i];
            else if (a == "--uninstall-clean" && i + 2 < args.Length)
            {
                o.CleanDir = args[++i];
                int.TryParse(args[++i], out o.ParentPid);
                // 第三个参数可省：1 = 有学生自己的东西留着，只删卸载程序自己
                if (i + 1 < args.Length && args[i + 1] == "1")
                {
                    o.KeepUserDirs = true;
                    i++;
                }
            }
        }
        return o;
    }
}

/** 日志：追加写（.NET 的 AppendAllText，别的程序同时读也不丢行）。写不进去就算了，不耽误正事 */
internal static class Log
{
    private static string path;

    /** 日志文件的完整路径；还没定下来 / 定不下来是 null */
    public static string Path
    {
        get { return path; }
    }

    public static void Start(bool uninstall)
    {
        try
        {
            path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), uninstall ? "芯工坊卸载日志.txt" : "芯工坊安装日志.txt");
            Line("==== 开始  " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  版本 " + BuildInfo.Version + "  " +
                 (uninstall ? "卸载程序" : "安装程序") + " ====");
        }
        catch
        {
            path = null;
        }
    }

    public static void Line(string s)
    {
        if (path == null) return;
        try
        {
            File.AppendAllText(path, DateTime.Now.ToString("HH:mm:ss") + "  " + s + "\r\n", Encoding.UTF8);
        }
        catch
        {
            /* 日志写不进去不耽误正事 */
        }
    }
}

internal sealed class ProgressInfo
{
    public int Percent;
    public string Detail;
}

internal static class Engine
{
    public const string Product = "芯工坊 SNCC";
    public const string UninstallerName = "卸载芯工坊.exe";
    public const string MsgInUse = "有文件正在被占用。\n先把芯工坊关掉，再试一次。";
    private const string RegUninstall = @"Software\Microsoft\Windows\CurrentVersion\Uninstall";
    private const string RegKey = "SNCC";
    private const string RegTestRoot = @"Software\芯工坊\安装测试";
    private const string SongsReadme = "把音乐放这里.txt";

    /** 给人看的原因都在这类异常里；别的异常算「出了个错」，细节只进日志 */
    internal sealed class Fail : Exception
    {
        public bool InUse;

        public Fail(string message)
            : base(message)
        {
        }
    }

    internal sealed class PayloadInfo
    {
        public long Bytes;
        public int Files;
        public int MaxPath;
    }

    public static string Version
    {
        get { return BuildInfo.Version; }
    }

    public static string DefaultDir()
    {
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Product);
    }

    /** 打开装好的芯工坊（和桌面快捷方式指向的是同一个程序） */
    public static void StartApp(string dir)
    {
        ProcessStartInfo psi = new ProcessStartInfo(Path.Combine(dir, "desktop", "bin", "SNCC.exe"));
        psi.WorkingDirectory = dir;
        psi.UseShellExecute = true;
        Process.Start(psi);
    }

    /**
     * 「更改…」选了一个文件夹 → 软件装在哪：
     *   选的是盘的根（D:\ 或 D:）   → D:\芯工坊 SNCC
     *   选的就是「芯工坊 SNCC」     → 用它
     *   别的                        → 在它里面建一个「芯工坊 SNCC」
     * ★盘的根要先认出来再拼（15:24 他选 D 盘根目录，栽过一次）：Path.GetFullPath("D:") 和 TrimEnd('\\') 都会把 D:\ 变成「D:」，
     *   Path.Combine("D:", "芯工坊 SNCC") 拼出来的是「D:芯工坊 SNCC」，在 Windows 里这是「D 盘上的一个相对位置」，不是 D:\芯工坊 SNCC。
     *   结果软件被装进了别的文件夹，桌面图标指着不存在的地方（变白、打不开）。
     */
    public static string ResolveDir(string picked)
    {
        string p = (picked ?? "").Trim();
        // 「D:」不带反斜杠要先认：Path.GetFullPath 会把它当成「D 盘上现在所在的那个文件夹」，拼到哪去说不准
        if (p.Length == 2 && p[1] == ':' && char.IsLetter(p[0])) return p.ToUpperInvariant() + "\\" + Product;
        string full;
        try
        {
            full = Path.GetFullPath(p);
        }
        catch (Exception)
        {
            throw new Fail("这个位置不行。\n换一个文件夹。");
        }
        // 盘的根（D:\）或网络共享的根（\\服务器\共享\）：要在去掉结尾反斜杠之前认，root 自己带结尾的反斜杠
        string root = Path.GetPathRoot(full) ?? "";
        if (root.Length > 0 && string.Equals(root, full, StringComparison.OrdinalIgnoreCase)) return root + Product;
        full = full.TrimEnd('\\');
        if (!IsFullyQualified(full)) throw new Fail("这个位置不行。\n换一个文件夹。");
        if (string.Equals(Path.GetFileName(full), Product, StringComparison.OrdinalIgnoreCase)) return full;
        return Path.Combine(full, Product);
    }

    /** 是不是一个写全的路径（D:\… 或 \\服务器\共享\…），不是「D:芯工坊 SNCC」这种相对位置 */
    private static bool IsFullyQualified(string p)
    {
        if (p.StartsWith(@"\\", StringComparison.Ordinal)) return p.Length > 3 && p.IndexOf('\\', 2) > 2;
        return p.Length >= 4 && p[1] == ':' && (p[2] == '\\' || p[2] == '/');
    }

    /** 测试用（--redirect-shell-folders <文件夹>）：桌面和开始菜单换到那个文件夹下面的 Desktop、Programs 里，本机试装不碰真的桌面 */
    public static string ShellFolders;

    public static string DesktopShortcut()
    {
        string desk = ShellFolders != null ? Path.Combine(ShellFolders, "Desktop") : Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        return Path.Combine(desk, Product + ".lnk");
    }

    public static string StartMenuDir()
    {
        string programs = ShellFolders != null ? Path.Combine(ShellFolders, "Programs") : Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        return Path.Combine(programs, Product);
    }

    /** 已装过的位置和版本（注册表里那一行）。没装过 / 文件夹已经不在了回 null */
    public static string FindInstalled(string regTest, out string version)
    {
        version = null;
        try
        {
            string sub = regTest != null ? RegTestRoot + "\\" + regTest : RegUninstall + "\\" + RegKey;
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(sub))
            {
                if (k == null) return null;
                string dir = k.GetValue("InstallLocation") as string;
                version = k.GetValue("DisplayVersion") as string;
                if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return null;
                return dir;
            }
        }
        catch
        {
            return null;
        }
    }

    public static void WriteInstallInfo(string dir, string regTest, long payloadBytes)
    {
        string sub = regTest != null ? RegTestRoot + "\\" + regTest : RegUninstall + "\\" + RegKey;
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(sub, RegistryKeyPermissionCheck.ReadWriteSubTree))
        {
            string exe = Path.Combine(dir, "desktop", "bin", "SNCC.exe");
            string uni = Path.Combine(dir, UninstallerName);
            k.SetValue("DisplayName", Product);
            k.SetValue("DisplayVersion", Version);
            k.SetValue("Publisher", "芯工坊");
            k.SetValue("DisplayIcon", exe + ",0");
            k.SetValue("InstallLocation", dir);
            k.SetValue("UninstallString", "\"" + uni + "\" --uninstall");
            k.SetValue("QuietUninstallString", "\"" + uni + "\" --uninstall --quiet");
            k.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
            k.SetValue("EstimatedSize", (int)(payloadBytes / 1024), RegistryValueKind.DWord);
            k.SetValue("NoModify", 1, RegistryValueKind.DWord);
            k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            k.SetValue("SystemComponent", 0, RegistryValueKind.DWord);
        }
        Log.Line("注册表写好：" + sub + "  位置 " + dir);
    }

    /** 注册表那一行删掉。只删指向这个文件夹的，别的不碰 */
    public static void RemoveInstallInfo(string dir, string regTest)
    {
        try
        {
            string sub = regTest != null ? RegTestRoot + "\\" + regTest : RegUninstall + "\\" + RegKey;
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(sub))
            {
                if (k == null) return;
                string loc = k.GetValue("InstallLocation") as string;
                if (!SameFolder(loc, dir)) return;
            }
            Registry.CurrentUser.DeleteSubKeyTree(sub, false);
            if (regTest != null)
            {
                // 试装用的那几棵空了就一起拿掉，别在注册表里留一串测试名字
                DropIfEmpty(RegTestRoot);
                DropIfEmpty(@"Software\芯工坊");
            }
            Log.Line("注册表删掉：" + sub);
        }
        catch (Exception ex)
        {
            Log.Line("注册表那一条没删掉：" + ex.Message);
        }
    }

    /** 注册表里那一项要是空的（没有子项也没有值）就删掉；不空、不存在都不动 */
    private static void DropIfEmpty(string sub)
    {
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(sub))
            {
                if (k == null || k.SubKeyCount != 0 || k.ValueCount != 0) return;
            }
            Registry.CurrentUser.DeleteSubKeyTree(sub, false);
        }
        catch
        {
            /* 删不掉就留着 */
        }
    }

    // ---------- 身上带的完整包 ----------

    private static Stream OpenPayload()
    {
        Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip");
        if (s == null) throw new Fail("这个安装包不完整，身上没带着软件的文件。\n重新下载一次。");
        return s;
    }

    /** 安装包里有多少东西：多少字节、几个文件、最长的路径 */
    public static PayloadInfo Peek()
    {
        PayloadInfo p = new PayloadInfo();
        using (Stream raw = OpenPayload())
        using (ZipArchive zip = new ZipArchive(raw, ZipArchiveMode.Read, false))
        {
            foreach (ZipArchiveEntry e in zip.Entries)
            {
                string rel = Rel(e.FullName);
                if (rel == null || e.Name == "") continue;
                p.Bytes += e.Length;
                p.Files++;
                if (rel.Length > p.MaxPath) p.MaxPath = rel.Length;
            }
        }
        return p;
    }

    /** zip 里的条目名去掉最外层的「芯工坊 SNCC/」，换成系统的分隔符。不像文件路径的回 null（不会出现，防一手） */
    private static string Rel(string full)
    {
        int slash = full.IndexOf('/');
        if (slash < 0) return null;
        string rest = full.Substring(slash + 1);
        if (rest.Length == 0) return null;
        string[] parts = rest.Split('/');
        foreach (string part in parts)
        {
            if (part.Length == 0 || part == "." || part == "..") return null;
            if (part.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return null;
        }
        return string.Join(Path.DirectorySeparatorChar.ToString(), parts);
    }

    // ---------- 「是不是同一个文件夹」：不比字面。同一个文件夹可以有几种写法（subst 的虚拟盘、映射的网络盘、联接点、大小写、结尾反斜杠），
    // 15:40 试装时卸载程序按字面比，认为「Z:\芯工坊 SNCC」和它背后的真实路径不是一个文件夹，快捷方式和注册表那一行就没摘 ----------

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern uint GetFinalPathNameByHandleW(IntPtr handle, StringBuilder path, uint size, uint flags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    /** 这个文件夹在系统眼里的真实位置；打不开就原样返回 */
    private static string RealPath(string dir)
    {
        IntPtr h = CreateFileW(dir, 0x80, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);
        if (h == new IntPtr(-1) || h == IntPtr.Zero) return dir;
        try
        {
            StringBuilder sb = new StringBuilder(1024);
            uint n = GetFinalPathNameByHandleW(h, sb, 1024, 0);
            if (n == 0 || n > 1024) return dir;
            string s = sb.ToString();
            if (s.StartsWith(@"\\?\", StringComparison.Ordinal)) s = s.Substring(4);
            return s.TrimEnd('\\');
        }
        finally
        {
            CloseHandle(h);
        }
    }

    private static bool SameFolder(string a, string b)
    {
        string x = (a ?? "").TrimEnd('\\');
        string y = (b ?? "").TrimEnd('\\');
        if (x.Length == 0 || y.Length == 0) return false;
        if (string.Equals(x, y, StringComparison.OrdinalIgnoreCase)) return true;
        return string.Equals(RealPath(x), RealPath(y), StringComparison.OrdinalIgnoreCase);
    }

    /** 这个文件（或文件夹）是不是在 dir 里面 */
    private static bool IsUnder(string fileOrDir, string dir)
    {
        string x = (fileOrDir ?? "").TrimEnd('\\');
        string d = (dir ?? "").TrimEnd('\\');
        if (x.Length == 0 || d.Length == 0) return false;
        if (x.StartsWith(d + "\\", StringComparison.OrdinalIgnoreCase)) return true;
        string real = RealPath(d) + "\\";
        return x.StartsWith(real, StringComparison.OrdinalIgnoreCase) || RealPath(x).StartsWith(real, StringComparison.OrdinalIgnoreCase);
    }

    /**
     * 芯工坊是不是正从这个文件夹里开着。两个办法一起用：
     *   1) 有进程是从这个文件夹里跑起来的（主程序、它自带的服务、编译器都算）。
     *      卸载程序自己就在这个文件夹里，把自己排除掉。
     *   2) 主程序和服务被别的程序独占着。
     * 只读打开是试不出来的（13-21 试装实测：正在运行的程序允许别人读），所以要按读写打开。
     */
    public static bool AppIsRunning(string dir)
    {
        int me;
        using (Process cur = Process.GetCurrentProcess()) me = cur.Id;
        try
        {
            foreach (Process p in Process.GetProcesses())
            {
                using (p)
                {
                    if (p.Id == me) continue;
                    string exe = null;
                    try
                    {
                        exe = p.MainModule.FileName;
                    }
                    catch
                    {
                        /* 系统进程 / 别人的进程读不到路径，跳过 */
                    }
                    if (exe != null && IsUnder(exe, dir))
                    {
                        Log.Line("有进程正从这个文件夹里跑：" + exe);
                        return true;
                    }
                }
            }
        }
        catch
        {
            /* 进程列表读不了就只靠下面这一条 */
        }
        string[] probes = { Path.Combine(dir, "desktop", "bin", "SNCC.exe"), Path.Combine(dir, "tools", "node", "node.exe") };
        foreach (string p in probes)
        {
            if (!File.Exists(p)) continue;
            try
            {
                using (new FileStream(p, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { }
            }
            catch (IOException)
            {
                Log.Line("文件被占用：" + p);
                return true;
            }
            catch (UnauthorizedAccessException)
            {
                Log.Line("文件不让动：" + p);
                return true;
            }
        }
        return false;
    }

    private static long FreeBytes(string dir)
    {
        try
        {
            DriveInfo d = new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir)));
            if (!d.IsReady) return long.MaxValue;
            return d.AvailableFreeSpace;
        }
        catch
        {
            return long.MaxValue;
        }
    }

    /**
     * 装进 dir。能看懂的失败都抛 Fail。fresh = 这个文件夹原来是空的（装失败时整个删掉还原）。
     * warning = 软件装好了，但有一样附带的东西没成（桌面图标、开始菜单、「应用和功能」那一行），给用户看的一句话；都成了是 null。
     * cancel 被叫停时抛 OperationCanceledException。
     */
    public static void Install(string dir, bool desktopIcon, bool startMenu, string regTest, CancellationToken cancel,
        IProgress<ProgressInfo> progress, out bool fresh, out string warning)
    {
        Log.Line("装到 " + dir + "  桌面图标=" + desktopIcon + "  开始菜单=" + startMenu);
        // 位置必须是写全的路径：不是的话拼出来的「D:芯工坊 SNCC」会跟着启动它的人的当前文件夹跑，装到哪都说不准（15:24 栽过）
        if (!IsFullyQualified(dir)) throw new Fail("这个位置不行。\n换一个文件夹。");
        dir = Path.GetFullPath(dir);
        Log.Line("实际位置 " + dir);
        fresh = !Directory.Exists(dir) || (Directory.GetFiles(dir).Length == 0 && Directory.GetDirectories(dir).Length == 0);
        if (AppIsRunning(dir)) throw new Fail(MsgInUse) { InUse = true };

        PayloadInfo info = Peek();
        if (dir.Length + 1 + info.MaxPath > 240)
            throw new Fail("这个位置太深了。\n点「更改」，选一个靠外的文件夹。");
        long free = FreeBytes(dir);
        long need = info.Bytes + (50L << 20);
        if (free < need)
            throw new Fail("这个盘空间不够，还差大约 " + ((need - free + 999999) / 1000000) + " MB。\n点「更改」换一个盘。");

        Directory.CreateDirectory(dir);
        int lastPercent = -1;
        int lastTick = Environment.TickCount;
        try
        {
            using (Stream raw = OpenPayload())
            using (ZipArchive zip = new ZipArchive(raw, ZipArchiveMode.Read, false))
            {
                long done = 0;
                int n = 0;
                string prefix = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
                foreach (ZipArchiveEntry e in zip.Entries)
                {
                    string rel = Rel(e.FullName);
                    if (rel == null || e.Name == "") continue;
                    cancel.ThrowIfCancellationRequested();
                    string target = Path.GetFullPath(Path.Combine(dir, rel));
                    if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    try
                    {
                        using (Stream src = e.Open())
                        using (Stream dst = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            byte[] buf = new byte[81920];
                            int r;
                            while ((r = src.Read(buf, 0, buf.Length)) > 0)
                            {
                                dst.Write(buf, 0, r);
                                done += r;
                            }
                        }
                    }
                    catch (IOException ex)
                    {
                        if (AppIsRunning(dir)) throw new Fail(MsgInUse) { InUse = true };
                        if (FreeBytes(dir) < (10L << 20)) throw new Fail("这个盘空间不够。\n清理一下，或者点「更改」换一个盘。");
                        Log.Line("写 " + rel + " 出错：" + ex.Message);
                        throw new Fail("有文件写不进去（" + Path.GetFileName(rel) + "）。\n换一个文件夹再试，原因在日志里。");
                    }
                    n++;
                    if (progress != null)
                    {
                        int pct = info.Bytes == 0 ? 100 : (int)(done * 100 / info.Bytes);
                        int tick = Environment.TickCount;
                        // 每变 1% 或者隔 150 毫秒报一次，别把界面的消息队列灌满
                        if (pct != lastPercent || tick - lastTick > 150)
                        {
                            lastPercent = pct;
                            lastTick = tick;
                            progress.Report(new ProgressInfo { Percent = pct, Detail = rel });
                        }
                    }
                }
                Log.Line("铺开 " + n + " 个文件，" + (done / 1024 / 1024) + " MB");
            }
            cancel.ThrowIfCancellationRequested();

            // 卸载程序（编安装程序时一起放进来的）落到软件文件夹里
            using (Stream u = Assembly.GetExecutingAssembly().GetManifestResourceStream("uninstall.exe"))
            {
                if (u == null) throw new Exception("身上没带着卸载程序（uninstall.exe）");
                using (FileStream f = new FileStream(Path.Combine(dir, UninstallerName), FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    u.CopyTo(f);
                }
            }
            cancel.ThrowIfCancellationRequested();

            // 下面三样（开始菜单、桌面图标、「应用和功能」那一行）哪一样没成都不算装失败：软件本身已经铺好了。
            // 记下来，装完提醒一句从哪打开。
            warning = null;
            if (startMenu)
            {
                try
                {
                    MakeStartMenu(dir);
                }
                catch (Exception ex)
                {
                    Log.Line("开始菜单没建上：" + ex.Message);
                    warning = "开始菜单里的快捷方式没建上。";
                }
            }
            if (desktopIcon)
            {
                try
                {
                    MakeShortcut(DesktopShortcut(), Path.Combine(dir, "desktop", "bin", "SNCC.exe"), dir, Product);
                }
                catch (Exception ex)
                {
                    Log.Line("桌面图标没建上：" + ex.Message);
                    warning = (warning == null ? "" : warning + "\n") + "桌面图标没建上。";
                }
            }
            try
            {
                WriteInstallInfo(dir, regTest, info.Bytes);
            }
            catch (Exception ex)
            {
                Log.Line("注册表没写上：" + ex.Message);
                warning = (warning == null ? "" : warning + "\n") + "「应用和功能」里不会有「芯工坊 SNCC」，卸载请用软件文件夹里的「卸载芯工坊.exe」。";
            }
            if (warning != null) warning += "\n软件已经装好了，从这里能打开：\n" + Path.Combine(dir, "desktop", "bin", "SNCC.exe");
            Log.Line(warning == null ? "装好了" : "装好了（有提醒：" + warning.Replace("\n", " ") + "）");
        }
        catch
        {
            if (fresh) TryDeleteDir(dir, 3);
            throw;
        }
    }

    // ---------- 快捷方式（WScript.Shell，按名字晚绑定，不用带互操作程序集）。桌面和开始菜单的位置见上面的 DesktopShortcut / StartMenuDir ----------

    private static void MakeStartMenu(string dir)
    {
        string menu = StartMenuDir();
        Directory.CreateDirectory(menu);
        MakeShortcut(Path.Combine(menu, Product + ".lnk"), Path.Combine(dir, "desktop", "bin", "SNCC.exe"), dir, Product);
        MakeShortcut(Path.Combine(menu, "卸载芯工坊.lnk"), Path.Combine(dir, UninstallerName), dir, "卸载 " + Product);
        Log.Line("开始菜单建好：" + menu);
    }

    private static void MakeShortcut(string lnkPath, string target, string workDir, string desc)
    {
        object shell = null, lnk = null;
        try
        {
            // 放快捷方式的那个文件夹平时一定在；试装时桌面换过位置，不一定在，所以先建一下
            Directory.CreateDirectory(Path.GetDirectoryName(lnkPath));
            shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
            lnk = shell.GetType().InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
            SetProp(lnk, "TargetPath", target);
            SetProp(lnk, "WorkingDirectory", workDir);
            SetProp(lnk, "IconLocation", target + ",0");
            SetProp(lnk, "Description", desc);
            lnk.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, lnk, null);
            Log.Line("快捷方式：" + lnkPath + "  →  " + target);
        }
        finally
        {
            if (lnk != null) Marshal.FinalReleaseComObject(lnk);
            if (shell != null) Marshal.FinalReleaseComObject(shell);
        }
    }

    private static void SetProp(object o, string name, object value)
    {
        o.GetType().InvokeMember(name, BindingFlags.SetProperty, null, o, new object[] { value });
    }

    /** 快捷方式指向哪儿；读不出来回 null */
    private static string ShortcutTarget(string lnkPath)
    {
        object shell = null, lnk = null;
        try
        {
            shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
            lnk = shell.GetType().InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
            return lnk.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, lnk, null) as string;
        }
        catch
        {
            return null;
        }
        finally
        {
            if (lnk != null) Marshal.FinalReleaseComObject(lnk);
            if (shell != null) Marshal.FinalReleaseComObject(shell);
        }
    }

    /** 卸载时摘快捷方式：只摘指向这个安装文件夹的。桌面上同名的那个可能是别人的（比如从压缩包解压出来用的那份） */
    public static void RemoveShortcuts(string dir)
    {
        try
        {
            string desk = DesktopShortcut();
            if (File.Exists(desk))
            {
                string t = ShortcutTarget(desk);
                if (t != null && IsUnder(t, dir))
                {
                    File.Delete(desk);
                    Log.Line("桌面快捷方式删掉：" + desk);
                }
                else
                {
                    Log.Line("桌面快捷方式不是指向这里的，没动：" + (t ?? "读不出来"));
                }
            }
            string menu = StartMenuDir();
            if (Directory.Exists(menu))
            {
                bool allOurs = true;
                foreach (string f in Directory.GetFiles(menu))
                {
                    string t = ShortcutTarget(f);
                    if (t != null && IsUnder(t, dir)) File.Delete(f);
                    else allOurs = false;
                }
                if (allOurs) Directory.Delete(menu, false);
                Log.Line("开始菜单处理完：" + menu);
            }
        }
        catch (Exception ex)
        {
            Log.Line("快捷方式没摘干净：" + ex.Message);
        }
    }

    // ---------- 卸载 ----------

    /** music-local 里学生自己放的歌有几个（不算那份「把音乐放这里.txt」） */
    public static int UserSongs(string dir)
    {
        string m = Path.Combine(dir, "music-local");
        if (!Directory.Exists(m)) return 0;
        int n = 0;
        try
        {
            foreach (string f in Directory.GetFiles(m, "*", SearchOption.AllDirectories))
            {
                if (!string.Equals(Path.GetFileName(f), SongsReadme, StringComparison.OrdinalIgnoreCase)) n++;
            }
        }
        catch
        {
            /* 读不了就当 0 个 */
        }
        return n;
    }

    /**
     * 卸载 dir 里的芯工坊。学生自己放的歌（music-local）和 U 盘模式的数据（data）默认留着。
     * 卸载程序自己就在这个文件夹里，删不掉自己：能删的都删掉，剩下它那一个文件交给从临时文件夹回来的那一份（Cleaner）。
     */
    public static void Uninstall(string dir, bool deleteSongs, string regTest, CancellationToken cancel, IProgress<ProgressInfo> progress)
    {
        Log.Line("卸载 " + dir + "  连歌一起删=" + deleteSongs);
        if (AppIsRunning(dir)) throw new Fail(MsgInUse) { InUse = true };
        RemoveInstallInfo(dir, regTest);
        RemoveShortcuts(dir);

        string self = Path.GetFullPath(Assembly.GetExecutingAssembly().Location);
        List<string> keepDirs = new List<string>();
        string songs = Path.Combine(dir, "music-local");
        if (!deleteSongs && UserSongs(dir) > 0) keepDirs.Add(songs);
        string data = Path.Combine(dir, "data");
        if (Directory.Exists(data)) keepDirs.Add(data);

        List<string> files = new List<string>();
        CollectFiles(dir, keepDirs, self, files);
        List<string> stuck = new List<string>();
        for (int i = 0; i < files.Count; i++)
        {
            cancel.ThrowIfCancellationRequested();
            if (!TryDeleteFile(files[i], 4)) stuck.Add(files[i]);
            if (progress != null && (i % 5 == 0 || i == files.Count - 1))
                progress.Report(new ProgressInfo { Percent = files.Count == 0 ? 100 : (i + 1) * 100 / files.Count, Detail = Path.GetFileName(files[i]) });
        }
        // 空文件夹从里往外删（留着的几个和最外面那个不删，最外面那个交给 Cleaner）
        RemoveEmptyDirs(dir, keepDirs);
        if (stuck.Count > 0) Log.Line("删不掉的文件 " + stuck.Count + " 个，例如 " + stuck[0]);
        Log.Line("能删的都删了：" + files.Count + " 个文件；留着的文件夹 " + keepDirs.Count + " 个");
        if (stuck.Count == 0) SpawnCleaner(dir, keepDirs.Count > 0);
        else throw new Fail("有几个文件删不掉（" + Path.GetFileName(stuck[0]) + "）。\n重启电脑以后再卸载一次，或者手动删掉这个文件夹。");
    }

    private static void CollectFiles(string dir, List<string> keepDirs, string self, List<string> into)
    {
        foreach (string f in Directory.GetFiles(dir))
        {
            if (!string.Equals(Path.GetFullPath(f), self, StringComparison.OrdinalIgnoreCase)) into.Add(f);
        }
        foreach (string d in Directory.GetDirectories(dir))
        {
            bool skip = false;
            foreach (string k in keepDirs)
            {
                if (string.Equals(Path.GetFullPath(d), Path.GetFullPath(k), StringComparison.OrdinalIgnoreCase)) skip = true;
            }
            if (skip) continue;
            CollectFiles(d, keepDirs, self, into);
        }
    }

    private static void RemoveEmptyDirs(string dir, List<string> keepDirs)
    {
        foreach (string d in Directory.GetDirectories(dir))
        {
            bool skip = false;
            foreach (string k in keepDirs)
            {
                if (string.Equals(Path.GetFullPath(d), Path.GetFullPath(k), StringComparison.OrdinalIgnoreCase)) skip = true;
            }
            if (skip) continue;
            RemoveEmptyDirs(d, keepDirs);
            // 刚关掉的文件有时会被杀毒软件 / 搜索索引多占一会儿，多试几次
            for (int i = 0; i < 4; i++)
            {
                try
                {
                    if (Directory.GetFiles(d).Length == 0 && Directory.GetDirectories(d).Length == 0) Directory.Delete(d, false);
                    break;
                }
                catch
                {
                    Thread.Sleep(150);
                }
            }
        }
    }

    private static bool TryDeleteFile(string f, int tries)
    {
        for (int i = 0; i < tries; i++)
        {
            try
            {
                File.Delete(f);
                return true;
            }
            catch
            {
                Thread.Sleep(150);
            }
        }
        return !File.Exists(f);
    }

    /**
     * 把自己拷到临时文件夹，从那边回来收尾：等这一份退出，删掉卸载程序自己，再把空掉的安装文件夹删掉，最后删掉那份拷贝。
     * keepUserDirs = 有学生自己的东西留着（music-local 里的歌、data），那就只删自己，文件夹留着。
     */
    public static void SpawnCleaner(string dir, bool keepUserDirs)
    {
        string self = Assembly.GetExecutingAssembly().Location;
        string tmp = Path.Combine(Path.GetTempPath(), "sncc-uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
        File.Copy(self, tmp, true);
        ProcessStartInfo psi = new ProcessStartInfo(tmp, "--uninstall-clean \"" + dir + "\" " + Process.GetCurrentProcess().Id + (keepUserDirs ? " 1" : ""));
        psi.CreateNoWindow = true;
        psi.UseShellExecute = false;
        Process.Start(psi);
        Log.Line("收尾的那一份已启动：" + tmp);
    }

    /** 整个文件夹删掉（装失败还原用），试几次 */
    public static void TryDeleteDir(string dir, int tries)
    {
        // 自己正待在这个文件夹里的话先挪开，不然删不掉
        try
        {
            string full = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
            if (Path.GetFullPath(Environment.CurrentDirectory).StartsWith(full, StringComparison.OrdinalIgnoreCase)) Environment.CurrentDirectory = Path.GetTempPath();
        }
        catch
        {
            /* 挪不动就算了 */
        }
        for (int i = 0; i < tries; i++)
        {
            try
            {
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
                return;
            }
            catch (Exception ex)
            {
                Log.Line("删 " + dir + " 没删掉（第 " + (i + 1) + " 次）：" + ex.Message);
                Thread.Sleep(300);
            }
        }
    }
}

/** 卸载的收尾：从临时文件夹回来，等原来那一份退出，删掉它和空掉的安装文件夹，最后删掉自己 */
internal static class Cleaner
{
    public static int Run(string dir, int parentPid, bool keepUserDirs)
    {
        Log.Start(true);
        Log.Line("收尾开始，目标 " + dir + (keepUserDirs ? "（学生自己的东西留着，只删卸载程序自己）" : ""));
        // 这一份是从卸载程序里启动的，接着它的「当前文件夹」，而那正是要删的文件夹。Windows 不让删自己正待着的文件夹
        // （13-21 试装实测：里面全清空了，最外面那层一直删不掉）。先把自己的当前文件夹挪到临时文件夹。
        try
        {
            Environment.CurrentDirectory = Path.GetTempPath();
        }
        catch
        {
            /* 挪不动就只靠后面的重试 */
        }
        try
        {
            // 只动看着像安装文件夹的地方：不能是盘的根
            string full = Path.GetFullPath(dir).TrimEnd('\\');
            if (string.Equals(Path.GetPathRoot(full), full, StringComparison.OrdinalIgnoreCase) || full.Length < 4)
            {
                Log.Line("收尾：这个位置不像安装文件夹，不动");
                SelfDelete();
                return 0;
            }
            try
            {
                using (Process p = Process.GetProcessById(parentPid)) p.WaitForExit(15000);
            }
            catch
            {
                /* 原来那一份已经退了 */
            }
            string uni = Path.Combine(full, Engine.UninstallerName);
            bool gone = !keepUserDirs && !Directory.Exists(full);
            string lastError = "";
            for (int i = 0; i < 40 && !gone; i++)
            {
                try
                {
                    if (File.Exists(uni)) File.Delete(uni);
                    if (!keepUserDirs)
                    {
                        // 只删空文件夹，从里往外清。学生留着的东西要是还在，那一层就不是空的，会留着。
                        RemoveEmptyTree(full);
                        gone = !Directory.Exists(full);
                    }
                    else
                    {
                        gone = !File.Exists(uni);
                    }
                }
                catch (Exception ex)
                {
                    lastError = ex.Message;
                }
                if (!gone) Thread.Sleep(250);
            }
            if (gone) Log.Line("收尾：" + (keepUserDirs ? "卸载程序自己已删掉" : "安装文件夹已删掉"));
            else Log.Line("收尾：有东西删不掉。剩下的是：" + Describe(full) + (lastError.Length > 0 ? "  原因：" + lastError : ""));
        }
        catch (Exception ex)
        {
            Log.Line("收尾出错：" + ex.Message);
        }
        SelfDelete();
        return 0;
    }

    /** 从里往外把空文件夹都删掉；不空的（里面还有文件）留着不动 */
    private static void RemoveEmptyTree(string dir)
    {
        foreach (string sub in Directory.GetDirectories(dir))
        {
            RemoveEmptyTree(sub);
            try
            {
                Directory.Delete(sub, false);
            }
            catch
            {
                /* 不空 / 被占着，留着 */
            }
        }
        try
        {
            Directory.Delete(dir, false);
        }
        catch
        {
            /* 不空 / 被占着，留着 */
        }
    }

    /** 这个文件夹里还剩什么（最多列 6 个），写进日志给人看 */
    private static string Describe(string dir)
    {
        try
        {
            List<string> all = new List<string>();
            foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories)) all.Add("文件 " + f.Substring(dir.Length));
            foreach (string d in Directory.GetDirectories(dir, "*", SearchOption.AllDirectories)) all.Add("文件夹 " + d.Substring(dir.Length));
            if (all.Count == 0) return "（没有文件，文件夹本身删不掉）";
            return string.Join("；", all.GetRange(0, Math.Min(6, all.Count)).ToArray()) + (all.Count > 6 ? "… 共 " + all.Count + " 项" : "");
        }
        catch (Exception ex)
        {
            return "（读不出来：" + ex.Message + "）";
        }
    }

    private static void SelfDelete()
    {
        try
        {
            string self = Assembly.GetExecutingAssembly().Location;
            ProcessStartInfo psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                "/c ping -n 3 127.0.0.1 >nul & del /f /q \"" + self + "\"");
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            Process.Start(psi);
        }
        catch
        {
            /* 删不掉自己就留在临时文件夹里，系统清临时文件时会带走 */
        }
    }
}

/** 无人值守（--quiet）：不出窗口，只靠退出码说话 */
internal static class Quiet
{
    public static int Run(Options o, bool uninstall)
    {
        CancellationToken none = new CancellationToken();
        string regTest = o.RegTest;
        try
        {
            if (uninstall)
            {
                string udir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd('\\');
                bool hasUninstaller = File.Exists(Path.Combine(udir, Engine.UninstallerName));
                if (!hasUninstaller && !Directory.Exists(Path.Combine(udir, "service")))
                {
                    Log.Line("这里已经没有芯工坊了，不用卸载");
                    return 0;
                }
                // 无人值守时学生自己放的歌不删（界面上是让学生自己勾的）
                Engine.Uninstall(udir, false, regTest, none, null);
                Log.Line("卸载好了");
                return 0;
            }

            string prevVersion;
            string prev = Engine.FindInstalled(regTest, out prevVersion);
            string dir = o.Dir != null ? Engine.ResolveDir(o.Dir) : (prev ?? Engine.DefaultDir());
            bool fresh;
            string warning;
            Engine.Install(dir, !o.NoDesktopIcon, !o.NoStartMenu, regTest, none, null, out fresh, out warning);
            if (warning != null) Log.Line("提醒：" + warning.Replace("\n", " "));
            if (!o.NoLaunch)
            {
                try
                {
                    Engine.StartApp(dir);
                }
                catch (Exception ex)
                {
                    Log.Line("装完没打开：" + ex.Message);
                }
            }
            Log.Line("装好了");
            return 0;
        }
        catch (Engine.Fail f)
        {
            Log.Line("停下：" + f.Message.Replace("\n", " "));
            return f.InUse ? 3 : 1;
        }
        catch (Exception ex)
        {
            Log.Line("出错：" + ex);
            return 1;
        }
    }
}

/** --shot：不出窗口，把每一页画成 png（看排版用）。窗口在 WizardForm.cs */
internal static class Shots
{
    public static int Save(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            Options o = new Options();
            Engine.PayloadInfo info = Engine.Peek();
            // 文件名、是不是卸载、哪一步。顺序就是拼图里的顺序
            object[][] states =
            {
                new object[] { "1-安装-第一次", false, "first" }, new object[] { "1-安装-升级", false, "upgrade" },
                new object[] { "2-安装-进行中", false, "doing" }, new object[] { "3-安装-装好了", false, "done" },
                new object[] { "3-安装-没装成", false, "fail" }, new object[] { "1-卸载", true, "first" },
                new object[] { "3-卸载-卸载好了", true, "done" },
            };
            List<Bitmap> pages = new List<Bitmap>();
            foreach (object[] st in states)
            {
                using (WizardForm f = new WizardForm(o, (bool)st[1], info))
                {
                    f.SetShotState((string)st[2]);
                    Bitmap page = f.Render();
                    pages.Add(page);
                    page.Save(Path.Combine(dir, (string)st[0] + ".png"), System.Drawing.Imaging.ImageFormat.Png);
                }
            }
            // 七页拼成一张，看一眼就够了
            const int cols = 3;
            const int gap = 20;
            int cw = pages[0].Width;
            int ch = pages[0].Height;
            int rows = (pages.Count + cols - 1) / cols;
            using (Bitmap all = new Bitmap(cols * cw + (cols + 1) * gap, rows * ch + (rows + 1) * gap))
            using (Graphics g = Graphics.FromImage(all))
            {
                g.Clear(Color.FromArgb(232, 232, 232));
                for (int i = 0; i < pages.Count; i++) g.DrawImage(pages[i], gap + (i % cols) * (cw + gap), gap + (i / cols) * (ch + gap));
                all.Save(Path.Combine(dir, "0-全部七页.png"), System.Drawing.Imaging.ImageFormat.Png);
            }
            foreach (Bitmap page in pages) page.Dispose();
            Console.WriteLine("shots saved to " + dir);
            return 0;
        }
        catch (Exception ex)
        {
            Console.WriteLine(ex.ToString());
            return 1;
        }
    }
}
