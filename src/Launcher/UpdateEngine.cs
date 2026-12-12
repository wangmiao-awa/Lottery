using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Lottery.Launcher;

/// <summary>
/// 更新引擎：离线包应用、换版、回滚（DESIGN.md §14.5/§14.6）。
///
/// 设计原则：所有会「砖机」的操作集中在这里，几百行几乎不改。
/// Electron 应用怎么迭代都不影响启动器。
/// </summary>
internal sealed class UpdateEngine
{
    private readonly LauncherPaths _paths;
    private readonly RuntimeManager _runtime;

    public UpdateEngine(LauncherPaths paths)
    {
        _paths = paths;
        _runtime = new RuntimeManager(paths);
    }

    // ─────────────────────────────────────────────────────
    // 离线包：updates/inbox/*.zip → app/&lt;ver&gt;/
    // ─────────────────────────────────────────────────────

    /// <summary>
    /// 扫描 inbox 里的离线更新包并应用。
    ///
    /// 离线包格式（Lottery-full.zip）：
    ///   根目录含 manifest.json + app/&lt;ver&gt;/** 或直接是 app 内容
    /// 简化约定：zip 根 = app/&lt;ver&gt; 的内容，版本号取自 zip 内 version.txt
    ///          或文件名 Lottery-1.4.3-full.zip。
    /// </summary>
    public void ApplyInboxPackages()
    {
        if (!Directory.Exists(_paths.InboxDir)) return;

        foreach (var zip in Directory.GetFiles(_paths.InboxDir, "*.zip"))
        {
            var version = ExtractVersionFromName(Path.GetFileNameWithoutExtension(zip));
            if (version is null)
            {
                Log($"跳过（无法识别版本号）: {Path.GetFileName(zip)}");
                continue;
            }

            var target = Path.Combine(_paths.AppDir, version);
            if (Directory.Exists(target))
            {
                Log($"跳过（已存在）: {version}");
                TryDelete(zip);
                continue;
            }

            // ★ 验签：若同目录有 manifest.json + .sig，先验签再安装
            var mPath = Path.Combine(_paths.InboxDir, "manifest.json");
            var sPath = Path.Combine(_paths.InboxDir, "manifest.json.sig");
            if (File.Exists(mPath) || File.Exists(sPath))
            {
                if (!VerifyManifestSignature(mPath, sPath))
                {
                    Log($"离线包验签失败，拒绝安装: {Path.GetFileName(zip)}");
                    continue;
                }
                Log($"离线包验签通过: {Path.GetFileName(zip)}");
            }

            try
            {
                var tmp = target + ".tmp";
                TryDeleteDir(tmp);
                Directory.CreateDirectory(tmp);
                ZipFile.ExtractToDirectory(zip, tmp);

                // 校验完整性
                var manifest = IntegrityManifest.Load(tmp);
                if (manifest is null)
                {
                    Log($"离线包缺少 integrity.json，拒绝安装: {version}");
                    TryDeleteDir(tmp);
                    continue;
                }
                var (ok, detail) = manifest.Verify(tmp);
                if (!ok)
                {
                    Log($"离线包校验失败（{detail}），拒绝安装: {version}");
                    TryDeleteDir(tmp);
                    continue;
                }

                // 原子换名
                Directory.Move(tmp, target);
                Log($"离线包已安装: {version}");

                // 标记待切换
                WriteReady(version);
                TryDelete(zip);
            }
            catch (Exception ex)
            {
                Log($"离线包应用失败 {version}: {ex.Message}");
            }
        }
    }

    private static string? ExtractVersionFromName(string name)
    {
        // Lottery-1.4.3-full / Lottery-1.4.3-portable-win64 / 1.4.3
        var m = System.Text.RegularExpressions.Regex.Match(name, @"(\d+\.\d+\.\d+)");
        return m.Success ? m.Groups[1].Value : null;
    }

    // ─────────────────────────────────────────────────────
    // 换版
    // ─────────────────────────────────────────────────────

    /// <summary>写 ready.json：通知启动器下次启动切到该版本。</summary>
    public void WriteReady(string version)
    {
        Directory.CreateDirectory(_paths.UpdatesDir);
        // ★ AOT：匿名类型无法源生成，改用具名 ReadyMarker
        var ready = new ReadyMarker
        {
            Version = version,
            At = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
        };
        File.WriteAllText(_paths.ReadyFile,
            JsonSerializer.Serialize(ready, LauncherJsonContext.Default.ReadyMarker),
            new UTF8Encoding(false));
    }

    /// <summary>
    /// 应用 ready.json：切换 active 版本（保留 previous 供回滚）。
    /// </summary>
    public bool ApplyReady(LauncherState state)
    {
        if (!File.Exists(_paths.ReadyFile)) return false;

        try
        {
            var json = File.ReadAllText(_paths.ReadyFile, Encoding.UTF8);
            var doc = JsonDocument.Parse(json);
            var version = doc.RootElement.GetProperty("version").GetString();
            if (string.IsNullOrEmpty(version)) return false;

            var target = Path.Combine(_paths.AppDir, version);
            if (!Directory.Exists(target))
            {
                Log($"ready 指向的版本不存在: {version}");
                return false;
            }

            if (state.Active == version) return false;

            state.Previous = string.IsNullOrEmpty(state.Active) ? null : state.Active;
            state.Active = version;
            state.BootAttempts = 0;
            state.Save(_paths.StateFile);

            TryDelete(_paths.ReadyFile);
            Log($"已切换版本: {version}（上一版: {state.Previous ?? "无"}）");
            return true;
        }
        catch (Exception ex)
        {
            Log($"应用 ready.json 失败: {ex.Message}");
            return false;
        }
    }

    // ─────────────────────────────────────────────────────
    // 回滚
    // ─────────────────────────────────────────────────────

    /// <summary>
    /// 回滚到 previous。返回是否成功。
    /// </summary>
    public bool Rollback(LauncherState state)
    {
        if (string.IsNullOrEmpty(state.Previous))
        {
            Log("回滚失败：没有 previous 版本");
            return false;
        }

        var prevDir = Path.Combine(_paths.AppDir, state.Previous);
        if (!Directory.Exists(prevDir))
        {
            Log($"回滚失败：previous 目录不存在 {state.Previous}");
            return false;
        }

        var failed = state.Active;
        state.Active = state.Previous;
        state.Previous = null;
        state.BootAttempts = 0;
        state.Save(_paths.StateFile);

        Log($"已回滚: {failed} → {state.Active}");
        return true;
    }

    // ─────────────────────────────────────────────────────
    // 启动应用 + 健康检查
    // ─────────────────────────────────────────────────────

    /// <summary>
    /// 启动 app/&lt;active&gt;/ 下的 Electron 应用并做健康检查。
    ///
    /// @returns (退出码, 是否健康启动)
    /// </summary>
    public (int ExitCode, bool Healthy) LaunchApp(LauncherState state, int healthSeconds = 10)
    {
        var appDir = _runtime.PrepareVersion(state.Active);
        if (appDir is null)
        {
            Log($"装配版本失败: {state.Active}");
            return (-1, false);
        }

        var exe = Path.Combine(appDir, "Lottery.exe");
        var readyFile = Path.Combine(_paths.StagedDir, $".window-ready-{Guid.NewGuid():N}");
        Log($"启动: {exe}");
        var psi = new ProcessStartInfo
        {
            FileName = exe,
            WorkingDirectory = appDir,
            UseShellExecute = false,
            // 关键：清除 ELECTRON_RUN_AS_NODE（M0 踩过的坑，
            // 它会让 electron 以纯 Node 模式运行，require('electron') 返回空对象）
            Environment = { },
        };
        psi.Environment.Remove("ELECTRON_RUN_AS_NODE");
        psi.Environment["LOTTERY_ROOT"] = _paths.Root;
        psi.Environment["LOTTERY_WINDOW_READY_FILE"] = readyFile;

        try
        {
            using var proc = Process.Start(psi);
            if (proc is null) return (-1, false);

            var elapsed = Stopwatch.StartNew();
            var showedWindow = false;
            while (elapsed.Elapsed.TotalSeconds < healthSeconds)
            {
                if (proc.WaitForExit(50))
                {
                    // 旧版通过窗口句柄识别，新版用就绪文件覆盖快速关闭的情况。
                    if (proc.ExitCode == 0 && (showedWindow || File.Exists(readyFile)))
                    {
                        MarkHealthy(state);
                        return (0, true);
                    }
                    Log($"应用启动后立即退出，退出码 {proc.ExitCode}");
                    return (proc.ExitCode, false);
                }
                if (!showedWindow)
                {
                    proc.Refresh();
                    showedWindow = File.Exists(readyFile) || proc.MainWindowHandle != IntPtr.Zero;
                }
            }

            MarkHealthy(state);
            Log("健康检查通过（进程存活）");

            proc.WaitForExit();
            return (proc.ExitCode, true);
        }
        catch (Exception ex)
        {
            Log($"启动失败: {ex.Message}");
            return (-1, false);
        }
        finally
        {
            TryDelete(readyFile);
        }
    }

    private void MarkHealthy(LauncherState state)
    {
        if (state.BootAttempts == 0) return;
        state.BootAttempts = 0;
        state.Save(_paths.StateFile);
    }

    // ─────────────────────────────────────────────────────
    // 验签（ECDSA P-256，DESIGN.md §14.7）
    // ─────────────────────────────────────────────────────

    /// <summary>
    /// 验证 manifest.json 的 ECDSA P-256 签名。
    ///
    /// 签名覆盖「规范化后的 manifest 字节」：JSON 键排序、无多余空白。
    /// 这是免签名分发时代唯一能防住镜像站篡改的手段 ——
    /// 验签失败一律拒绝安装。
    /// </summary>
    /// <param name="manifestPath">manifest.json 路径</param>
    /// <param name="sigPath">manifest.json.sig 路径（base64 DER）</param>
    public static bool VerifyManifestSignature(string manifestPath, string sigPath)
    {
        if (!Keys.IsConfigured)
        {
            Log("⚠️ 未配置验签公钥（Keys.cs），跳过验签 —— 仅开发模式可用");
            return true;
        }
        if (!File.Exists(manifestPath) || !File.Exists(sigPath))
        {
            Log("验签失败：缺少 manifest 或签名文件");
            return false;
        }

        try
        {
            // ★ 签原始字节（不做 JSON 规范化）：
            //   Node 的 JSON.stringify 与 .NET 的 JsonSerializer 在数字格式/
            //   转义/空白上无法逐字节一致，两侧各自 canonicalize 必然失配
            //   （已实测）。签原始字节则完全确定。
            var data = File.ReadAllBytes(manifestPath);
            var sigB64 = File.ReadAllText(sigPath, Encoding.UTF8).Trim();
            var sig = Convert.FromBase64String(sigB64);

            using var ecdsa = ECDsa.Create();
            ecdsa.ImportFromPem(Keys.UpdateSigningPublicKey);

            // ★ 必须显式指定 DER 格式：
            //   .NET 的 VerifyData(data, sig, hash) 默认按 IEEE P1363 解析，
            //   而 Node 的 createSign().sign() 输出 DER Sequence
            //   → 不指定格式会误判为验签失败（实测踩到）
            var ok = ecdsa.VerifyData(data, sig, HashAlgorithmName.SHA256,
                DSASignatureFormat.Rfc3279DerSequence);
            if (!ok) Log("验签失败：签名与 manifest 不匹配（可能被篡改）");
            return ok;
        }
        catch (Exception ex)
        {
            Log($"验签异常: {ex.Message}");
            return false;
        }
    }

    // ─────────────────────────────────────────────────────
    // 工具
    // ─────────────────────────────────────────────────────

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private static void TryDeleteDir(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, recursive: true); } catch { }
    }

    internal static void Log(string msg)
    {
        Console.WriteLine($"[launcher] {msg}");
    }
}
