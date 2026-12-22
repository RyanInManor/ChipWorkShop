// 芯工坊 SNCC 启动器（2026-12-21 加）。放在软件文件夹最外层，带图标，双击就开。
// 它只做一件事：把 desktop\bin\SNCC.exe（真正的窗口程序，没动）拉起来，参数和环境变量原样传过去。
// 学生拿到手看到的是一个图标，不用去点 bat。
//
// 同一个程序换个文件名就是 U 盘模式：「更多」文件夹里的「U盘模式.exe」是它的一份拷贝，
// 文件名里带「U盘」的，启动前多设一个 SNCC_PORTABLE=1，和以前的「启动 芯工坊（U盘模式）.bat」一个效果。
//
// 编译：powershell -NoProfile -ExecutionPolicy Bypass -File desktop\build-launcher.ps1
//       产物 desktop\launcher\Launcher.exe；出包脚本（scripts\release.mjs）拷进完整包时才改成中文名。
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("芯工坊 SNCC")]
[assembly: AssemblyDescription("芯工坊 SNCC 启动器")]
[assembly: AssemblyProduct("芯工坊 SNCC")]
[assembly: AssemblyCopyright("© 2026 SNCC")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: System.Runtime.InteropServices.ComVisible(false)]
[assembly: System.Runtime.InteropServices.Guid("7c4a1e5f-3b2d-4e8a-9c60-d15cc0000002")]

static class Launcher
{
    /** U 盘模式的开关（环境变量）：芯工坊的窗口程序和服务都认它 */
    private const string PortableEnv = "SNCC_PORTABLE";

    [STAThread]
    private static int Main(string[] args)
    {
        string here = AppDomain.CurrentDomain.BaseDirectory;
        string ownName = AppDomain.CurrentDomain.FriendlyName ?? "";

        // 真正的窗口程序：<软件文件夹>\desktop\bin\SNCC.exe。启动器可能放在三个地方：
        //   ① 软件文件夹最外层（「芯工坊 SNCC.exe」）  ②「更多」文件夹里（「U盘模式.exe」，上一级才是软件文件夹）
        //   ③ desktop\bin 里（单独核对用，和 SNCC.exe 并排）
        string target = FirstThatExists(
            Path.Combine(here, "desktop", "bin", "SNCC.exe"),
            Path.Combine(here, "..", "desktop", "bin", "SNCC.exe"),
            Path.Combine(here, "SNCC.exe"));
        if (target == null)
        {
            Warn("找不到芯工坊的主程序。\n\n请把整个压缩包完整解压以后，再双击「芯工坊 SNCC」。");
            return 1;
        }

        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(target);
            // 软件文件夹 = SNCC.exe 往上三层（desktop\bin 的上一级）。窗口程序按自己的位置找根目录，
            // 不靠「当前文件夹」；这里照样设好，和以前双击 bat 时的样子一致。
            string bin = Path.GetDirectoryName(target);
            string desktop = string.IsNullOrEmpty(bin) ? null : Path.GetDirectoryName(bin);
            string root = string.IsNullOrEmpty(desktop) ? null : Path.GetDirectoryName(desktop);
            if (!string.IsNullOrEmpty(root) && Directory.Exists(root)) psi.WorkingDirectory = root;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.Arguments = JoinQuoted(args);
            if (ownName.IndexOf("U盘", StringComparison.Ordinal) >= 0) psi.EnvironmentVariables[PortableEnv] = "1";
            Process.Start(psi);
            return 0;
        }
        catch (Exception ex)
        {
            Warn("芯工坊没打开：" + ex.Message + "\n\n可以试试「更多」文件夹里的「启动 芯工坊.bat」。");
            return 1;
        }
    }

    /** 按顺序找第一个存在的文件；把「..」收成正经路径。都没有回 null */
    private static string FirstThatExists(params string[] candidates)
    {
        foreach (string c in candidates)
        {
            string full;
            try
            {
                full = Path.GetFullPath(c);
            }
            catch
            {
                continue;
            }
            if (File.Exists(full)) return full;
        }
        return null;
    }

    /** 把参数原样拼成命令行：带空格或引号的加引号（Windows 命令行的规矩） */
    private static string JoinQuoted(string[] args)
    {
        if (args == null || args.Length == 0) return "";
        StringBuilder all = new StringBuilder();
        foreach (string a in args)
        {
            if (all.Length > 0) all.Append(' ');
            if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0)
            {
                all.Append(a);
                continue;
            }
            all.Append('"');
            int backslashes = 0;
            foreach (char c in a)
            {
                if (c == '\\')
                {
                    backslashes++;
                    continue;
                }
                if (c == '"')
                {
                    all.Append('\\', backslashes * 2 + 1);
                    all.Append('"');
                }
                else
                {
                    all.Append('\\', backslashes);
                    all.Append(c);
                }
                backslashes = 0;
            }
            all.Append('\\', backslashes * 2);
            all.Append('"');
        }
        return all.ToString();
    }

    /** 出错时弹一句人话（平时走不到） */
    private static void Warn(string text)
    {
        try
        {
            MessageBox.Show(text, "芯工坊 SNCC", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        catch
        {
            // 连提示框都弹不出来就算了，退出码已经说明失败
        }
    }
}
