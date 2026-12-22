// 芯工坊 SNCC 安装程序的窗口（引擎在 Setup.cs）。
// 一页选装到哪 → 一页进度 → 一页结果。卸载用同一个窗口，换了字。
// 文字照 work\Q\copy-style-guide.md：短句，先说要做的，不哄不吓，不用破折号和分号。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

internal sealed class WizardForm : Form
{
    private const int W = 520;
    private const int H = 376;
    private static readonly Color ink = Color.FromArgb(32, 32, 32);
    private static readonly Color gray = Color.FromArgb(110, 110, 110);

    private readonly Options opt;
    private readonly bool isUninstall;
    private readonly Engine.PayloadInfo info;
    private readonly Font bodyFont = new Font("Microsoft YaHei UI", 9f);
    private readonly Font titleFont = new Font("Microsoft YaHei UI", 15.75f, FontStyle.Bold);
    private readonly Font bigFont = new Font("Microsoft YaHei UI", 14f, FontStyle.Bold);
    private string installDir;
    private string installedVersion;
    private int exitCode = 1;
    private CancellationTokenSource cts;
    private bool working;
    private bool shotMode;
    private string lastWarning;   // 装好了但有一样附带的东西没成时，给用户看的那句话

    private Panel root, page1, page2, page3;
    private PictureBox picIcon;
    private Label lblTitle, lblVersion, lblLead, lblTo, lblNote, lblStatus, lblDetail, lblDone, lblMore;
    private TextBox txtDir;
    private Button btnBrowse, btnPrimary, btnSecondary;
    private CheckBox chkDesktop, chkSongs, chkLaunch;
    private FlatBar bar;
    private float uiScale = 1f;

    /** 放大以后再挪控件，坐标要过这一道（上面的坐标都是按 100% 写的） */
    private int S(int v)
    {
        return (int)Math.Round(v * uiScale);
    }

    public int ExitCode
    {
        get { return exitCode; }
    }

    public WizardForm(Options o, bool uninstall, Engine.PayloadInfo payload)
    {
        opt = o;
        isUninstall = uninstall;
        string foundVersion = null;
        info = payload ?? (uninstall ? new Engine.PayloadInfo() : Engine.Peek());
        if (uninstall)
        {
            // 卸载程序就放在软件文件夹里：它在哪，软件就在哪
            installDir = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory).TrimEnd('\\');
        }
        else
        {
            installDir = o.Dir != null
                ? Engine.ResolveDir(o.Dir)
                : (Engine.FindInstalled(o.RegTest, out foundVersion) ?? Engine.DefaultDir());
        }
        installedVersion = foundVersion;
        BuildUi();
        ShowFirst();
        ScaleForScreen();
    }

    // ---------- 摆东西（按 96 DPI 摆，AutoScaleMode.Dpi 按屏幕放大） ----------

    private void BuildUi()
    {
        Text = (isUninstall ? "卸载 " : "安装 ") + Engine.Product;
        // 不用 WinForms 的自动缩放（窗口还没显示出来时它量的倍数不准，控件没放大、字却已经按 150% 画了）。
        // 和软件主窗口一个做法：自己量这个窗口的缩放倍数，自己把控件放大，见 ScaleForScreen()
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(W, H);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        KeyPreview = true;
        SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint, true);

        List<Control> top = new List<Control>();
        Stream ico = Assembly.GetExecutingAssembly().GetManifestResourceStream("sncc.ico");
        if (ico != null)
        {
            using (ico)
            {
                Icon = new Icon(ico);
                ico.Position = 0;
                picIcon = new PictureBox();
                picIcon.Bounds = new Rectangle(24, 22, 48, 48);
                picIcon.Image = new Icon(ico, 48, 48).ToBitmap();
                picIcon.SizeMode = PictureBoxSizeMode.CenterImage;
                top.Add(picIcon);
            }
        }

        lblTitle = MkLabel(86, 20, 400, 34, titleFont, ink);
        lblTitle.Text = Engine.Product;
        lblVersion = MkLabel(88, 60, 200, 20, bodyFont, gray);
        lblVersion.Text = "版本 " + Engine.Version;
        top.Add(lblTitle);
        top.Add(lblVersion);

        // 第 1 页：装到哪
        page1 = NewPage();
        lblLead = MkLabel(0, 0, 472, 46, bodyFont, ink);
        lblTo = MkLabel(0, 54, 300, 20, bodyFont, gray);
        lblTo.Text = "装到这个文件夹";
        txtDir = new TextBox();
        txtDir.Bounds = new Rectangle(0, 78, 396, 23);
        txtDir.ReadOnly = true;
        txtDir.Font = bodyFont;
        txtDir.BackColor = Color.White;
        btnBrowse = new Button();
        btnBrowse.Bounds = new Rectangle(406, 76, 66, 27);
        btnBrowse.Text = "更改…";
        btnBrowse.Font = bodyFont;
        btnBrowse.Click += delegate { Browse(); };
        chkDesktop = new CheckBox();
        chkDesktop.Bounds = new Rectangle(0, 118, 320, 24);
        chkDesktop.Text = "在桌面放一个图标";
        chkDesktop.Font = bodyFont;
        chkSongs = new CheckBox();
        chkSongs.Bounds = new Rectangle(0, 62, 440, 24);
        chkSongs.Text = "我放进 music-local 的歌也一起删掉";
        chkSongs.Font = bodyFont;
        lblNote = MkLabel(0, 152, 472, 50, bodyFont, gray);
        page1.Controls.AddRange(new Control[] { lblLead, lblTo, txtDir, btnBrowse, chkDesktop, chkSongs, lblNote });

        // 第 2 页：进度（条是自己画的：系统自带的进度条在「画图核对」里画不出已装的那一段）
        page2 = NewPage();
        lblStatus = MkLabel(0, 12, 472, 24, bodyFont, ink);
        bar = new FlatBar();
        bar.Bounds = new Rectangle(0, 46, 472, 22);
        lblDetail = MkLabel(0, 82, 472, 100, bodyFont, gray);
        page2.Controls.AddRange(new Control[] { lblStatus, bar, lblDetail });

        // 第 3 页：结果
        page3 = NewPage();
        lblDone = MkLabel(0, 6, 472, 40, bigFont, ink);
        chkLaunch = new CheckBox();
        chkLaunch.Bounds = new Rectangle(2, 54, 320, 24);
        chkLaunch.Text = "现在打开芯工坊";
        chkLaunch.Font = bodyFont;
        lblMore = MkLabel(0, 92, 472, 108, bodyFont, gray);
        page3.Controls.AddRange(new Control[] { lblDone, chkLaunch, lblMore });

        Panel line = new Panel();
        line.Bounds = new Rectangle(0, 304, W, 1);
        line.BackColor = Color.FromArgb(225, 225, 225);
        Panel footer = new Panel();
        footer.Bounds = new Rectangle(0, 305, W, 71);
        footer.BackColor = Color.FromArgb(240, 240, 240);
        btnSecondary = new Button();
        btnSecondary.Bounds = new Rectangle(408, 21, 88, 29);
        btnSecondary.Text = "取消";
        btnSecondary.Font = bodyFont;
        btnSecondary.Click += delegate { Secondary(); };
        btnPrimary = new Button();
        btnPrimary.Bounds = new Rectangle(312, 21, 88, 29);
        btnPrimary.Font = bodyFont;
        btnPrimary.Click += delegate { Primary(); };
        footer.Controls.AddRange(new Control[] { btnSecondary, btnPrimary });

        root = new Panel();
        root.Bounds = new Rectangle(0, 0, W, H);
        root.BackColor = Color.White;
        root.Controls.AddRange(top.ToArray());
        root.Controls.AddRange(new Control[] { page1, page2, page3, line, footer });
        Controls.Add(root);

        AcceptButton = btnPrimary;
        CancelButton = btnSecondary;
        KeyDown += delegate(object s, KeyEventArgs e)
        {
            if (e.KeyCode == Keys.Escape)
            {
                e.Handled = true;
                Secondary();
            }
        };
        FormClosing += delegate(object s, FormClosingEventArgs e)
        {
            if (!working) return;
            // 正在装 / 正在卸载：先问一句，确认停下了就等活自己收尾，Done() 会把窗口关掉
            e.Cancel = true;
            AskCancel();
        };
    }

    private Panel NewPage()
    {
        Panel p = new Panel();
        p.Bounds = new Rectangle(24, 92, 472, 208);
        p.BackColor = Color.White;
        return p;
    }

    /**
     * 按屏幕缩放把控件放大。上面的坐标都是按 100% 摆的；4K 屏开 150% 时要放大 1.5 倍。
     * 字体是按点数写的，系统自己会按屏幕放大，这里不用管。倍数是从这个窗口自己的设备上下文量的，
     * 画字用的是同一个来源，所以控件和字一定对得上。
     */
    private void ScaleForScreen()
    {
        float s;
        using (Graphics g = CreateGraphics()) s = g.DpiX / 96f;
        uiScale = s;
        if (s < 0.99f || s > 1.01f) Scale(new SizeF(s, s));
        Log.Line("屏幕缩放 " + s.ToString("0.##") + "×，窗口 " + ClientSize.Width + "×" + ClientSize.Height);
    }

    private static Label MkLabel(int x, int y, int w, int h, Font f, Color c)
    {
        Label l = new Label();
        l.Bounds = new Rectangle(x, y, w, h);
        l.Font = f;
        l.ForeColor = c;
        l.BackColor = Color.Transparent;
        return l;
    }

    // ---------- 三页之间换 ----------

    private void ShowPage(Panel p)
    {
        page1.Visible = p == page1;
        page2.Visible = p == page2;
        page3.Visible = p == page3;
        if (p != page1) ActiveControl = btnPrimary;
    }

    private void Buttons(string primary, string secondary)
    {
        btnPrimary.Text = primary ?? "";
        btnPrimary.Visible = primary != null;
        btnSecondary.Text = secondary ?? "";
        btnSecondary.Visible = secondary != null;
        btnSecondary.Enabled = true;
    }

    private void ShowFirst()
    {
        string mb = ((info.Bytes + 999999) / 1000000).ToString();
        if (isUninstall)
        {
            if (!shotMode && !File.Exists(Path.Combine(installDir, Engine.UninstallerName)) && !Directory.Exists(Path.Combine(installDir, "service")))
            {
                // 卸载程序被单独拷到别的地方跑了，这里本来就没有芯工坊
                ShowResult(null, "这里已经没有芯工坊了。");
                exitCode = 0;
                return;
            }
            ShowPage(page1);
            lblLead.Text = "卸载以后，实验和设置不会动。";
            int songs = shotMode ? 12 : Engine.UserSongs(installDir);
            chkSongs.Visible = songs > 0;
            chkSongs.Checked = false;
            lblNote.Text = songs > 0 ? "music-local 里现在有 " + songs + " 个文件。" : "";
            lblNote.Location = new Point(0, S(96));
            lblTo.Visible = false;
            txtDir.Visible = false;
            btnBrowse.Visible = false;
            chkDesktop.Visible = false;
            Buttons("卸载", "取消");
            return;
        }

        ShowPage(page1);
        chkSongs.Visible = false;
        lblTo.Visible = true;
        lblNote.Location = new Point(0, S(152));
        string v = Engine.Version;
        string lead;
        string primary;
        if (installedVersion == null)
        {
            lead = "装到这台电脑上。以后双击桌面图标就能用。";
            primary = "安装";
        }
        else if (Compare(installedVersion, v) == 0)
        {
            lead = "这台电脑上已经装了 " + v + "。可以重装一次。";
            primary = "重新安装";
        }
        else if (Compare(installedVersion, v) > 0)
        {
            lead = "这台电脑上装的 " + installedVersion + " 比这个安装包新。";
            primary = "仍要安装";
        }
        else
        {
            lead = "这台电脑上装的是 " + installedVersion + "。现在换成 " + v + "，实验和设置不会动。";
            primary = "升级";
            Text = "升级 " + Engine.Product;
        }
        lblLead.Text = lead;
        lblNote.Text = "大约要 " + mb + " MB 空间。";
        txtDir.Text = installDir;
        txtDir.SelectionStart = txtDir.TextLength;
        txtDir.ScrollToCaret();
        chkDesktop.Checked = !opt.NoDesktopIcon;
        Buttons(primary, "取消");
    }

    // ---------- 按钮 ----------

    private void Primary()
    {
        if (working) return;
        if (page1.Visible) Start();
        else if (page3.Visible) Finish();
    }

    private void Secondary()
    {
        if (working)
        {
            AskCancel();
            return;
        }
        if (page3.Visible)
        {
            Finish();
            return;
        }
        exitCode = 2; // 还没开始就关了
        Close();
    }

    private void Finish()
    {
        if (!isUninstall && exitCode == 0 && chkLaunch.Visible && chkLaunch.Checked)
        {
            try
            {
                Engine.StartApp(installDir);
            }
            catch (Exception ex)
            {
                Log.Line("没打开：" + ex.Message);
            }
        }
        Close();
    }

    private void Browse()
    {
        using (FolderBrowserDialog d = new FolderBrowserDialog())
        {
            d.Description = "选一个文件夹，芯工坊会装在它里面的「芯工坊 SNCC」文件夹里";
            string cur = installDir;
            try
            {
                if (string.Equals(Path.GetFileName(cur), Engine.Product, StringComparison.OrdinalIgnoreCase)) cur = Path.GetDirectoryName(cur);
            }
            catch
            {
                cur = null;
            }
            if (cur != null && Directory.Exists(cur)) d.SelectedPath = cur;
            if (d.ShowDialog(this) != DialogResult.OK) return;
            string dir;
            try
            {
                dir = Engine.ResolveDir(d.SelectedPath);
            }
            catch (Engine.Fail f)
            {
                MessageBox.Show(this, f.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (dir.Length + 1 + info.MaxPath > 240)
            {
                MessageBox.Show(this, "这个位置太深了。\n选一个靠外的文件夹。", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            installDir = dir;
            txtDir.Text = dir;
            txtDir.SelectionStart = txtDir.TextLength;
            txtDir.ScrollToCaret();
        }
    }

    private void AskCancel()
    {
        string ask = isUninstall
            ? "现在停下吗？\n停下的地方不再动了，以后可以再卸载一次。"
            : "现在停下吗？\n装到一半的芯工坊用不了，以后可以重装。";
        DialogResult r = MessageBox.Show(this, ask, Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
        if (r != DialogResult.Yes || cts == null) return;
        cts.Cancel();
        btnSecondary.Enabled = false;
        lblStatus.Text = "正在停下…";
    }

    // ---------- 干活 ----------

    private void Start()
    {
        if (Engine.AppIsRunning(installDir))
        {
            MessageBox.Show(this, Engine.MsgInUse, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        bool uni = isUninstall;
        // 不问控件「你可见吗」（同 ShowResult 里说的道理）：按模式定。看不见的那个勾一开始就是没勾上的。
        bool delSongs = uni && chkSongs.Checked;
        bool desk = !uni && chkDesktop.Checked;
        bool menu = !opt.NoStartMenu;
        string dir = installDir;
        string regTest = opt.RegTest;
        Exception[] error = new Exception[1];
        bool[] fresh = new bool[1];
        string[] warn = new string[1];
        CancellationToken token;
        working = true;
        cts = new CancellationTokenSource();
        token = cts.Token;
        ShowPage(page2);
        Buttons(null, "取消");
        lblStatus.Text = uni ? "正在卸载… 0%" : "正在装… 0%";
        bar.Value = 0;
        lblDetail.Text = "";
        IProgress<ProgressInfo> prog = new Progress<ProgressInfo>(Report);
        Thread t = new Thread(delegate()
        {
            try
            {
                if (uni) Engine.Uninstall(dir, delSongs, regTest, token, prog);
                else Engine.Install(dir, desk, menu, regTest, token, prog, out fresh[0], out warn[0]);
            }
            catch (Exception ex)
            {
                error[0] = ex;
            }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.IsBackground = true;
        t.Start();
        System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
        timer.Interval = 100;
        timer.Tick += delegate
        {
            if (t.IsAlive) return;
            timer.Stop();
            timer.Dispose();
            working = false;
            lastWarning = warn[0];
            Done(error[0]);
        };
        timer.Start();
    }

    private void Report(ProgressInfo p)
    {
        int v = p.Percent;
        if (v < 0) v = 0;
        if (v > 100) v = 100;
        bar.Value = v;
        lblStatus.Text = (isUninstall ? "正在卸载… " : "正在装… ") + v + "%";
        lblDetail.Text = p.Detail ?? "";
    }

    private void Done(Exception error)
    {
        if (error == null)
        {
            ShowResult(null, null);
            // 软件装好了，只是桌面图标 / 开始菜单 / 「应用和功能」那一行有一样没成：提醒一句从哪打开
            if (!isUninstall && lastWarning != null) lblMore.Text = lastWarning;
            return;
        }
        if (error is OperationCanceledException)
        {
            exitCode = 2;
            Close();
            return;
        }
        Log.Line("没成：" + error);
        Engine.Fail f = error as Engine.Fail;
        if (f != null)
        {
            exitCode = f.InUse ? 3 : 1;
            ShowResult(f.Message, null);
        }
        else
        {
            exitCode = 1;
            ShowResult("出了个错。", null);
        }
    }

    /** failText = null 是成了；headline 不给就按成没成自己定 */
    private void ShowResult(string failText, string headline)
    {
        ShowPage(page3);
        chkLaunch.Visible = false;
        lblMore.Text = "";
        // 这里不问控件「你可见吗」（chkLaunch.Visible）：窗口还没显示出来的时候它一律答「看不见」，位置就会摆错（13-21 画图时看出来的）。自己记。
        bool launch = !isUninstall && !opt.NoLaunch;
        if (failText == null)
        {
            if (headline == null) exitCode = 0;
            lblDone.Text = headline ?? (isUninstall ? "卸载好了。" : "装好了。");
            if (isUninstall)
            {
                string left = "";
                string songs = Path.Combine(installDir, "music-local");
                string data = Path.Combine(installDir, "data");
                if (Directory.Exists(songs)) left = songs;
                if (Directory.Exists(data)) left = left.Length > 0 ? left + "\n" + data : data;
                if (left.Length > 0) lblMore.Text = "这些还留着，没动：\n" + left;
            }
            else if (launch)
            {
                chkLaunch.Visible = true;
                chkLaunch.Checked = true;
            }
            Buttons("完成", null);
            lblMore.Location = new Point(0, S(launch ? 92 : 60));
            return;
        }
        lblDone.Text = headline ?? (isUninstall ? "没卸载成。" : "没装成。");
        lblMore.Text = failText + "\n记录在这个文件里：\n" + (Log.Path ?? "（没有日志文件）");
        Buttons("关闭", null);
        lblMore.Location = new Point(0, S(60));
    }

    /** 比版本号：a<b 回 -1，相等 0，a>b 回 1。只认数字，认不出的那一段当 0 */
    private static int Compare(string a, string b)
    {
        string[] x = (a ?? "").Split('.');
        string[] y = (b ?? "").Split('.');
        int n = Math.Max(x.Length, y.Length);
        for (int i = 0; i < n; i++)
        {
            int xa = 0, yb = 0;
            if (i < x.Length) int.TryParse(x[i], out xa);
            if (i < y.Length) int.TryParse(y[i], out yb);
            if (xa != yb) return xa < yb ? -1 : 1;
        }
        return 0;
    }

    // ---------- --shot 用：把窗口摆成某一步的样子，开在屏幕外面画一张图，不出现在人眼前 ----------

    /** 只给画图用：窗口不抢焦点 */
    protected override bool ShowWithoutActivation
    {
        get { return shotMode; }
    }

    /**
     * 画图用，不显示窗口：窗口已经按屏幕缩放摆好（ScaleForScreen），直接画出来存成 png。
     * 画的是 root 这一块（窗口里面的内容，不含标题栏），不经过标题栏，所以不用把窗口显示出来。
     */
    /** 把这一页画成图（窗口不显示）。画的是窗口里面的内容，不含标题栏 */
    public Bitmap Render()
    {
        shotMode = true;
        Panel r = (Panel)Controls[0];
        CreateHandles(r);
        Bitmap b = new Bitmap(r.Width, r.Height);
        r.DrawToBitmap(b, new Rectangle(0, 0, r.Width, r.Height));
        Close();
        return b;
    }

    public void RenderToFile(string file)
    {
        using (Bitmap b = Render())
        {
            b.Save(file, System.Drawing.Imaging.ImageFormat.Png);
        }
        Log.Line("画了一张图：" + file);
    }

    private static void CreateHandles(Control c)
    {
        IntPtr h = c.Handle;
        foreach (Control x in c.Controls) CreateHandles(x);
    }

    public void SetShotState(string state)
    {
        shotMode = true;
        if (state == "upgrade")
        {
            installedVersion = "0.4.1";
            ShowFirst();
            return;
        }
        if (state == "doing")
        {
            ShowFirst();
            ShowPage(page2);
            Buttons(null, "取消");
            lblStatus.Text = isUninstall ? "正在卸载… 38%" : "正在装… 38%";
            bar.Value = 38;
            lblDetail.Text = @"app\dist\assets\index-Bq3kD2.js";
            return;
        }
        if (state == "done")
        {
            ShowFirst();
            ShowResult(null, null);
            if (isUninstall) lblMore.Text = "这些还留着，没动：\nC:\\Users\\老师\\AppData\\Local\\Programs\\芯工坊 SNCC\\music-local";
            return;
        }
        if (state == "fail")
        {
            ShowFirst();
            ShowResult("这个盘空间不够，还差大约 130 MB。\n点「更改」换一个盘。", null);
            return;
        }
        ShowFirst();
    }
}

/** 进度条，自己画的：灰底、一条绿（和图标一个色）。系统自带那个在这种「不出窗口画图」里画不出进度 */
internal sealed class FlatBar : Control
{
    private int value;
    private int maximum = 100;
    private static readonly Color track = Color.FromArgb(233, 233, 233);
    private static readonly Color fill = Color.FromArgb(31, 158, 138);
    private static readonly Color edge = Color.FromArgb(205, 205, 205);

    public FlatBar()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        BackColor = track;
    }

    public int Maximum
    {
        get { return maximum; }
        set
        {
            maximum = Math.Max(1, value);
            Invalidate();
        }
    }

    public int Value
    {
        get { return this.value; }
        set
        {
            this.value = Math.Max(0, Math.Min(maximum, value));
            Invalidate();
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        int w = Width - 2;
        int h = Height - 2;
        if (w <= 0 || h <= 0) return;
        int done = (int)((long)w * value / maximum);
        if (done > 0)
        {
            using (SolidBrush b = new SolidBrush(fill)) e.Graphics.FillRectangle(b, 1, 1, done, h);
        }
        using (Pen p = new Pen(edge)) e.Graphics.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
    }
}
