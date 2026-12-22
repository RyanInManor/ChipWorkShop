// SNCC 桌面窗口的「窗口摆放」部分：SnccWindow 是 partial 类，这一半只管窗口位置大小和全屏切换。
// 单独抽成一个文件是为了给检查程序（work\WIN）用：检查程序编译的就是正式的 SnccWindow.cs + 这份代码，
// 只是没有 WebView2（webView、PostFullscreenState 这些碰到界面的成员还留在 SnccWindow.cs）。
// 语法按 C# 5 写（系统自带 csc.exe 只支持到 C# 5）。
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace Sncc.Desktop
{
    // 摆放这一半：全屏 ⇄ 小窗口、记住窗口位置大小、高分辨率换算
    internal sealed partial class SnccWindow
    {
        // ---------- 全屏 ⇄ 小窗口 ----------

        private bool fullscreen;                 // 现在是不是全屏（没有标题栏、铺满整块屏幕）
        private Rectangle windowedBounds;        // 小窗口状态的位置大小
        private bool windowedMaximized;          // 小窗口状态是不是最大化

        /** 全屏 = 去掉标题栏 + 铺满 screenBounds 这块屏幕。窗口显示之前调它就不会闪标题栏 */
        private void EnterFullscreen(Rectangle screenBounds)
        {
            fullscreen = true;
            MinimumSize = Size.Empty;            // 屏幕本身可能比 1100×640 还小
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;
            Bounds = screenBounds;
        }

        /** 右上角的按钮（界面发 sncc:toggle-fullscreen）：全屏 ⇄ 小窗口（小窗口有标题栏，能拖、能缩放、能最大化） */
        private void SetFullscreen(bool on)
        {
            if (on == fullscreen) return;
            if (on)
            {
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                windowedMaximized = WindowState == FormWindowState.Maximized;
                windowedBounds = RestoreBounds;
                EnterFullscreen(Screen.FromRectangle(windowedBounds).Bounds);
            }
            else
            {
                fullscreen = false;
                FormBorderStyle = FormBorderStyle.Sizable;
                MinimumSize = ScaleSize(1100, 640);
                WindowState = FormWindowState.Normal;
                Bounds = windowedBounds;
                FitToScreen();                   // 上次的小窗口可能已经不在现在的屏幕上了
                if (windowedMaximized) WindowState = FormWindowState.Maximized;
            }
            Trace("全屏 ⇄ 小窗口：" + (fullscreen ? "进全屏 " + Bounds.ToString() : "回小窗口 " + windowedBounds.ToString() + (windowedMaximized ? "（最大化）" : "（普通）")));
            PostFullscreenState();
        }

        // ---------- 高分辨率（4K 屏）下按真实像素画 ----------
        // 以前这个程序没声明“懂高分辨率”：Windows 先按 100% 缩放把窗口画好（2560×1440），再整张拉到 4K（3840×2160），
        // 字和线条都是糊的。现在 exe 里带着 app.manifest 的声明（每块屏幕各按自己的缩放），这里只剩一件事：
        // 把写死的像素数（1100×640、1480×920、留边 16）乘上缩放倍数——它们是按 100% 缩放定的
        [DllImport("user32.dll")]
        private static extern uint GetDpiForSystem();

        private static float uiScale = 0f;

        /** 缩放倍数：100% = 1、150% = 1.5、200% = 2。取不到就当 100%（结果记下来，不用每次都问系统） */
        private static float UiScale()
        {
            if (uiScale > 0f) return uiScale;
            float s = 1f;
            try { s = GetDpiForSystem() / 96f; }
            catch (Exception) { s = 1f; }          // 太老的系统没有这个接口
            if (s < 0.5f || s > 5f) s = 1f;
            uiScale = s;
            return s;
        }

        /** 把“100% 缩放下的像素数”换成这块屏上的真实像素数 */
        private static int ScalePx(int px)
        {
            return (int)Math.Round(px * UiScale());
        }

        private static Size ScaleSize(int w, int h)
        {
            return new Size(ScalePx(w), ScalePx(h));
        }

        // ---------- 记住窗口位置大小 ----------

        /** 检查程序（work\WIN）用的入口：把位置记忆指到别的文件，别碰学生机器上真正的
            %LOCALAPPDATA%\SNCC\window.json。静态的，检查驱动要在 new SnccWindow() 之前指好——
            构造函数一进来就要读记录。平时是 null，读写的路径跟以前一模一样 */
        internal static string placementProbePath;

        internal static void WinProbeSetPlacementPath(string path)
        {
            placementProbePath = path;
        }

        private string PlacementPath()
        {
            if (!string.IsNullOrEmpty(placementProbePath)) return placementProbePath;
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SNCC", "window.json");
        }

        private void RestoreWindowPlacement()
        {
            try
            {
                string json = File.ReadAllText(PlacementPath());
                int x = JsonInt(json, "x", int.MinValue);
                int y = JsonInt(json, "y", int.MinValue);
                int w = JsonInt(json, "w", 1480);
                int h = JsonInt(json, "h", 920);
                // 记录里带 dpi 的是新口径（真实像素）。不带的是以前的版本在“不认缩放”时记的（Windows 口径的虚拟像素）：
                // 乘上缩放倍数换算过来，更新以后小窗口的大小才和以前一样
                if (json.IndexOf("\"dpi\"", StringComparison.Ordinal) < 0)
                {
                    w = ScalePx(w);
                    h = ScalePx(h);
                    if (x != int.MinValue) x = ScalePx(x);
                    if (y != int.MinValue) y = ScalePx(y);
                }
                Rectangle bounds = new Rectangle(x, y,
                    Math.Max(w, ScalePx(1100)), Math.Max(h, ScalePx(640)));
                Rectangle vs = SystemInformation.VirtualScreen;
                // 记录的窗口至少要和现在的屏幕沾一点边，不然当作没有记录
                if (x != int.MinValue && y != int.MinValue && bounds.IntersectsWith(vs))
                {
                    // 只摆位置大小。记录里的 max 在这里不认（12-17 作者：「按缩小出来的是全屏幕有方框，不是窗口化」——
                    // 以前 max:true 会把启动后记着的小窗口状态标成最大化，学生按「缩小」就弹出个带标题栏的最大化窗口。
                    // 要最大化，让学生自己点标题栏）
                    Bounds = bounds;
                    return;
                }
            }
            catch (Exception) { }
            StartPosition = FormStartPosition.CenterScreen;
        }

        /** 窗口别比屏幕的工作区（去掉任务栏）还大：1366×768 的机房屏幕上默认的 1480×920 会四边出界，
            底下的串口 / 烧录页被挡住点不到。记录的窗口整个跑到屏幕外面（换了显示器、远程桌面分辨率变了）也拉回来 */
        private void FitToScreen()
        {
            try
            {
                if (WindowState != FormWindowState.Normal) return;
                Rectangle wa = Screen.FromRectangle(Bounds).WorkingArea;
                int margin = ScalePx(16);
                int w = Math.Min(Width, wa.Width - margin);
                int h = Math.Min(Height, wa.Height - margin);
                Size = new Size(Math.Max(w, MinimumSize.Width), Math.Max(h, MinimumSize.Height));
                Rectangle b = Bounds;
                if (!b.IntersectsWith(wa))
                {
                    StartPosition = FormStartPosition.Manual;
                    Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);
                }
            }
            catch (Exception) { }
        }

        private void SaveWindowPlacement()
        {
            try
            {
                Rectangle b;
                bool max;
                if (fullscreen)
                {
                    b = windowedBounds;     // 全屏时的“位置”是整块屏幕，不是学生摆的窗口：记小窗口状态的那一份
                    max = windowedMaximized;
                }
                else if (WindowState == FormWindowState.Maximized)
                {
                    b = RestoreBounds;      // 最大化时记的是还原后的位置大小
                    max = true;
                }
                else
                {
                    b = WindowState == FormWindowState.Minimized ? RestoreBounds : Bounds;
                    max = false;
                }
                // dpi 一起记下：看到它就知道这份记录是真实像素（旧版本的记录不带它，读的时候要换算，见 RestoreWindowPlacement）
                string json = string.Format(
                    "{{\"x\":{0},\"y\":{1},\"w\":{2},\"h\":{3},\"max\":{4},\"dpi\":{5}}}",
                    b.X, b.Y, b.Width, b.Height, max ? "true" : "false", ScalePx(96));
                string dir = Path.GetDirectoryName(PlacementPath());
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                File.WriteAllText(PlacementPath(), json, Encoding.UTF8);
            }
            catch (Exception) { }
        }

        private static int JsonInt(string json, string key, int fallback)
        {
            string needle = "\"" + key + "\"";
            int i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return fallback;
            int colon = json.IndexOf(':', i + needle.Length);
            if (colon < 0) return fallback;
            int j = colon + 1;
            while (j < json.Length && char.IsWhiteSpace(json[j])) j++;
            int k = j;
            if (k < json.Length && json[k] == '-') k++;
            while (k < json.Length && char.IsDigit(json[k])) k++;
            int v;
            if (int.TryParse(json.Substring(j, k - j), out v)) return v;
            return fallback;
        }

        private static bool JsonBool(string json, string key)
        {
            string needle = "\"" + key + "\"";
            int i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return false;
            int colon = json.IndexOf(':', i + needle.Length);
            if (colon < 0) return false;
            return json.IndexOf("true", colon, StringComparison.OrdinalIgnoreCase) == colon + 1;
        }
    }
}
