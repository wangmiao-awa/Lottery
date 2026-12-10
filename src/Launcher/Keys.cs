namespace Lottery.Launcher;

/// <summary>
/// 更新包验签公钥（ECDSA P-256 SPKI PEM）。
///
/// ⚠️ 这是**公钥**，可以安全地提交进仓库。
///    私钥在 %USERPROFILE%\.lottery\update-signing.key，永不入库。
///
/// 生成/更新流程：
///   1. node scripts/sign-manifest.mjs --gen-key   （首次，生成密钥对）
///   2. 把打印出的公钥粘贴到下面的常量
///   3. node scripts/sign-manifest.mjs             （每次发布签名）
///
/// 验签失败时启动器**一律拒绝**安装更新 —— 这是免签名分发时代
/// 唯一能防住「镜像站塞一个改过的包」的手段（DESIGN.md §14.7）。
/// </summary>
internal static class Keys
{
    /// <summary>
    /// 更新签名公钥（SPKI PEM）。
    /// 空字符串 = 未配置，启动器将跳过验签（仅开发模式）。
    /// </summary>
    public const string UpdateSigningPublicKey = """
-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEzUQqqKikWkPt73X6cb8Hq2jcu3qO
Wz4HPVzXCZ8f4ANmi8ycyqXKH+9gfp4D9QXDwprbmHrHTYTh91kKT2cylA==
-----END PUBLIC KEY-----
""";

    /// <summary>是否已配置公钥（未配置时跳过验签并告警）。</summary>
    public static bool IsConfigured => !string.IsNullOrWhiteSpace(UpdateSigningPublicKey);
}
