// SNCC 桌面窗口：把网页界面装进一个有自己的名字和图标的本机窗口（WebView2）。
// 职责：
//   1. 单实例（命名 Mutex；第二个实例把已有窗口拉到前台）
//   2. 确保本机服务在跑：先扫 127.0.0.1:47851~47870（能连上再查 /api/health），
//      没有就用工程自带的 tools\node\node.exe（其次 PATH 里的 node）起
//      service\dist\main.js --no-open（隐藏窗口），等它的端口一开就接着走（最多等 20 秒）
//   3. 用 WebView2 打开 http://127.0.0.1:<端口>/，带自动放行参数让音乐能自动播
//   4. 界面里的外链（新闻、风景详情等）交给系统默认浏览器，不在 SNCC 窗口里跳走
//   5. 关窗时 POST /api/shutdown 让服务退出，然后本进程退出
//   6. 记住小窗口状态的位置大小（%LOCALAPPDATA%\SNCC\window.json）
//   7. 一打开就是全屏（没有标题栏、铺满整块屏幕）；界面点右上角的按钮时在全屏 ⇄ 小窗口之间切换（见 SetFullscreen；F11 被界面拦下只挡浏览器自己的全屏，不挂动作）。
//      全屏时没有标题栏，最小化 / 关闭这些按钮由界面右上角给（app\src\components\WindowButtons.tsx）
//   8. 高分辨率下清晰：exe 带着 desktop\app.manifest 的声明（懂每块屏幕各自的缩放），窗口按真实像素画；
//      代码里写死的像素数（最小尺寸、默认尺寸）用 ScalePx / ScaleSize 乘上缩放倍数（见 UiScale）
// 本文件是 partial 类：窗口摆放那一半（全屏 ⇄ 小窗口、位置记忆、高分辨率换算）在 WindowPlacement.cs，
// 抽出来是为了让检查程序（work\WIN）能编译同一份代码、在没有 WebView2 的环境里验窗口摆放。
// 语法按 C# 5 写（系统自带 csc.exe 只支持到 C# 5）：没有 $""、没有 ?.。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("芯工坊 SNCC")]
[assembly: System.Reflection.AssemblyDescription("在电脑上写 51 单片机代码、搭电路、实时仿真的本机软件")]
[assembly: System.Reflection.AssemblyProduct("芯工坊 SNCC")]
[assembly: System.Reflection.AssemblyCopyright("© 2026 SNCC")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.0.0.0")]
[assembly: System.Runtime.InteropServices.ComVisible(false)]
[assembly: System.Runtime.InteropServices.Guid("7c4a1e5f-3b2d-4e8a-9c60-d15cc0000001")]

namespace Sncc.Desktop
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            // 排查 / 验证用（2026-12-17）：SNCC.exe --startup-probe 不开窗口、不抢单实例的锁，
            // 只走一遍「找服务 → 起服务 → 等它开口」并记时间，然后收掉自己起的服务退出。见 RunStartupProbe
            if (args != null && args.Length > 0 && args[0] == "--startup-probe")
            {
                SnccWindow.RunStartupProbe();
                return;
            }
            // 排查 / 验证用：SNCC.exe --nav-probe（网址放环境变量 SNCC_NAVPROBE_URL）窗口不显示，
            // 验「按后退 / 想跳去别的地址时界面留在原地」。见 RunNavProbe
            if (args != null && args.Length > 0 && args[0] == "--nav-probe")
            {
                SnccWindow.RunNavProbe();
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            // 单实例：第二个实例不另开窗口，把已有窗口拉到前台就退出。
            // U 盘模式另算一个「实例」（12-17）：它和正式安装可以同时开着——各是各的服务端口、各是各的进度，
            // 以前同一把锁，正式版开着的时候双击 U 盘启动器只会把正式版的窗口拉到前面，看着像没反应
            SnccWindow.DecideMode();
            string mutexName = @"Local\SNCC.DesktopWindow.SingleInstance" + (SnccWindow.IsPortable ? ".Portable" : "");
            using (Mutex mutex = new Mutex(false, mutexName))
            {
                bool owned = false;
                try
                {
                    owned = mutex.WaitOne(TimeSpan.Zero);
                }
                catch (AbandonedMutexException)
                {
                    // 上一个实例没释放就退了（崩溃/被杀）：锁是废弃的，我们就是新主人
                    owned = true;
                }
                if (!owned)
                {
                    SnccWindow.BringExistingToFront();
                    return;
                }
                try
                {
                    Application.Run(new SnccWindow());
                }
                finally
                {
                    try { mutex.ReleaseMutex(); } catch (Exception) { }
                }
            }
        }
    }

    internal sealed partial class SnccWindow : Form
    {
        public const string WindowTitle = "芯工坊 SNCC · 单片机仿真平台";
        /** U 盘模式的窗口标题：带上「U盘模式」，一眼看得出这个窗口的进度是存在 U 盘里的（任务栏上也分得开） */
        private static string Title
        {
            get { return portableDataDir != null ? WindowTitle + "（U盘模式）" : WindowTitle; }
        }
        /** 这个窗口是不是 U 盘模式（启动 芯工坊（U盘模式）.bat 设了 SNCC_PORTABLE=1）：是的话记着它的数据目录；null = 普通模式。
            判定规矩和本机服务那头一模一样（service/src/profile.ts 的 resolveDataDir）：SNCC_DATA_DIR 直接指定优先；
            SNCC_PORTABLE 认 1 / true / yes / on；都没有 = 普通模式。绝不看「data 文件夹在不在」 */
        private static string portableDataDir;
        /** Main 一进来就调：按环境变量定这个窗口是不是 U 盘模式（规矩见 portableDataDir）。开窗口的验证（--startup-probe）也走它 */
        internal static void DecideMode()
        {
            portableDataDir = PortableDataDir(ProjectRoot());
        }
        /** 这个窗口是不是 U 盘模式 */
        internal static bool IsPortable
        {
            get { return portableDataDir != null; }
        }
        /** 给启动记录用：U 盘模式带上数据目录（排查「进度怎么没进 U 盘」时有据可查） */
        private static string ModeNote()
        {
            return portableDataDir != null ? "，U 盘模式，数据目录 " + portableDataDir : "，普通模式";
        }
        private static int StartPort = 47851;    // 平时 47851；--startup-probe 时换成环境变量 SNCC_PROBE_PORT 指的端口（别碰正在用的正式实例）
        private const int PortCount = 20;        // StartPort ~ StartPort+19
        private const int FastWaitMs = 60;       // 等自己刚起的服务：每轮最多等连接 60 毫秒
        private const int FastSleepMs = 30;      // 两轮之间歇 30 毫秒
        private const int PollBudgetMs = 20000;  // 最多等 20 秒
        private static bool probeMode;           // --startup-probe：记录写到另一个文件，不混进学生真开软件的时间线
        /** 检查程序（work\WIN）用：置位后 Shown 里那套「起浏览器内核 / 起服务」不跑（检查机没有 WebView2，
            也不能去碰正在开着的正式实例）。平时是 false，启动行为跟以前一模一样 */
        internal static bool winProbeSuppressStartup;

        private readonly WebView2 webView = new WebView2();
        private volatile int servicePort;                 // >0 = 已找到/已起的服务端口
        private volatile bool weStartedService;           // 是这个窗口把服务拉起来的
        private Process serviceProcess;
        private bool browserReady;        // 浏览器内核起来了，界面那头的设置都挂好了
        private bool appNavigated;        // 正式界面已经开始打开（只开一次）
        private Label splash;             // 内核起来之前，窗口自己摆的那块深色底 + 名字

        /** 进程里第一批被初始化的东西之一：拿它当“打开软件的那一刻”，启动过程每一步离它多久都记进日志 */
        private static readonly DateTime BootAt = DateTime.UtcNow;

        /** 启动过程记一笔时间（build\logs\window-日期.log）。学生说“打开很慢 / 白屏”时有据可查 */
        private static void Trace(string step)
        {
            try
            {
                string dir = Path.Combine(ProjectRoot(), "build", "logs");
                if (!Directory.Exists(dir)) Directory.CreateDirectory(dir);
                File.AppendAllText(
                    Path.Combine(dir, (probeMode ? "window-probe-" : "window-") + DateTime.Now.ToString("yyyy-MM-dd") + ".log"),
                    "[" + DateTime.Now.ToString("HH:mm:ss.fff") + "] +" + (int)(DateTime.UtcNow - BootAt).TotalMilliseconds + "ms  " + step + Environment.NewLine,
                    Encoding.UTF8);
            }
            catch (Exception) { }
        }

        public SnccWindow()
        {
            Text = Title;
            MinimumSize = ScaleSize(1100, 640);
            Size = ScaleSize(1480, 920);
            StartPosition = FormStartPosition.Manual;
            RestoreWindowPlacement();                     // 没有记录时按默认尺寸居中
            FitToScreen();                                // 别比屏幕的工作区还大（1366×768 的机房屏幕）
            // 上面摆的是“小窗口状态”的位置大小：一打开就是全屏用不上它，从全屏变回小窗口时才用。
            // 一开始就是普通状态：记录里的 max 不认（要最大化学生自己点标题栏；12-17 修「按缩小出来的是全屏幕有方框」）
            windowedBounds = Bounds;
            windowedMaximized = false;
            try
            {
                // exe 里已经用 /win32icon 打包了 sncc.ico，这里取出来给窗口和任务栏用
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch (Exception) { }

            // 一打开就是全屏：没有标题栏、铺满整块屏幕（作者 12-16：「自动全屏，没人有喜欢这条碍事的白框」）。
            // 必须在窗口显示出来之前就设好，不然会先闪一下标题栏
            EnterFullscreen(Screen.FromRectangle(windowedBounds).Bounds);

            // 窗口一出来就是深色底。以前没设，露的是窗体默认的浅灰底——后台服务没起来时一白就是十几秒
            //（作者 12-17：「打开持续了10秒以上白屏」）
            BackColor = Color.FromArgb(16, 19, 26);
            ForeColor = Color.FromArgb(233, 231, 225);

            // 浏览器内核还没起来的头零点几秒，窗口上先摆这块深色底。
            // 以前底上是一块居中的大字「芯工坊 / 正在启动……」（15 磅），内核一起来换成网页版启动画面
            //（名字 28 像素、字距很宽）——零点三秒时文字跳一下，像闪了一回。现在底上只在最下面放一行小字；
            // 名字和光带都交给网页版启动画面（ShowSplash），从它淡入那一刻起只有一副样子
            splash = new Label();
            splash.Dock = DockStyle.Fill;
            splash.BackColor = Color.FromArgb(16, 19, 26);
            splash.ForeColor = Color.FromArgb(128, 137, 148);
            splash.TextAlign = ContentAlignment.BottomCenter;
            splash.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular, GraphicsUnit.Point);
            splash.Text = "正在启动芯工坊……";
            splash.Padding = new Padding(0, 0, 0, ScalePx(40));
            Controls.Add(splash);         // 先加它：它排在最上面

            webView.Dock = DockStyle.Fill;
            webView.BackColor = Color.FromArgb(16, 19, 26);
            // 深色底，避免服务还没起来时闪一块白
            webView.DefaultBackgroundColor = Color.FromArgb(16, 19, 26);
            Controls.Add(webView);

            Shown += delegate
            {
                if (winProbeSuppressStartup) return;   // 检查程序（work\WIN）在隐藏桌面上开窗口验摆放，不碰浏览器和服务
                Trace("窗口已显示");
                // 两件事同时做：浏览器内核在界面线程里起，后台服务在线程池里找 / 起。
                // 以前是先等服务起来再起内核，白等一段
                InitBrowser();
                ThreadPool.QueueUserWorkItem(delegate { Bootstrap(); });
            };
            FormClosing += OnFormClosing;
            FormClosed += OnFormClosed;
        }

        // 关窗口：先记下窗口位置；学生点 × 的时候，先让界面问一声“有没有没保存的改动”（见 OnWebMessage）。
        // 界面不在了、或者它 2 秒内不回话，就直接关——关不上窗口比丢草稿更糟
        private bool closeApproved;      // 已经问过了（或者界面说可以关），这次是真关
        private bool waitingCloseReply;  // 正在等界面回话
        private System.Windows.Forms.Timer closeTimer;

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            SaveWindowPlacement();
            if (closeApproved || e.CloseReason != CloseReason.UserClosing) return;
            CoreWebView2 core = null;
            try { core = webView.CoreWebView2; } catch (Exception) { }
            if (core == null || servicePort <= 0)
            {
                closeApproved = true;        // 界面还没起来，没什么可问的
                return;
            }
            e.Cancel = true;
            if (waitingCloseReply) return;   // 已经在问了（学生又点了一下 ×）
            waitingCloseReply = true;
            try
            {
                core.PostWebMessageAsString("sncc:confirm-close");
            }
            catch (Exception)
            {
                waitingCloseReply = false;
                closeApproved = true;
                Close();
                return;
            }
            // 只等“第一句回话” 2 秒：界面没加载完 / 卡住了就不再等
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = 2000;
            t.Tick += delegate
            {
                t.Stop();
                t.Dispose();
                if (closeTimer == t) closeTimer = null;
                if (!waitingCloseReply) return;
                waitingCloseReply = false;
                closeApproved = true;
                Close();
            };
            closeTimer = t;
            t.Start();
        }

        /** 界面的回话：close-ok = 可以关；close-ask = 它正在问学生（等多久都行，另有个 5 分钟的保险）；
            close-stay = 学生选了先不关 */
        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string msg;
            try { msg = e.TryGetWebMessageAsString(); } catch (Exception) { return; }
            // 界面右上角的窗口按钮：全屏时窗口没有标题栏，最小化 / 变回小窗口 / 关闭都由界面来给
            if (msg == "sncc:toggle-fullscreen") { SetFullscreen(!fullscreen); return; }
            if (msg == "sncc:minimize") { WindowState = FormWindowState.Minimized; return; }
            if (msg == "sncc:close") { Close(); return; }        // 走下面同一套“先问有没有没保存的改动”
            if (msg == "sncc:get-fullscreen") { PostFullscreenState(); return; }   // 界面刚起来时对一下现在的状态
            if (!waitingCloseReply) return;
            if (msg == "sncc:close-ask")
            {
                if (closeTimer != null) { closeTimer.Stop(); closeTimer.Dispose(); }
                System.Windows.Forms.Timer guard = new System.Windows.Forms.Timer();
                guard.Interval = 300000;
                guard.Tick += delegate
                {
                    guard.Stop();
                    guard.Dispose();
                    if (closeTimer == guard) closeTimer = null;
                    // 对话框开了 5 分钟没人答（多半是界面出了问题）：别让学生关不掉窗口
                    waitingCloseReply = false;
                    closeApproved = true;
                    Close();
                };
                closeTimer = guard;
                guard.Start();
                return;
            }
            if (msg == "sncc:close-stay")
            {
                waitingCloseReply = false;
                if (closeTimer != null) { closeTimer.Stop(); closeTimer.Dispose(); closeTimer = null; }
                return;
            }
            if (msg == "sncc:close-ok")
            {
                if (closeTimer != null) { closeTimer.Stop(); closeTimer.Dispose(); closeTimer = null; }
                waitingCloseReply = false;
                closeApproved = true;
                Close();
            }
        }

        // ---------- 启动流程（后台线程里跑） ----------

        private void Bootstrap()
        {
            int port;
            string failMsg;
            try
            {
                port = EnsureService(out failMsg);
            }
            catch (Exception ex)
            {
                UiFatal("芯工坊启动时出了问题：" + ex.Message + "\n\n如果反复出现：把这个窗口截图保存下来，交给老师。排查用的记录在 SNCC 文件夹的 build\\logs 里。");
                return;
            }
            if (port > 0)
            {
                ServiceReady(port);
                return;
            }
            UiFatal(failMsg ?? "芯工坊启动时出了问题。如果反复出现：把这个窗口截图保存下来，交给老师。");
        }

        /** 找已经在跑的服务；没有就自己起一个，等它的端口开口。回端口号；起不来回 -1，原因放进 failMsg。
            不碰界面：开窗口的启动流程（Bootstrap）和不开窗口的验证（RunStartupProbe）走的是同一段代码 */
        private int EnsureService(out string failMsg)
        {
            failMsg = null;
            // 1) 已经有服务在跑就直接用（WebView2 运行时在不在的检查挪到了 InitBrowser：那边不用等服务）
            //    「有」= 同一种模式的（普通 / 便携且同一个数据目录），别的模式的当成没有，见 ProbeService
            int port = FindServicePort();
            if (port > 0)
            {
                Trace("后台服务本来就在跑（端口 " + port + "）" + ModeNote());
                return port;
            }
            Trace("没有同一种模式的后台服务在跑，准备自己起" + ModeNote());

            // 2) 没有就自己起：优先工程自带的 tools\node\node.exe，其次 PATH 里的 node
            string root = ProjectRoot();
            string searched = "";
            string nodeExe = Path.Combine(root, "tools", "node", "node.exe");
            if (!File.Exists(nodeExe))
            {
                searched = nodeExe + "（不存在）";
                nodeExe = FindNodeOnPath() ?? FindInstalledNode();
                if (nodeExe == null)
                {
                    failMsg = "找不到运行环境，请重新解压完整的 SNCC 文件夹。\n\n找过的位置：\n" + searched +
                        "\nPATH 里的 node\nC:\\Program Files\\nodejs\\node.exe";
                    return -1;
                }
            }

            string serviceJs = Path.Combine(root, "service", "dist", "main.js");
            if (!File.Exists(serviceJs))
            {
                failMsg = "芯工坊的本机服务还没有打包（缺 " + serviceJs + "）。\n\n" +
                    "请在工程根目录执行一次 npm run build，再重新打开 SNCC。";
                return -1;
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = nodeExe;
            psi.Arguments = "service\\dist\\main.js --no-open";
            psi.WorkingDirectory = root;              // 服务会在这里找 app/dist、build/ 等目录
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;                // 后台悄悄跑，不弹黑窗口
            try
            {
                serviceProcess = Process.Start(psi);
                weStartedService = true;
                Trace("已拉起后台服务进程，等它开口");
            }
            catch (Exception ex)
            {
                failMsg = "启动芯工坊的本机服务失败：" + ex.Message;
                return -1;
            }

            // 3) 等它的端口开口，最多 20 秒
            port = WaitServicePort();
            if (port > 0)
            {
                Trace("后台服务已就绪（端口 " + port + "）" + ModeNote());
                return port;
            }
            failMsg = "芯工坊的本机服务没有在 20 秒内启动。\n\n" +
                "如果反复出现：把这个窗口截图保存下来，交给老师。排查用的记录在 SNCC 文件夹的 build\\logs 里。";
            return -1;
        }

        /** 后台服务就绪（线程池里调的）：记下端口。浏览器内核那边已经好了就现在开正式界面，没好就等它好了再开 */
        private void ServiceReady(int port)
        {
            servicePort = port;
            try { BeginInvoke((Action)(NavigateToApp)); }
            catch (Exception) { }   // 窗口已经关了
        }

        // ---------- 浏览器内核：窗口一显示就开始起，不等后台服务 ----------

        private void InitBrowser()
        {
            // WebView2 运行时在不在（只查版本，不装不下载）
            string browserVersion = null;
            try { browserVersion = CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch (Exception) { }
            if (string.IsNullOrEmpty(browserVersion))
            {
                UiFatal("没有找到微软的“WebView2 运行时”，芯工坊没法显示界面。\n\n" +
                    "请到微软官网搜索并安装“Evergreen WebView2 运行时”\n" +
                    "（https://developer.microsoft.com/microsoft-edge/webview2/ ，下载“常青版”安装包），\n" +
                    "装好之后再打开芯工坊。");
                return;
            }
            Trace("WebView2 运行时 " + browserVersion + "，开始起浏览器内核");

            string userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SNCC", "WebView2");
            CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
            // 给 WebView2 的浏览器进程带两个参数：
            //  - 自动播放放行：打开就要能放音乐
            //  - 关掉“中键自动滚动”：那是浏览器的东西（按住中键冒出带四个箭头的小圆盘）。中键在画布上是放大缩小，
            //    在元件库列表这类能滚的地方按下去会冒出那个圆盘，看着就像网页（12-16 真窗口里实测会冒，关掉）
            options.AdditionalBrowserArguments =
                "--autoplay-policy=no-user-gesture-required --disable-blink-features=MiddleClickAutoscroll";
            options.Language = "zh-CN";
            CoreWebView2Environment.CreateAsync(null, userDataDir, options).ContinueWith(delegate(Task<CoreWebView2Environment> t)
            {
                if (t.IsFaulted)
                {
                    UiFatal("网页组件初始化失败：" + t.Exception.GetBaseException().Message);
                    return;
                }
                try
                {
                    BeginInvoke((Action)(delegate
                    {
                        webView.EnsureCoreWebView2Async(t.Result).ContinueWith(delegate(Task t2)
                        {
                            if (t2.IsFaulted)
                            {
                                UiFatal("网页组件初始化失败：" + t2.Exception.GetBaseException().Message);
                                return;
                            }
                            try { BeginInvoke((Action)(OnBrowserReady)); }
                            catch (Exception) { }
                        });
                    }));
                }
                catch (Exception) { }
            });
        }

        private void OnBrowserReady()
        {
            // 让它像“软件”而不是“网页”：关掉一批浏览器自己的行为（界面里的操作不受影响）
            CoreWebView2Settings settings = webView.CoreWebView2.Settings;
            settings.IsZoomControlEnabled = false;             // Ctrl + 滚轮 / Ctrl + 加减号 把整个界面放大缩小
            settings.IsPinchZoomEnabled = false;               // 触摸板捏合把整个界面放大缩小
            settings.IsStatusBarEnabled = false;               // 鼠标停在链接上时左下角冒出来的网址条
            settings.AreDevToolsEnabled = false;               // F12 开发者工具
            settings.AreBrowserAcceleratorKeysEnabled = false; // F5 刷新、Ctrl+R、Ctrl+P、Alt+←/→ 这些浏览器快捷键
                                                               //（复制粘贴的 Ctrl+C / Ctrl+V 不属于这类，照常可用）
            settings.IsSwipeNavigationEnabled = false;         // 触摸板左右滑“后退 / 前进”
            // 右键菜单保留系统默认的那份：代码编辑器、输入框里要用它复制粘贴。
            // 其余地方由界面自己拦下（App.tsx），画布上是软件自己的右键菜单（Canvas.tsx）

            // 界面里的外部链接交给系统默认浏览器开，不在 SNCC 窗口里跳走
            webView.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
            {
                try { Process.Start(e.Uri); } catch (Exception) { }
                e.Handled = true;
            };
            // 界面要读剪贴板（代码编辑器右键菜单的「粘贴」）时放行：只放行我们自己的界面这个地址，
            // 而且必须是学生点了菜单才触发的。别的网站一律不管，按浏览器自己的规矩来。
            // 不放行的话 WebView2 里读剪贴板会被直接拒绝，右键「粘贴」就只剩一句“请按 Ctrl+V”
            webView.CoreWebView2.PermissionRequested += delegate(object sender, CoreWebView2PermissionRequestedEventArgs e)
            {
                try
                {
                    if (e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead
                        && e.IsUserInitiated
                        && e.Uri != null
                        && e.Uri.StartsWith("http://127.0.0.1:", StringComparison.Ordinal))
                    {
                        e.State = CoreWebView2PermissionState.Allow;
                    }
                }
                catch (Exception) { }
            };
            webView.CoreWebView2.WebMessageReceived += OnWebMessage;
            // 鼠标侧键「后退 / 前进」、Alt+← 这类浏览器的前进后退，在这里没有意义：软件只有一页。
            // 启动画面是先贴上去的一张小网页，正式界面是在它之后打开的——内核里就留了一条「上一页」，
            // 一按后退就退回启动画面、不动它就回不来（作者 12-17 按鼠标侧键踩到）。两道闸：
            // ① 正式界面开过以后，只许去正式界面自己的地址，别的导航一律取消（退回启动画面也是一次导航，在这里拦下）；
            // ② 正式界面加载完，把内核里的前进后退记录清成只剩当前这一页（见 ClearHistory）。
            webView.CoreWebView2.NavigationStarting += OnNavigationStarting;
            // 第一张页面画出来的时候：把窗口自己摆的那块名字撤掉（内核一起来它其实已经被盖住了），顺手记个时间
            webView.CoreWebView2.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
            {
                try
                {
                    if (splash != null)
                    {
                        Controls.Remove(splash);
                        splash.Dispose();
                        splash = null;
                        Trace(appNavigated ? "正式界面已画出来" : "启动画面已显示");
                    }
                    else if (appNavigated)
                    {
                        Trace("正式界面已加载完");
                    }
                    if (appNavigated && e.IsSuccess) ClearHistory();
                }
                catch (Exception) { }
            };
            // 页面脚本跑之前先写一个标记：界面一起来就知道自己在不在全屏（右上角该摆哪些按钮）
            try
            {
                webView.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                    "window.__SNCC_FULLSCREEN = " + (fullscreen ? "true" : "false") + ";");
            }
            catch (Exception) { }
            browserReady = true;
            Trace("浏览器内核已就绪");
            // 先显示启动画面（不用等后台服务），服务好了再换成正式界面；服务要是已经好了就跳过画面直接开
            ShowSplash();
            NavigateToApp();
        }

        /** 正式界面自己的地址开头（带端口）；别的地址在正式界面开过以后一律不放行 */
        private string AppUrlStart()
        {
            return "http://127.0.0.1:" + servicePort + "/";
        }

        /** 正式界面开过以后，只许去它自己的地址。鼠标侧键「后退」想退回启动画面、别的页面想把我们带走，都在这里取消 */
        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            try
            {
                if (ShouldCancelNavigation(e.Uri, appNavigated, servicePort)) e.Cancel = true;
            }
            catch (Exception) { }
        }

        /** 这次跳转要不要取消：正式界面开过以后，只许去正式界面自己的地址（带端口）。真正的窗口和 --nav-probe 共用这一条判断 */
        private static bool ShouldCancelNavigation(string url, bool appNavigated, int port)
        {
            if (!appNavigated) return false; // 启动画面那一张还是要开的
            return string.IsNullOrEmpty(url) || !url.StartsWith("http://127.0.0.1:" + port + "/", StringComparison.OrdinalIgnoreCase);
        }

        /** 把内核里的前进后退记录清成只剩当前这一页：启动画面那一条从历史里拿掉，后退就没地方可去 */
        private void ClearHistory()
        {
            try
            {
                webView.CoreWebView2.CallDevToolsProtocolMethodAsync("Page.resetNavigationHistory", "{}");
                Trace("已清掉前进后退记录");
            }
            catch (Exception ex) { Trace("清前进后退记录没成：" + ex.Message); }
        }

        /** 后台服务和浏览器内核都好了才打开正式界面：谁后到谁触发，只开一次 */
        private void NavigateToApp()
        {
            if (!browserReady || servicePort <= 0 || appNavigated) return;
            appNavigated = true;
            Trace("打开正式界面（后台服务端口 " + servicePort + "）");
            webView.CoreWebView2.Navigate("http://127.0.0.1:" + servicePort + "/");
        }

        /** 浏览器内核一起来就先显示启动画面（SplashHtml），不用等后台服务 */
        private void ShowSplash()
        {
            if (appNavigated) return;
            try { webView.CoreWebView2.NavigateToString(SplashHtml()); }
            catch (Exception) { }
        }

        /** 启动画面：一张自带的小网页，不用等后台服务。深色底 + 名字 + 来回扫的细光带（作者 12-17 挑的「极简光带」）。
            ★和 app/index.html 里标记 @sncc-splash 的那几段是同一副样子（样式、结构、对光带位置的那段脚本），
            两处必须一致——app/tests/splashMatch.test.ts 会逐项比；这个方法由 scripts/gen-splash-cs.mjs 从 index.html 生成，
            别手改：要换样子先改 index.html，再跑一遍那个脚本。两份一致，服务起来后从这张切到正式页面时
            才看不出换过（以前这里和页面里的启动画面各长各样，零点三秒、一秒半各跳一回）。
            这里只多一样：中间那块淡入（.32 秒）——上一瞬窗口上只有一块深色底和一行小字 */
        private static string SplashHtml()
        {
            return
                "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>芯工坊</title>" +
                "<style>html,body{margin:0;height:100%;background:#101316}" +
                "#splash{position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#101316;color:#e9e7e1;font-family:\"Segoe UI\",\"Microsoft YaHei UI\",\"PingFang SC\",\"Noto Sans SC\",system-ui,sans-serif;user-select:none;cursor:default;}" +
                "#splash .wrap{display:flex;flex-direction:column;align-items:center;}" +
                "#splash .name{font-size:28px;font-weight:600;letter-spacing:0.32em;text-indent:0.32em;line-height:1.2;}" +
                "#splash .band{position:relative;margin-top:26px;width:180px;height:2px;border-radius:2px;background:rgba(255,255,255,0.1);overflow:hidden;}" +
                "#splash .band::after{content:\"\";position:absolute;top:0;left:-40%;width:40%;height:100%;border-radius:2px;background:linear-gradient(90deg,transparent,rgba(42,168,118,0.9),transparent);animation:sncc-sweep 1.3s ease-in-out infinite;animation-delay:var(--sncc-t0,0ms);}" +
                "#splash .sub{margin-top:20px;font-size:13px;color:#b9bfc7;letter-spacing:0.1em;}" +
                "@keyframes sncc-sweep{0%{left:-40%;}100%{left:100%;}}" +
                "@media (prefers-reduced-motion:reduce){#splash .band::after{animation:none;left:30%;}}" +
                "#splash .wrap{animation:sncc-fadein .32s ease both}@keyframes sncc-fadein{from{opacity:0}to{opacity:1}}</style>" +
                "<script>(function(){document.documentElement.style.setProperty('--sncc-t0',-(Date.now()%1300)+'ms');})();</script></head><body>" +
                "<div id=\"splash\" aria-hidden=\"true\"><div class=\"wrap\"><div class=\"name\">芯工坊</div>" +
                "<div class=\"band\"></div><div class=\"sub\">正在启动……</div></div></div>" +
                "</body></html>";
        }

        // ---------- 不显示窗口的验证（--nav-probe）：按「后退」界面留在原地 ----------

        private static bool navProbeAppNavigated = false;

        /** 等下一次页面加载完（最多 20 秒），回它成没成 */
        private static Task<bool> WaitNavigation(CoreWebView2 core)
        {
            TaskCompletionSource<bool> tcs = new TaskCompletionSource<bool>();
            EventHandler<CoreWebView2NavigationCompletedEventArgs> handler = null;
            handler = delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
            {
                core.NavigationCompleted -= handler;
                try { tcs.TrySetResult(e.IsSuccess); } catch (Exception) { }
            };
            core.NavigationCompleted += handler;
            Task.Delay(20000).ContinueWith(delegate(Task t)
            {
                try { tcs.TrySetResult(false); } catch (Exception) { }
            });
            return tcs.Task;
        }

        /** 网址里取端口；取不出来按 47851 */
        private static int PortOfUrl(string url)
        {
            Uri u;
            if (Uri.TryCreate(url, UriKind.Absolute, out u) && u.Port > 0) return u.Port;
            return 47851;
        }

        /** 排查 / 验证用：SNCC.exe --nav-probe（正式界面的网址放环境变量 SNCC_NAVPROBE_URL，指到一个开发实例）。
            窗口不显示（不进任务栏、透明、摆到屏幕外、从不 Show），不抢单实例的锁，用自己单独的一份内核数据。
            照真窗口的顺序走一遍：贴启动画面 → 开正式界面 → 清前进后退记录；然后按「后退」、再去别的地址，
            看内核是不是还停在正式界面。每一步写进 build\logs\window-probe-日期.log，最后自己退出。 */
        internal static void RunNavProbe()
        {
            probeMode = true;
            string appUrl = Environment.GetEnvironmentVariable("SNCC_NAVPROBE_URL");
            if (string.IsNullOrEmpty(appUrl))
            {
                Trace("nav-probe：没给正式界面的网址（环境变量 SNCC_NAVPROBE_URL）");
                return;
            }
            int port = PortOfUrl(appUrl);
            string urlStart = "http://127.0.0.1:" + port + "/";
            Trace("nav-probe 开始（窗口不显示）：正式界面 " + appUrl);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Form form = new Form();
            form.ShowInTaskbar = false;
            form.Opacity = 0;
            form.FormBorderStyle = FormBorderStyle.None;
            form.StartPosition = FormStartPosition.Manual;
            form.Location = new Point(-30000, -30000);
            form.Size = new Size(900, 700);
            WebView2 wv = new WebView2();
            wv.Dock = DockStyle.Fill;
            form.Controls.Add(wv);
            wv.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
            {
                if (ShouldCancelNavigation(e.Uri, navProbeAppNavigated, port))
                {
                    e.Cancel = true;
                    Trace("nav-probe：拦下一次跳转：" + e.Uri);
                }
            };
            bool started = false;
            Application.Idle += delegate(object sender, EventArgs e)
            {
                if (started) return;
                started = true;
                NavProbeGo(form, wv, appUrl, urlStart);
            };
            Application.Run(form);
            Trace("nav-probe 结束");
        }

        private static async void NavProbeGo(Form form, WebView2 wv, string appUrl, string urlStart)
        {
            bool pass = false;
            string folder = null;
            try
            {
                folder = Path.Combine(Path.GetTempPath(), "sncc-navprobe-" + Guid.NewGuid().ToString("N"));
                IntPtr keep = form.Handle;
                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, folder);
                await wv.EnsureCoreWebView2Async(env);
                CoreWebView2 core = wv.CoreWebView2;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                // 和真窗口一样：先贴启动画面，再开正式界面
                Task<bool> first = WaitNavigation(core);
                core.NavigateToString(SplashHtml());
                bool splashOk = await first;
                Trace("nav-probe：启动画面" + (splashOk ? "已显示" : "没显示出来"));
                navProbeAppNavigated = true;
                Task<bool> second = WaitNavigation(core);
                core.Navigate(appUrl);
                bool appOk = await second;
                Trace("nav-probe：正式界面" + (appOk ? "加载完" : "没加载成"));
                await Task.Delay(2500); // 等界面自己的脚本跑起来
                await core.CallDevToolsProtocolMethodAsync("Page.resetNavigationHistory", "{}");
                await Task.Delay(300);
                string hist = await core.CallDevToolsProtocolMethodAsync("Page.getNavigationHistory", "{}");
                Trace("nav-probe：清完以后的记录：" + hist);
                // ① 按「后退」（鼠标侧键走的就是它）
                core.GoBack();
                await Task.Delay(1500);
                string afterBack = core.Source ?? "";
                string alive = await core.ExecuteScriptAsync("location.href + ' | ' + document.title + ' | ' + (document.querySelector('#root') ? '界面在' : '界面没了')");
                Trace("nav-probe：按「后退」之后还停在 " + afterBack + "；页面里：" + alive);
                // ② 想跳去别的地址
                core.Navigate("about:blank");
                await Task.Delay(1200);
                string afterForeign = core.Source ?? "";
                Trace("nav-probe：想去别的地址之后停在 " + afterForeign);
                pass = splashOk && appOk && afterBack.StartsWith(urlStart, StringComparison.OrdinalIgnoreCase) && afterForeign.StartsWith(urlStart, StringComparison.OrdinalIgnoreCase) && alive.IndexOf("界面在", StringComparison.Ordinal) >= 0;
                Trace("nav-probe：" + (pass ? "通过——按后退、去别的地址，界面都留在原地" : "没通过"));
            }
            catch (Exception ex) { Trace("nav-probe：自己出错了：" + ex.Message); }
            finally
            {
                try { form.Close(); } catch (Exception) { }
                if (folder != null) { try { Directory.Delete(folder, true); } catch (Exception) { } }
            }
        }

        // ---------- 不开窗口的启动验证（--startup-probe） ----------

        /** 排查 / 验证用：SNCC.exe --startup-probe。
            不开窗口、不抢单实例的锁、不碰正在用的正式实例（起始端口用环境变量 SNCC_PROBE_PORT，默认 47930；
            服务进程继承本进程的环境变量，所以它就听这个口，实验文件夹也指到一个没人用的临时目录）。
            只走一遍「找服务 → 起服务 → 等它开口」，每一步的时间写进 build\logs\window-probe-日期.log，
            最后收掉自己起的那个服务再退出。改了启动流程（FindOpenPort / WaitServicePort / EnsureService）就跑一次它：
                desktop\stage\SNCC.exe --startup-probe      （编到 stage 的办法见 desktop\build.ps1 的 -OutDir） */
        internal static void RunStartupProbe()
        {
            probeMode = true;
            DecideMode(); // 和真开软件一样按环境变量定模式（验 U 盘模式时给 SNCC_DATA_DIR 指一个临时目录，别在工程里造 data 文件夹）
            int p;
            if (!int.TryParse(Environment.GetEnvironmentVariable("SNCC_PROBE_PORT"), out p) || p < 1024 || p > 65535) p = 47930;
            Environment.SetEnvironmentVariable("SNCC_PROJECTS_DIR", Path.Combine(Path.GetTempPath(), "sncc-probe-projects"));
            Stopwatch sw = Stopwatch.StartNew();
            Trace("probe 开始（不开窗口）：端口从 " + p + " 起");
            SnccWindow w = new SnccWindow();
            string failMsg = "";
            int port = -1;
            // 一段一段往下找没人用的端口段（每段 PortCount 个口）。段里本来就有别人的服务（同时开着的开发实例）就换下一段，
            // 绝不去动别人的：probe 只收自己起的那个服务（12-17 它把 47934 上一个开发实例的服务当成自己的关掉了）
            for (int block = 0; block < 8; block++)
            {
                // 上一段没等到（超时 / 没认出来）时它拉起的那个服务还活着：先收掉，别一段一段往下漏（12-17 第一遍就漏了四个）
                w.StopOwnServiceForProbe(-1);
                StartPort = p + block * (PortCount + 1);
                Environment.SetEnvironmentVariable("SNCC_PORT", StartPort.ToString());
                port = w.EnsureService(out failMsg);
                if (port > 0 && w.serviceProcess != null) break;
                if (port > 0) Trace("probe：端口 " + port + " 上本来就有别人的服务，不动它，换一段再试");
                port = -1;
            }
            Trace("probe：" + (port > 0 ? "自己起的服务已就绪（端口 " + port + "）" : "没起来。" + failMsg));
            if (port > 0)
            {
                w.StopOwnServiceForProbe(port);
                Trace("probe：自己起的服务已收掉");
            }
            Trace("probe 结束，共 " + sw.ElapsedMilliseconds + " 毫秒");
        }

        /** probe 收尾：请自己起的那个服务退出（和界面里「退出芯工坊」走的是同一个接口）；它不退就只结束自己起的这一个。
            没有自己起的服务（这一段端口上本来就有别人的）就什么都不做——别人的服务不归 probe 管 */
        private void StopOwnServiceForProbe(int port)
        {
            if (serviceProcess == null || serviceProcess.HasExited) return;
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/shutdown");
                req.Method = "POST";
                req.ContentType = "application/json";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.Proxy = null;
                byte[] body = Encoding.UTF8.GetBytes("{}");
                req.ContentLength = body.Length;
                using (Stream s = req.GetRequestStream()) s.Write(body, 0, body.Length);
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) { }
            }
            catch (Exception) { }
            try
            {
                if (serviceProcess != null && !serviceProcess.WaitForExit(3000)) serviceProcess.Kill();
            }
            catch (Exception) { }
        }

        // ---------- 全屏 ⇄ 小窗口 ----------
        // 进出全屏的摆放逻辑（EnterFullscreen / SetFullscreen）在 WindowPlacement.cs（partial 类的另一半）；
        // 这里只留跟界面打招呼的那一下——它摸的是 webView，离开 WebView2 就没法活

        private void PostFullscreenState()
        {
            try { webView.CoreWebView2.PostWebMessageAsString(fullscreen ? "sncc:fullscreen-on" : "sncc:fullscreen-off"); }
            catch (Exception) { }   // 界面还没起来：它起来后会自己来问（sncc:get-fullscreen）
        }

        // 小窗口状态的标题栏用深色，和界面一个色调、不发白。老系统不认这个属性，忽略了就行
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                int dark = 1;
                DwmSetWindowAttribute(Handle, 20, ref dark, 4);   // DWMWA_USE_IMMERSIVE_DARK_MODE
            }
            catch (Exception) { }
        }

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        // ---------- 本机服务的健康检查 ----------

        /** 20 个口里连得上的挨个查：是不是芯工坊的服务、是不是同一种模式（普通 / 便携且同一个数据目录，见 ProbeService）。
         *  回第一个对得上的；没有回 -1 */
        private static int FindServicePort()
        {
            int[] open = FindOpenPorts(250);
            for (int i = 0; i < open.Length; i++)
            {
                ServiceKind kind = ProbeService(open[i]);
                if (kind == ServiceKind.Match) return open[i];
                if (kind == ServiceKind.OtherMode)
                    Trace("端口 " + open[i] + " 上是另一种模式的芯工坊服务，不搭它，自己起一个");
            }
            return -1;
        }

        /** 20 个端口同时发起连接，等到有端口连上（或过了 waitMs 毫秒），回所有连得上的（从小到大）；没有回空。
         *  本机上有人听的端口 2 毫秒就连上；没人听的要两秒左右才说“连不上”，所以别死等。
         *  用 WaitAny 等全部句柄：排在后面的端口先连上也能立刻发现（以前按顺序一个等一个，前面的口没人听就把时间耗光） */
        private static int[] FindOpenPorts(int waitMs)
        {
            TcpClient[] clients = new TcpClient[PortCount];
            IAsyncResult[] pending = new IAsyncResult[PortCount];
            bool[] open = new bool[PortCount];
            int[] openPorts = new int[0];
            try
            {
                for (int i = 0; i < PortCount; i++)
                {
                    clients[i] = new TcpClient();
                    pending[i] = clients[i].BeginConnect(IPAddress.Loopback, StartPort + i, null, null);
                }
                DateTime until = DateTime.UtcNow.AddMilliseconds(waitMs);
                List<WaitHandle> handles = new List<WaitHandle>();
                List<int> index = new List<int>();
                for (int i = 0; i < PortCount; i++)
                {
                    handles.Add(pending[i].AsyncWaitHandle);
                    index.Add(i);
                }
                while (handles.Count > 0)
                {
                    int left = (int)(until - DateTime.UtcNow).TotalMilliseconds;
                    if (left <= 0) break;
                    int k = WaitHandle.WaitAny(handles.ToArray(), left);
                    if (k == WaitHandle.WaitTimeout) break;
                    open[index[k]] = clients[index[k]].Connected;
                    handles.RemoveAt(k);
                    index.RemoveAt(k);
                }
                List<int> found = new List<int>();
                for (int i = 0; i < PortCount; i++)
                {
                    if (open[i]) found.Add(StartPort + i);
                }
                openPorts = found.ToArray();
            }
            catch (Exception) { }
            finally
            {
                for (int i = 0; i < PortCount; i++)
                {
                    try { if (clients[i] != null) clients[i].Close(); }
                    catch (Exception) { }
                }
            }
            return openPorts;
        }

        /** 等自己刚拉起的服务开口。
         *  以前这里每一轮都做完整的健康检查、一轮没等到就睡 300 毫秒：服务其实 100 毫秒就起来了，
         *  却要白等半秒多；健康检查里还要同步去问编译器、烧录工具的版本（130 毫秒）。
         *  作者 12-17 日志：从拉起到“就绪”每次都是 980 毫秒左右。现在只等端口开口，轮询也密了 */
        private int WaitServicePort()
        {
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(PollBudgetMs);
            while (DateTime.UtcNow < deadline)
            {
                // 自己起的服务中途退了：别傻等 20 秒
                try
                {
                    if (serviceProcess != null && serviceProcess.HasExited)
                    {
                        Trace("后台服务进程退出了（退出码 " + serviceProcess.ExitCode + "）");
                        return -1;
                    }
                }
                catch (Exception) { }
                int[] open = FindOpenPorts(FastWaitMs);
                for (int i = 0; i < open.Length; i++)
                {
                    if (ProbeService(open[i]) == ServiceKind.Match) return open[i];
                }
                Thread.Sleep(FastSleepMs);
            }
            return -1;
        }

        /** 一个端口上的服务是什么：不是芯工坊 / 是芯工坊但另一种模式 / 对得上（同一种模式，能用） */
        private enum ServiceKind { NotSncc, OtherMode, Match }

        private static bool IsHealthy(int port)
        {
            return ProbeService(port) == ServiceKind.Match;
        }

        /** 问 /api/health。模式规矩（12-17 U 盘模式）：普通窗口只认普通服务；U 盘模式的窗口只认「便携 + 同一个数据目录」的服务。
         *  以前不分：正式版开着的时候打开 U 盘启动器，新窗口就搭在正式版的服务上，根本不在 U 盘模式里（进度不进 U 盘）。
         *  旧版本的服务不报 portable 字段，按普通模式算 */
        private static ServiceKind ProbeService(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                req.Method = "GET";
                req.Timeout = 800;
                req.ReadWriteTimeout = 800;
                req.Proxy = null;                     // 本机地址不过系统代理
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (Stream s = resp.GetResponseStream())
                using (StreamReader r = new StreamReader(s, Encoding.UTF8))
                {
                    string json = r.ReadToEnd();
                    if (ExtractJsonStringField(json, "app") != "sncc") return ServiceKind.NotSncc;
                    return SameMode(json) ? ServiceKind.Match : ServiceKind.OtherMode;
                }
            }
            catch (Exception)
            {
                return ServiceKind.NotSncc;
            }
        }

        /** 这个服务的模式和本窗口一样不一样（规矩见 ProbeService） */
        private static bool SameMode(string json)
        {
            if (portableDataDir == null) return !ExtractJsonBoolField(json, "portable");
            if (!ExtractJsonBoolField(json, "portable")) return false;
            string dir = ExtractJsonStringField(json, "dataDir");
            if (dir == null) return false;
            try
            {
                return string.Equals(Path.GetFullPath(dir).TrimEnd('\\'), Path.GetFullPath(portableDataDir).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception) { return false; }
        }

        // 从很小的一段 JSON 里取一个 true / false 字段的值（够 /api/health 的 portable 用）
        private static bool ExtractJsonBoolField(string json, string key)
        {
            if (json == null) return false;
            string needle = "\"" + key + "\"";
            int i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return false;
            int colon = json.IndexOf(':', i + needle.Length);
            if (colon < 0) return false;
            int j = colon + 1;
            while (j < json.Length && char.IsWhiteSpace(json[j])) j++;
            return json.Length - j >= 4 && string.CompareOrdinal(json, j, "true", 0, 4) == 0;
        }

        // 从很小的一段 JSON 里取一个字符串字段的值（够 /api/health 用，不引整个 JSON 库）。
        // 转义取被转义的那个字符：路径里的 \\ 还原成一个反斜杠（以前把一对反斜杠整个跳掉，U 盘模式的数据目录永远对不上，12-17）。
        // \uXXXX 这种用不着：服务写 JSON 时不转义中文
        private static string ExtractJsonStringField(string json, string key)
        {
            if (json == null) return null;
            string needle = "\"" + key + "\"";
            int i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return null;
            int colon = json.IndexOf(':', i + needle.Length);
            if (colon < 0) return null;
            int j = colon + 1;
            while (j < json.Length && char.IsWhiteSpace(json[j])) j++;
            if (j >= json.Length || json[j] != '"') return null;
            StringBuilder sb = new StringBuilder();
            for (int k = j + 1; k < json.Length; k++)
            {
                char c = json[k];
                if (c == '\\' && k + 1 < json.Length) { k++; sb.Append(json[k]); continue; }
                if (c == '"') return sb.ToString();
                sb.Append(c);
            }
            return null;
        }

        // ---------- 找 node ----------

        private static string ProjectRoot()
        {
            // exe 固定在 <工程根>\desktop\bin\ 下
            return Path.GetFullPath(Path.Combine(Application.StartupPath, "..", ".."));
        }

        private static string FindNodeOnPath()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo("where.exe", "node");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process p = Process.Start(psi))
                {
                    string line = p.StandardOutput.ReadLine();
                    if (!p.WaitForExit(3000)) { try { p.Kill(); } catch (Exception) { } }
                    if (!string.IsNullOrWhiteSpace(line)) return line.Trim();
                }
            }
            catch (Exception) { }
            return null;
        }

        private static string FindInstalledNode()
        {
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string[] candidates = new string[]
            {
                Path.Combine(pf, "nodejs", "node.exe"),
                Path.Combine(pf86, "nodejs", "node.exe")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }
            return null;
        }

        // ---------- 关窗：让服务退出 ----------

        private void OnFormClosed(object sender, FormClosedEventArgs e)
        {
            if (servicePort > 0)
            {
                PostShutdown(servicePort);
            }
            else if (weStartedService && serviceProcess != null && !serviceProcess.HasExited)
            {
                // 服务还没来得及报健康就被关窗了：只结束我们自己起的这个子进程
                try { serviceProcess.Kill(); } catch (Exception) { }
            }
        }

        private static void PostShutdown(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/shutdown");
                req.Method = "POST";
                req.ContentType = "application/json";     // 服务只认 JSON 请求，别的会被拒掉
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.Proxy = null;
                byte[] body = Encoding.UTF8.GetBytes("{}");
                req.ContentLength = body.Length;
                using (Stream s = req.GetRequestStream()) { s.Write(body, 0, body.Length); }
                using (req.GetResponse()) { }
            }
            catch (Exception) { }   // 服务可能已经自己退了，无所谓
        }

        // ---------- 单实例：把已有窗口拉到前台 ----------

        public static void BringExistingToFront()
        {
            IntPtr hwnd = FindWindow(null, Title);
            if (hwnd != IntPtr.Zero)
            {
                if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);
                return;
            }
            MessageBox.Show(portableDataDir != null ? "芯工坊 SNCC（U盘模式）已经在运行。" : "芯工坊 SNCC 已经在运行。", "芯工坊 SNCC",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        /** 按环境变量算这个窗口的数据目录（规矩见 portableDataDir 那段注释）；算不出来 / 路径不合法当普通模式 */
        private static string PortableDataDir(string root)
        {
            try
            {
                string dir = Environment.GetEnvironmentVariable("SNCC_DATA_DIR");
                if (!string.IsNullOrEmpty(dir)) return Path.GetFullPath(dir);
                string flag = Environment.GetEnvironmentVariable("SNCC_PORTABLE");
                if (string.IsNullOrEmpty(flag)) return null;
                string f = flag.Trim().ToLowerInvariant();
                if (f != "1" && f != "true" && f != "yes" && f != "on") return null;
                return Path.GetFullPath(Path.Combine(root, "data"));
            }
            catch (Exception) { return null; }
        }

        private const int SW_RESTORE = 9;

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr FindWindow(string className, string windowTitle);
        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int cmd);
        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        // 高分辨率换算（UiScale / ScalePx / ScaleSize）和窗口位置记忆（RestoreWindowPlacement /
        // FitToScreen / SaveWindowPlacement）也都在 WindowPlacement.cs 里

        // ---------- 出错提示 ----------

        private void UiFatal(string message)
        {
            try
            {
                BeginInvoke((Action)(delegate
                {
                    MessageBox.Show(this, message, "芯工坊 SNCC",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    Close();
                }));
            }
            catch (Exception) { }   // 窗口已经关了就不用再提示了
        }
    }
}
