using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace StemRoboticEduLauncher
{
    internal static class NativeWin32
    {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        public const int ASFW_ANY = -1;
        public const int WM_SETICON = 0x0080;
        public const int ICON_SMALL = 0;
        public const int ICON_BIG = 1;
        public const uint IMAGE_ICON = 1;
        public const uint LR_LOADFROMFILE = 0x0010;
        public const int SW_MAXIMIZE = 3;

        [DllImport("user32.dll")]
        public static extern bool AllowSetForegroundWindow(int dwProcessId);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern IntPtr SendMessage(IntPtr hWnd, int Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        public static extern IntPtr LoadImage(IntPtr hInst, string lpszName, uint uType, int cxDesired, int cyDesired, uint fuLoad);
    }

    internal static class Program
    {
        private const int WEB_PORT = 3005;
        private const int JUDGE_PORT = 5000;
        private const string APP_URL = "http://localhost:3005";
        private const string ICON_VERSION = "avatar_ico_v3";
        private const string PORTABLE_NODE_URL = "https://nodejs.org/dist/v24.14.1/node-v24.14.1-win-x64.zip";
        private const string PORTABLE_NODE_FOLDER = "node-v24.14.1-win-x64";

        private static Process judgeProc = null;
        private static Process webProc = null;
        private static bool startedJudgeByUs = false;
        private static bool startedWebByUs = false;
        private static string currentProjectDir = null;
        private static IntPtr trackedAppHwnd = IntPtr.Zero;

        private static string AppStateDir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "STEM_Robotic_Edu_App"
                );
            }
        }

        private static string SavedProjectPathFile
        {
            get { return Path.Combine(AppStateDir, "project_path.txt"); }
        }

        private static string IconVersionFile
        {
            get { return Path.Combine(AppStateDir, "icon_version.txt"); }
        }

        private static string BrowserProfileDir
        {
            get { return Path.Combine(AppStateDir, "BrowserProfile"); }
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool isCheckMode = false;
            if (args != null)
            {
                for (int i = 0; i < args.Length; i++)
                {
                    if (string.Equals(args[i], "--check", StringComparison.OrdinalIgnoreCase))
                    {
                        isCheckMode = true;
                    }
                }
            }

            if (isCheckMode)
            {
                return RunDiagnosticCheck();
            }

            string projectDir = ResolveProjectDirectory(true);
            if (string.IsNullOrEmpty(projectDir))
            {
                return 1;
            }
            currentProjectDir = projectDir;

            if (!EnsureFirstRunSetup(projectDir))
            {
                return 1;
            }

            SplashForm splash = new SplashForm();
            splash.Show();
            Application.DoEvents();

            bool startupOk = false;
            string startupError = null;
            Process browserProc = null;

            Thread worker = new Thread(delegate ()
            {
                try
                {
                    startupOk = StartBackendServices(projectDir, splash, out startupError);
                    if (startupOk)
                    {
                        splash.UpdateStatus("Dang mo giao dien toan man hinh STEM Robotic Edu...", 92);
                        Thread.Sleep(200);
                        browserProc = LaunchAppBrowser(true);
                        Thread.Sleep(300);
                    }
                }
                catch (Exception ex)
                {
                    startupOk = false;
                    startupError = ex.Message;
                }
                finally
                {
                    if (splash.IsHandleCreated && !splash.IsDisposed)
                    {
                        splash.BeginInvoke((Action)delegate ()
                        {
                            splash.Close();
                        });
                    }
                }
            });
            worker.IsBackground = true;
            worker.Start();

            Application.Run(splash);

            if (!startupOk)
            {
                CleanupChildProcesses();
                MessageBox.Show(
                    "Khong the khoi dong he thong STEM Robotic Edu.\n\nChi tiet:\n" + (startupError ?? "Loi khong xac dinh."),
                    "STEM Robotic Edu - Loi Khoi Dong",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return 1;
            }

            RunTraySession(browserProc);
            CleanupChildProcesses();
            return 0;
        }

        private static int RunDiagnosticCheck()
        {
            string projectDir = ResolveProjectDirectory(false);
            string browserPath = FindAppBrowserPath();
            string bundledNode = !string.IsNullOrEmpty(projectDir) ? Path.Combine(projectDir, "runtime", "node", "node.exe") : null;
            string bundledPy = !string.IsNullOrEmpty(projectDir) ? Path.Combine(projectDir, "runtime", "python", "python.exe") : null;
            string sqliteDb = !string.IsNullOrEmpty(projectDir) ? Path.Combine(projectDir, "data", "stem_robotic.db") : null;

            bool hasBundledNode = (!string.IsNullOrEmpty(bundledNode) && File.Exists(bundledNode));
            bool hasBundledPy = (!string.IsNullOrEmpty(bundledPy) && File.Exists(bundledPy));
            bool hasSqliteDb = (!string.IsNullOrEmpty(sqliteDb) && File.Exists(sqliteDb));

            string nodePath = FindPortableOrSystemNode(projectDir);
            string pythonPath = FindPortableOrSystemPython(projectDir);

            string avatarIcoPath = !string.IsNullOrEmpty(projectDir) ? Path.Combine(projectDir, "avatar.ico") : null;
            bool avatarIcoExists = (!string.IsNullOrEmpty(avatarIcoPath) && File.Exists(avatarIcoPath));
            string runtimeMode = (hasBundledNode && hasBundledPy && hasSqliteDb) ? "Portable" : "System";

            StringBuilder sb = new StringBuilder();
            sb.AppendLine("STEM_Robotic_Edu Diagnostic Check");
            sb.AppendLine("Timestamp: " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("ExecutablePath: " + Application.ExecutablePath);
            sb.AppendLine("ProjectDir: " + (projectDir ?? "<NOT_FOUND>"));
            sb.AppendLine("RuntimeMode: " + runtimeMode);
            sb.AppendLine("BundledNodeFound: " + hasBundledNode);
            sb.AppendLine("BundledPythonFound: " + hasBundledPy);
            sb.AppendLine("SqliteDbFound: " + hasSqliteDb);
            sb.AppendLine("AvatarIcoFound: " + avatarIcoExists + (avatarIcoExists ? (" (" + avatarIcoPath + ")") : ""));
            sb.AppendLine("BrowserPath: " + (browserPath ?? "<NOT_FOUND>"));
            sb.AppendLine("NodeFound: " + (!string.IsNullOrEmpty(nodePath) ? nodePath : "<NOT_FOUND>"));
            sb.AppendLine("PythonPath: " + (pythonPath ?? "<NOT_FOUND>"));
            sb.AppendLine("Port3005Listening: " + IsPortListening("127.0.0.1", WEB_PORT));
            sb.AppendLine("Port5000Listening: " + IsPortListening("127.0.0.1", JUDGE_PORT));

            string outFile = Path.Combine(Path.GetTempPath(), "stem_exe_check.txt");
            File.WriteAllText(outFile, sb.ToString(), Encoding.UTF8);
            Console.WriteLine(sb.ToString());
            return 0;
        }

        private static bool IsValidProjectDir(string dir)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir))
            {
                return false;
            }
            return File.Exists(Path.Combine(dir, "server", "server.js"));
        }

        private static string ResolveProjectDirectory(bool allowPrompt)
        {
            List<string> candidates = new List<string>();
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');
            candidates.Add(baseDir);
            candidates.Add(Path.Combine(baseDir, "CNPM_Nhom2"));
            candidates.Add(Path.Combine(baseDir, "STEM_Robotic_CNPM_Nhom2"));

            try
            {
                if (File.Exists(SavedProjectPathFile))
                {
                    string saved = File.ReadAllText(SavedProjectPathFile, Encoding.UTF8).Trim();
                    if (!string.IsNullOrEmpty(saved))
                    {
                        candidates.Add(saved);
                    }
                }
            }
            catch { }

            candidates.Add(@"D:\ki7\Cong_nghe_phan_mem\Cuoi_Ki\CNPM_Nhom2");

            for (int i = 0; i < candidates.Count; i++)
            {
                if (IsValidProjectDir(candidates[i]))
                {
                    SaveProjectPath(candidates[i]);
                    return candidates[i];
                }
            }

            if (!allowPrompt)
            {
                return null;
            }

            using (FolderBrowserDialog fbd = new FolderBrowserDialog())
            {
                fbd.Description = "Chon thu muc ma nguon du an STEM Robotic Edu (chua server\\server.js):";
                fbd.ShowNewFolderButton = false;
                if (fbd.ShowDialog() == DialogResult.OK && IsValidProjectDir(fbd.SelectedPath))
                {
                    SaveProjectPath(fbd.SelectedPath);
                    return fbd.SelectedPath;
                }
            }

            MessageBox.Show(
                "Khong tim thay thu muc du an CNPM_Nhom2 (thieu tep server\\server.js).",
                "STEM Robotic Edu",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning
            );
            return null;
        }

        private static void SaveProjectPath(string dir)
        {
            try
            {
                Directory.CreateDirectory(AppStateDir);
                File.WriteAllText(SavedProjectPathFile, dir, Encoding.UTF8);
            }
            catch { }
        }

        private static void RefreshBrowserProfileIconCacheIfNeeded()
        {
            try
            {
                Directory.CreateDirectory(AppStateDir);
                string currentVer = "";
                if (File.Exists(IconVersionFile))
                {
                    currentVer = File.ReadAllText(IconVersionFile, Encoding.UTF8).Trim();
                }
                if (string.Equals(currentVer, ICON_VERSION, StringComparison.Ordinal))
                {
                    return;
                }

                string profileDefault = Path.Combine(BrowserProfileDir, "Default");
                string[] cacheFiles = new string[] {
                    Path.Combine(profileDefault, "Favicons"),
                    Path.Combine(profileDefault, "Favicons-journal")
                };
                for (int i = 0; i < cacheFiles.Length; i++)
                {
                    try
                    {
                        if (File.Exists(cacheFiles[i]))
                        {
                            File.Delete(cacheFiles[i]);
                        }
                    }
                    catch { }
                }
                File.WriteAllText(IconVersionFile, ICON_VERSION, Encoding.UTF8);
            }
            catch { }
        }

        private static bool EnsureFirstRunSetup(string projectDir)
        {
            string envFile = Path.Combine(projectDir, ".env");
            string sqliteDb = Path.Combine(projectDir, "data", "stem_robotic.db");

            // Neu co CSDL SQLite nhung (tai tu GitHub hoac ban Portable), tu dong tao .env va bootstrap ngam trong Splash Screen (khong hoi nguoi dung)
            if (File.Exists(sqliteDb))
            {
                if (!File.Exists(envFile))
                {
                    try
                    {
                        string portableEnv =
                            "PORT=3005\r\n" +
                            "DB_ENGINE=sqlite\r\n" +
                            "SESSION_SECRET=stem-robotic-portable-secret-2026\r\n" +
                            "JUDGE_API_URL=http://127.0.0.1:5000\r\n";
                        File.WriteAllText(envFile, portableEnv, new UTF8Encoding(false));
                    }
                    catch { }
                }
                return true;
            }

            string nodeModulesDir = Path.Combine(projectDir, "server", "node_modules");
            string venvPython = Path.Combine(projectDir, "judge_engine", "venv", "Scripts", "python.exe");
            string bundledPy = Path.Combine(projectDir, "runtime", "python", "python.exe");
            bool hasPythonEnv = File.Exists(venvPython) || File.Exists(bundledPy);
            if (File.Exists(envFile) && Directory.Exists(nodeModulesDir) && hasPythonEnv)
            {
                return true;
            }

            string setupBat = Path.Combine(projectDir, "Cai_Dat_He_Thong.bat");
            if (!File.Exists(setupBat))
            {
                return true;
            }

            DialogResult ans = MessageBox.Show(
                "He thong chua duoc cai dat thu vien lan dau (.env / node_modules / venv).\nBan co muon tu dong chay Cai_Dat_He_Thong.bat ngay bay gio khong?",
                "STEM Robotic Edu - Cai Dat Lan Dau",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Information
            );

            if (ans != DialogResult.Yes)
            {
                return false;
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = "cmd.exe";
            psi.Arguments = "/c \"\"" + setupBat + "\" --no-pause\"";
            psi.WorkingDirectory = projectDir;
            psi.UseShellExecute = true;

            Process setupProc = Process.Start(psi);
            if (setupProc != null)
            {
                setupProc.WaitForExit();
                return setupProc.ExitCode == 0;
            }
            return false;
        }

        private static int GetNodeMajorVersion(string nodeExe)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = nodeExe;
                psi.Arguments = "-v";
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return 0;
                    string outText = p.StandardOutput.ReadToEnd().Trim();
                    p.WaitForExit(3000);
                    if (outText.StartsWith("v", StringComparison.OrdinalIgnoreCase))
                    {
                        outText = outText.Substring(1);
                    }
                    int dot = outText.IndexOf('.');
                    string majorStr = (dot > 0) ? outText.Substring(0, dot) : outText;
                    int major = 0;
                    if (int.TryParse(majorStr, out major))
                    {
                        return major;
                    }
                }
            }
            catch { }
            return 0;
        }

        private static string EnsureNodeRuntime(string projectDir, SplashForm splash, out string errorMsg)
        {
            errorMsg = null;
            string bundled = Path.Combine(projectDir, "runtime", "node", "node.exe");
            if (File.Exists(bundled))
            {
                return bundled;
            }

            string sysNode = FindExecutable("node.exe", new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe")
            });
            if (!string.IsNullOrEmpty(sysNode) && GetNodeMajorVersion(sysNode) >= 22)
            {
                return sysNode;
            }

            // Tu dong tai ban Node.js di dong (khong can cai dat, khong can quyen Admin)
            string runtimeDir = Path.Combine(projectDir, "runtime");
            string tmpExtractDir = Path.Combine(runtimeDir, "_tmp_node");
            string targetNodeDir = Path.Combine(runtimeDir, "node");
            string zipPath = Path.Combine(Path.GetTempPath(), "stem_node_v24_portable.zip");

            try
            {
                Directory.CreateDirectory(runtimeDir);
                if (File.Exists(zipPath)) File.Delete(zipPath);
                if (Directory.Exists(tmpExtractDir)) Directory.Delete(tmpExtractDir, true);

                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
                splash.UpdateStatus("Lan chay dau: Dang tai moi truong Node.js di dong (35MB)...", 12);

                Exception downloadErr = null;
                using (ManualResetEvent doneEvent = new ManualResetEvent(false))
                using (WebClient wc = new WebClient())
                {
                    wc.Headers.Add("User-Agent", "STEM-Robotic-Edu-Launcher/2.0");
                    wc.DownloadProgressChanged += delegate (object s, DownloadProgressChangedEventArgs e)
                    {
                        int pct = 12 + (int)(e.ProgressPercentage * 0.25);
                        splash.UpdateStatus(
                            string.Format("Lan chay dau: Dang tai Node.js di dong... ({0}%)", e.ProgressPercentage),
                            pct
                        );
                    };
                    wc.DownloadFileCompleted += delegate (object s, AsyncCompletedEventArgs e)
                    {
                        if (e.Error != null) downloadErr = e.Error;
                        doneEvent.Set();
                    };
                    wc.DownloadFileAsync(new Uri(PORTABLE_NODE_URL), zipPath);
                    doneEvent.WaitOne();
                }

                if (downloadErr != null)
                {
                    throw downloadErr;
                }

                splash.UpdateStatus("Lan chay dau: Dang giai nen Node.js di dong...", 40);
                ZipFile.ExtractToDirectory(zipPath, tmpExtractDir);

                string extractedInner = Path.Combine(tmpExtractDir, PORTABLE_NODE_FOLDER);
                if (!Directory.Exists(extractedInner))
                {
                    string[] dirs = Directory.GetDirectories(tmpExtractDir);
                    if (dirs.Length > 0) extractedInner = dirs[0];
                }

                if (Directory.Exists(targetNodeDir))
                {
                    Directory.Delete(targetNodeDir, true);
                }
                Directory.Move(extractedInner, targetNodeDir);

                try { File.Delete(zipPath); } catch { }
                try { if (Directory.Exists(tmpExtractDir)) Directory.Delete(tmpExtractDir, true); } catch { }

                if (File.Exists(bundled))
                {
                    return bundled;
                }
                errorMsg = "Giai nen Node.js di dong nhung khong tim thay runtime\\node\\node.exe.";
                return null;
            }
            catch (Exception ex)
            {
                errorMsg = "Khong the tu dong tai Node.js di dong (vui long kiem tra ket noi Internet lan chay dau).\nChi tiet: " + ex.Message;
                return null;
            }
        }

        private static bool EnsureServerDependencies(string projectDir, string nodeExe, SplashForm splash, out string errorMsg)
        {
            errorMsg = null;
            string expressPkg = Path.Combine(projectDir, "server", "node_modules", "express", "package.json");
            if (File.Exists(expressPkg))
            {
                return true;
            }

            string nodeDir = Path.GetDirectoryName(nodeExe);
            string npmCmd = Path.Combine(nodeDir, "npm.cmd");
            if (!File.Exists(npmCmd))
            {
                npmCmd = FindExecutable("npm.cmd", new string[0]);
            }
            if (string.IsNullOrEmpty(npmCmd))
            {
                errorMsg = "Khong tim thay npm.cmd de cai dat thu vien server.";
                return false;
            }

            splash.UpdateStatus("Lan chay dau: Dang tai thu vien he thong (~15 giay)...", 46);
            string bootLog = Path.Combine(Path.GetTempPath(), "stem_app_bootstrap.log");

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "cmd.exe";
                psi.Arguments = "/c \"\"" + npmCmd + "\" install --omit=dev --omit=optional --no-audit --no-fund\"";
                psi.WorkingDirectory = Path.Combine(projectDir, "server");
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                string oldPath = Environment.GetEnvironmentVariable("PATH") ?? "";
                psi.EnvironmentVariables["PATH"] = nodeDir + ";" + oldPath;

                File.WriteAllText(bootLog, "", Encoding.UTF8);
                object logLock = new object();

                using (Process proc = new Process())
                {
                    proc.StartInfo = psi;
                    proc.OutputDataReceived += delegate (object s, DataReceivedEventArgs e)
                    {
                        if (e.Data != null)
                        {
                            lock (logLock)
                            {
                                try { File.AppendAllText(bootLog, e.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                            }
                        }
                    };
                    proc.ErrorDataReceived += delegate (object s, DataReceivedEventArgs e)
                    {
                        if (e.Data != null)
                        {
                            lock (logLock)
                            {
                                try { File.AppendAllText(bootLog, e.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                            }
                        }
                    };

                    proc.Start();
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    proc.WaitForExit();

                    if (proc.ExitCode != 0 || !File.Exists(expressPkg))
                    {
                        errorMsg = "Cai dat thu vien he thong that bai (ma loi " + proc.ExitCode + ").\nLog:\n" + ReadLogTail(bootLog, 15);
                        return false;
                    }
                }
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = "Loi cai dat thu vien he thong: " + ex.Message;
                return false;
            }
        }

        private static string FindPortableOrSystemNode(string projectDir)
        {
            if (!string.IsNullOrEmpty(projectDir))
            {
                string bundled = Path.Combine(projectDir, "runtime", "node", "node.exe");
                if (File.Exists(bundled))
                {
                    return bundled;
                }
            }
            return FindExecutable("node.exe", new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe")
            });
        }

        private static string FindPortableOrSystemPython(string projectDir)
        {
            if (!string.IsNullOrEmpty(projectDir))
            {
                string bundled = Path.Combine(projectDir, "runtime", "python", "python.exe");
                if (File.Exists(bundled))
                {
                    return bundled;
                }
                string venvPy = Path.Combine(projectDir, "judge_engine", "venv", "Scripts", "python.exe");
                if (File.Exists(venvPy))
                {
                    return venvPy;
                }
            }
            return FindExecutable("python.exe", new string[0]);
        }

        private static bool StartBackendServices(string projectDir, SplashForm splash, out string errorMsg)
        {
            errorMsg = null;

            splash.UpdateStatus("[1/3] Kiem tra moi truong & May cham Judge Engine...", 25);
            if (!IsPortListening("127.0.0.1", JUDGE_PORT))
            {
                string judgeDir = Path.Combine(projectDir, "judge_engine");
                string mainPy = Path.Combine(judgeDir, "main.py");
                if (File.Exists(mainPy))
                {
                    // Chi khoi chay uvicorn khi co san runtime Python di dong hoac venv (neu khong, server.js se tu bat Built-in Judge cong 5000)
                    string bundledPy = Path.Combine(projectDir, "runtime", "python", "python.exe");
                    string venvPy = Path.Combine(judgeDir, "venv", "Scripts", "python.exe");
                    string pyExe = File.Exists(bundledPy) ? bundledPy : (File.Exists(venvPy) ? venvPy : null);
                    if (!string.IsNullOrEmpty(pyExe))
                    {
                        string judgeLog = Path.Combine(Path.GetTempPath(), "stem_app_judge.log");
                        judgeProc = StartHiddenLoggedProcess(
                            pyExe,
                            "-m uvicorn main:app --host 127.0.0.1 --port 5000",
                            judgeDir,
                            judgeLog
                        );
                        if (judgeProc != null)
                        {
                            startedJudgeByUs = true;
                            WaitForPort("127.0.0.1", JUDGE_PORT, 8000, judgeProc);
                        }
                    }
                }
            }

            splash.UpdateStatus("[2/3] Dang khoi dong Web Server Node.js (Cong 3005)...", 58);
            if (!IsPortListening("127.0.0.1", WEB_PORT))
            {
                string nodeExe = EnsureNodeRuntime(projectDir, splash, out errorMsg);
                if (string.IsNullOrEmpty(nodeExe))
                {
                    return false;
                }

                if (!EnsureServerDependencies(projectDir, nodeExe, splash, out errorMsg))
                {
                    return false;
                }

                splash.UpdateStatus("[2/3] Dang khoi chay Web Server Node.js (Cong 3005)...", 64);
                string webLog = Path.Combine(Path.GetTempPath(), "stem_app_web.log");
                webProc = StartHiddenLoggedProcess(
                    nodeExe,
                    "server/server.js",
                    projectDir,
                    webLog
                );
                if (webProc == null)
                {
                    errorMsg = "Khong the khoi chay tien trinh server/server.js.";
                    return false;
                }
                startedWebByUs = true;

                splash.UpdateStatus("[3/3] Dang ket noi co so du lieu va doi Web Server san sang...", 78);
                bool ready = WaitForPort("127.0.0.1", WEB_PORT, 22000, webProc);
                if (!ready)
                {
                    string tail = ReadLogTail(webLog, 15);
                    errorMsg = "Web Server cong 3005 khong phan hoi.\nLog:\n" + tail;
                    return false;
                }
            }
            else
            {
                splash.UpdateStatus("[3/3] Web Server da san sang tai cong 3005...", 82);
            }

            return true;
        }

        private static Process StartHiddenLoggedProcess(string fileName, string arguments, string workingDir, string logPath)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = fileName;
                psi.Arguments = arguments;
                psi.WorkingDirectory = workingDir;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;
                psi.EnvironmentVariables["NODE_NO_WARNINGS"] = "1";

                File.WriteAllText(logPath, "", Encoding.UTF8);
                object logLock = new object();

                Process proc = new Process();
                proc.StartInfo = psi;
                proc.OutputDataReceived += delegate (object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null)
                    {
                        lock (logLock)
                        {
                            try { File.AppendAllText(logPath, e.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                        }
                    }
                };
                proc.ErrorDataReceived += delegate (object s, DataReceivedEventArgs e)
                {
                    if (e.Data != null)
                    {
                        lock (logLock)
                        {
                            try { File.AppendAllText(logPath, e.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                        }
                    }
                };

                if (!proc.Start())
                {
                    return null;
                }
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                return proc;
            }
            catch
            {
                return null;
            }
        }

        private static Process LaunchAppBrowser(bool fullscreen)
        {
            RefreshBrowserProfileIconCacheIfNeeded();

            string browser = FindAppBrowserPath();
            if (!string.IsNullOrEmpty(browser))
            {
                try
                {
                    Directory.CreateDirectory(BrowserProfileDir);
                    NativeWin32.AllowSetForegroundWindow(NativeWin32.ASFW_ANY);

                    string extraFlags = fullscreen
                        ? "--start-maximized --start-fullscreen"
                        : "--start-maximized";

                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browser;
                    psi.Arguments = string.Format(
                        "--app=\"{0}\" --user-data-dir=\"{1}\" {2} --no-first-run --no-default-browser-check --disable-features=msEdgeWelcomePage",
                        APP_URL,
                        BrowserProfileDir,
                        extraFlags
                    );
                    psi.UseShellExecute = true;
                    Process proc = Process.Start(psi);
                    ApplyWindowIconAndFocusAsync(proc, fullscreen);
                    return proc;
                }
                catch { }
            }

            try
            {
                Process.Start(new ProcessStartInfo(APP_URL) { UseShellExecute = true });
            }
            catch { }
            return null;
        }

        private static void ApplyWindowIconAndFocusAsync(Process browserProc, bool fullscreen)
        {
            Thread t = new Thread(delegate ()
            {
                try
                {
                    IntPtr smallIcon = IntPtr.Zero;
                    IntPtr bigIcon = IntPtr.Zero;

                    if (!string.IsNullOrEmpty(currentProjectDir))
                    {
                        string icoPath = Path.Combine(currentProjectDir, "avatar.ico");
                        if (!File.Exists(icoPath))
                        {
                            icoPath = Path.Combine(currentProjectDir, "desktop_launcher", "app_icon.ico");
                        }
                        if (File.Exists(icoPath))
                        {
                            smallIcon = NativeWin32.LoadImage(IntPtr.Zero, icoPath, NativeWin32.IMAGE_ICON, 16, 16, NativeWin32.LR_LOADFROMFILE);
                            bigIcon = NativeWin32.LoadImage(IntPtr.Zero, icoPath, NativeWin32.IMAGE_ICON, 256, 256, NativeWin32.LR_LOADFROMFILE);
                            if (bigIcon == IntPtr.Zero)
                            {
                                bigIcon = NativeWin32.LoadImage(IntPtr.Zero, icoPath, NativeWin32.IMAGE_ICON, 48, 48, NativeWin32.LR_LOADFROMFILE);
                            }
                        }
                    }

                    if (smallIcon == IntPtr.Zero || bigIcon == IntPtr.Zero)
                    {
                        Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                        if (exeIcon != null)
                        {
                            if (smallIcon == IntPtr.Zero) smallIcon = exeIcon.Handle;
                            if (bigIcon == IntPtr.Zero) bigIcon = exeIcon.Handle;
                        }
                    }

                    uint targetPid = (browserProc != null) ? (uint)browserProc.Id : 0;
                    IntPtr foundHwnd = IntPtr.Zero;

                    Stopwatch sw = Stopwatch.StartNew();
                    while (sw.ElapsedMilliseconds < 10000 && foundHwnd == IntPtr.Zero)
                    {
                        foundHwnd = FindAppBrowserWindow(targetPid);
                        if (foundHwnd == IntPtr.Zero)
                        {
                            Thread.Sleep(250);
                        }
                    }

                    if (foundHwnd != IntPtr.Zero)
                    {
                        trackedAppHwnd = foundHwnd;
                        ApplyIconAndFocus(foundHwnd, smallIcon, bigIcon, !fullscreen);
                        Thread.Sleep(1500);
                        ApplyIconAndFocus(foundHwnd, smallIcon, bigIcon, false);
                        Thread.Sleep(2000);
                        ApplyIconAndFocus(foundHwnd, smallIcon, bigIcon, false);
                    }
                }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        private static void ApplyIconAndFocus(IntPtr hwnd, IntPtr smallIcon, IntPtr bigIcon, bool maximizeWindow)
        {
            try
            {
                if (!NativeWin32.IsWindowVisible(hwnd))
                {
                    return;
                }
                if (smallIcon != IntPtr.Zero)
                {
                    NativeWin32.SendMessage(hwnd, NativeWin32.WM_SETICON, new IntPtr(NativeWin32.ICON_SMALL), smallIcon);
                }
                if (bigIcon != IntPtr.Zero)
                {
                    NativeWin32.SendMessage(hwnd, NativeWin32.WM_SETICON, new IntPtr(NativeWin32.ICON_BIG), bigIcon);
                }
                if (maximizeWindow)
                {
                    NativeWin32.ShowWindow(hwnd, NativeWin32.SW_MAXIMIZE);
                }
                NativeWin32.SetForegroundWindow(hwnd);
            }
            catch { }
        }

        private static IntPtr FindAppBrowserWindow(uint targetPid)
        {
            IntPtr matched = IntPtr.Zero;
            NativeWin32.EnumWindows(delegate (IntPtr hWnd, IntPtr lParam)
            {
                if (!NativeWin32.IsWindowVisible(hWnd))
                {
                    return true;
                }

                StringBuilder clsBuf = new StringBuilder(128);
                NativeWin32.GetClassName(hWnd, clsBuf, clsBuf.Capacity);
                string cls = clsBuf.ToString();
                if (!cls.StartsWith("Chrome_WidgetWin_", StringComparison.Ordinal))
                {
                    return true;
                }

                StringBuilder titleBuf = new StringBuilder(512);
                NativeWin32.GetWindowText(hWnd, titleBuf, titleBuf.Capacity);
                string title = titleBuf.ToString();

                uint pid = 0;
                NativeWin32.GetWindowThreadProcessId(hWnd, out pid);

                bool pidMatch = (targetPid != 0 && pid == targetPid);
                bool titleMatch = (!string.IsNullOrEmpty(title) &&
                    (title.IndexOf("STEM", StringComparison.OrdinalIgnoreCase) >= 0 ||
                     title.IndexOf("localhost:3005", StringComparison.OrdinalIgnoreCase) >= 0 ||
                     title.IndexOf("Học tập", StringComparison.OrdinalIgnoreCase) >= 0 ||
                     title.IndexOf("Đăng Nhập", StringComparison.OrdinalIgnoreCase) >= 0));

                if ((pidMatch && !string.IsNullOrEmpty(title)) || titleMatch)
                {
                    matched = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            return matched;
        }

        private static void RunTraySession(Process initialBrowserProc)
        {
            Process trackedBrowser = initialBrowserProc;
            NotifyIcon trayIcon = new NotifyIcon();
            trayIcon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            trayIcon.Text = "STEM Robotic Edu - Dang hoat dong (Port 3005)";
            trayIcon.Visible = true;

            ContextMenu menu = new ContextMenu();
            MenuItem openFullscreenItem = new MenuItem("Mo cua so Toan man hinh (F11)", delegate (object s, EventArgs e)
            {
                if (trackedAppHwnd != IntPtr.Zero && NativeWin32.IsWindow(trackedAppHwnd))
                {
                    NativeWin32.SetForegroundWindow(trackedAppHwnd);
                    return;
                }
                IntPtr existing = FindAppBrowserWindow(0);
                if (existing != IntPtr.Zero)
                {
                    trackedAppHwnd = existing;
                    NativeWin32.SetForegroundWindow(existing);
                }
                else
                {
                    trackedAppHwnd = IntPtr.Zero;
                    trackedBrowser = LaunchAppBrowser(true);
                }
            });
            MenuItem openWindowItem = new MenuItem("Mo cua so Thuong (Toi da)", delegate (object s, EventArgs e)
            {
                trackedAppHwnd = IntPtr.Zero;
                trackedBrowser = LaunchAppBrowser(false);
            });
            MenuItem openBrowserItem = new MenuItem("Mo tren trinh duyet thuong", delegate (object s, EventArgs e)
            {
                try { Process.Start(new ProcessStartInfo(APP_URL) { UseShellExecute = true }); } catch { }
            });
            MenuItem exitItem = new MenuItem("Thoat & Tat he thong", delegate (object s, EventArgs e)
            {
                trayIcon.Visible = false;
                Application.ExitThread();
            });

            menu.MenuItems.Add(openFullscreenItem);
            menu.MenuItems.Add(openWindowItem);
            menu.MenuItems.Add(openBrowserItem);
            menu.MenuItems.Add("-");
            menu.MenuItems.Add(exitItem);
            trayIcon.ContextMenu = menu;

            trayIcon.DoubleClick += delegate (object s, EventArgs e)
            {
                openFullscreenItem.PerformClick();
            };

            // Chi tu dong tat Server khi cua so App THUC SU da mo va nguoi dung da dong cua so do (tranh loi Edge launcher thoat som gay "Failed to fetch")
            System.Windows.Forms.Timer watchTimer = new System.Windows.Forms.Timer();
            watchTimer.Interval = 1500;
            bool everSawWindow = false;
            int missingWindowTicks = 0;
            watchTimer.Tick += delegate (object s, EventArgs e)
            {
                try
                {
                    if (trackedAppHwnd != IntPtr.Zero && NativeWin32.IsWindow(trackedAppHwnd))
                    {
                        everSawWindow = true;
                        missingWindowTicks = 0;
                        return;
                    }

                    IntPtr liveHwnd = FindAppBrowserWindow(0);
                    if (liveHwnd != IntPtr.Zero)
                    {
                        trackedAppHwnd = liveHwnd;
                        everSawWindow = true;
                        missingWindowTicks = 0;
                        return;
                    }

                    if (everSawWindow)
                    {
                        missingWindowTicks += 1;
                        if (missingWindowTicks >= 3)
                        {
                            watchTimer.Stop();
                            trayIcon.Visible = false;
                            Application.ExitThread();
                        }
                    }
                }
                catch { }
            };
            watchTimer.Start();

            Application.Run();
            watchTimer.Dispose();
            trayIcon.Dispose();
        }

        private static void CleanupChildProcesses()
        {
            if (startedWebByUs && webProc != null)
            {
                KillProcessTree(webProc);
            }
            if (startedJudgeByUs && judgeProc != null)
            {
                KillProcessTree(judgeProc);
            }
        }

        private static void KillProcessTree(Process proc)
        {
            try
            {
                if (proc == null || proc.HasExited)
                {
                    return;
                }
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "taskkill";
                psi.Arguments = "/F /T /PID " + proc.Id;
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                Process killer = Process.Start(psi);
                if (killer != null)
                {
                    killer.WaitForExit(3000);
                }
            }
            catch { }
        }

        private static bool WaitForPort(string host, int port, int timeoutMs, Process proc)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (IsPortListening(host, port))
                {
                    return true;
                }
                if (proc != null)
                {
                    try
                    {
                        if (proc.HasExited)
                        {
                            return false;
                        }
                    }
                    catch { }
                }
                Thread.Sleep(300);
            }
            return IsPortListening(host, port);
        }

        private static bool IsPortListening(string host, int port)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult res = client.BeginConnect(host, port, null, null);
                    bool ok = res.AsyncWaitHandle.WaitOne(280, false);
                    if (!ok)
                    {
                        return false;
                    }
                    client.EndConnect(res);
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string FindAppBrowserPath()
        {
            string[] candidates = new string[] {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google", "Chrome", "Application", "chrome.exe")
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i]))
                {
                    return candidates[i];
                }
            }
            return null;
        }

        private static string FindExecutable(string exeName, string[] extraPaths)
        {
            for (int i = 0; i < extraPaths.Length; i++)
            {
                if (!string.IsNullOrEmpty(extraPaths[i]) && File.Exists(extraPaths[i]))
                {
                    return extraPaths[i];
                }
            }

            string pathVar = Environment.GetEnvironmentVariable("PATH");
            if (!string.IsNullOrEmpty(pathVar))
            {
                string[] parts = pathVar.Split(';');
                for (int i = 0; i < parts.Length; i++)
                {
                    string folder = parts[i].Trim();
                    if (string.IsNullOrEmpty(folder))
                    {
                        continue;
                    }
                    try
                    {
                        string full = Path.Combine(folder, exeName);
                        if (File.Exists(full))
                        {
                            return full;
                        }
                    }
                    catch { }
                }
            }
            return null;
        }

        private static string ReadLogTail(string logPath, int maxLines)
        {
            try
            {
                if (!File.Exists(logPath))
                {
                    return "(khong co log)";
                }
                string[] lines = File.ReadAllLines(logPath, Encoding.UTF8);
                int start = Math.Max(0, lines.Length - maxLines);
                StringBuilder sb = new StringBuilder();
                for (int i = start; i < lines.Length; i++)
                {
                    sb.AppendLine(lines[i]);
                }
                return sb.ToString();
            }
            catch
            {
                return "(khong doc duoc log)";
            }
        }
    }

    internal sealed class SplashForm : Form
    {
        private Label statusLabel;
        private ProgressBar progressBar;

        public SplashForm()
        {
            this.FormBorderStyle = FormBorderStyle.None;
            this.StartPosition = FormStartPosition.CenterScreen;
            this.Size = new Size(460, 220);
            this.BackColor = Color.FromArgb(15, 23, 42);
            this.ShowInTaskbar = true;
            this.Text = "STEM Robotic Edu";

            try
            {
                this.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            Panel topBar = new Panel();
            topBar.Dock = DockStyle.Top;
            topBar.Height = 6;
            topBar.BackColor = Color.FromArgb(79, 70, 229);
            this.Controls.Add(topBar);

            PictureBox iconBox = new PictureBox();
            iconBox.Size = new Size(64, 64);
            iconBox.Location = new Point(28, 38);
            iconBox.SizeMode = PictureBoxSizeMode.StretchImage;
            if (this.Icon != null)
            {
                iconBox.Image = this.Icon.ToBitmap();
            }
            this.Controls.Add(iconBox);

            Label titleLabel = new Label();
            titleLabel.Text = "STEM ROBOTIC EDU";
            titleLabel.ForeColor = Color.White;
            titleLabel.Font = new Font("Segoe UI", 16F, FontStyle.Bold);
            titleLabel.Location = new Point(108, 38);
            titleLabel.AutoSize = true;
            this.Controls.Add(titleLabel);

            Label subLabel = new Label();
            subLabel.Text = "He thong Hoc tap & Quan ly Dao tao STEM Cap Trung hoc";
            subLabel.ForeColor = Color.FromArgb(148, 163, 184);
            subLabel.Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);
            subLabel.Location = new Point(110, 72);
            subLabel.AutoSize = true;
            this.Controls.Add(subLabel);

            statusLabel = new Label();
            statusLabel.Text = "Dang chuan bi moi truong khoi chay...";
            statusLabel.ForeColor = Color.FromArgb(56, 189, 248);
            statusLabel.Font = new Font("Segoe UI", 9.5F, FontStyle.Regular);
            statusLabel.Location = new Point(28, 132);
            statusLabel.Size = new Size(404, 24);
            this.Controls.Add(statusLabel);

            progressBar = new ProgressBar();
            progressBar.Location = new Point(28, 164);
            progressBar.Size = new Size(404, 16);
            progressBar.Style = ProgressBarStyle.Continuous;
            progressBar.Minimum = 0;
            progressBar.Maximum = 100;
            progressBar.Value = 10;
            this.Controls.Add(progressBar);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (Pen border = new Pen(Color.FromArgb(51, 65, 85), 2))
            {
                e.Graphics.DrawRectangle(border, 1, 1, this.Width - 2, this.Height - 2);
            }
        }

        public void UpdateStatus(string text, int progress)
        {
            if (this.IsDisposed || !this.IsHandleCreated)
            {
                return;
            }
            this.BeginInvoke((Action)delegate ()
            {
                if (!this.IsDisposed)
                {
                    statusLabel.Text = text;
                    if (progress >= progressBar.Minimum && progress <= progressBar.Maximum)
                    {
                        progressBar.Value = progress;
                    }
                }
            });
        }
    }
}
