using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

// ESF 启动器的**桩游戏程序**（V2 端到端测试用）。
//
// 同一份源码编译成两个 exe，靠自己的文件名区分角色：
//   hl.exe    壳：按 STUB_SHELL 决定是丢掉参数还是透传参数
//   no_hl.exe 真进程：把自己收到的命令行记下来；带 +connect 时写一份引擎日志
//
// 环境变量：
//   STUB_SHELL=pass|drop   壳是透传还是丢参
//   STUB_CONNECT=1|0       带 +connect 时要不要写「Connection accepted」
//   STUB_WINDOW=1|0        要不要开一个可见窗口
//   STUB_CMDLINE_FILE      命令行记录文件
//   STUB_ENGINE_LOG        引擎日志文件（模拟 qconsole.log）

internal static class EsfStub
{
    [STAThread]
    private static void Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string exeName = Path.GetFileName(Process.GetCurrentProcess().MainModule.FileName).ToLowerInvariant();

        if (exeName == "hl.exe")
        {
            string shell = Environment.GetEnvironmentVariable("STUB_SHELL");
            string quoted = "";
            if (shell == "pass")
            {
                foreach (string a in args) quoted += " \"" + a.Replace("\"", "") + "\"";
            }
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = Path.Combine(dir, "no_hl.exe");
            psi.Arguments = quoted.Trim();
            psi.UseShellExecute = false;
            psi.WorkingDirectory = dir;
            Process child = Process.Start(psi);
            child.WaitForExit();
            return;
        }

        string cmd = "\"" + Path.Combine(dir, exeName) + "\"";
        foreach (string a in args) cmd += " \"" + a.Replace("\"", "") + "\"";

        string cmdFile = Environment.GetEnvironmentVariable("STUB_CMDLINE_FILE");
        if (!string.IsNullOrEmpty(cmdFile))
        {
            try { File.AppendAllText(cmdFile, cmd + Environment.NewLine); } catch { }
        }

        string addr = "";
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] == "+connect") addr = args[i + 1];
        }

        string engineLog = Environment.GetEnvironmentVariable("STUB_ENGINE_LOG");
        string connect = Environment.GetEnvironmentVariable("STUB_CONNECT");
        if (addr.Length > 0 && !string.IsNullOrEmpty(engineLog))
        {
            try
            {
                // 引擎总会先记「Connecting to ...」；连没连上由 STUB_CONNECT 决定
                File.AppendAllText(engineLog, "Connecting to " + addr + "..." + Environment.NewLine);
                if (connect == "1")
                {
                    File.AppendAllText(engineLog, "Connection accepted by " + addr + Environment.NewLine);
                }
            }
            catch { }
        }

        if (Environment.GetEnvironmentVariable("STUB_WINDOW") == "1")
        {
            Application.EnableVisualStyles();
            Form form = new Form();
            form.Text = "ESF stub game";
            form.Show();
            Application.Run(form);
            return;
        }

        Thread.Sleep(120000);
    }
}
