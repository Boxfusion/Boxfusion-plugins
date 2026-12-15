namespace SheshaExplorer;

using System.Diagnostics;

public static class GitChurn
{
    public static double GetMultiplier(string repoRoot, string filePath, int months = 6)
    {
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName               = "git",
                WorkingDirectory       = repoRoot,
                RedirectStandardOutput = true,
                RedirectStandardError  = true,
                UseShellExecute        = false,
                CreateNoWindow         = true
            };
            psi.ArgumentList.Add("log");
            psi.ArgumentList.Add($"--since={months} months ago");
            psi.ArgumentList.Add("--format=%H");
            psi.ArgumentList.Add("--");
            psi.ArgumentList.Add(filePath);

            using var process = Process.Start(psi);
            if (process == null)
                return 1.0;

            var stdout = process.StandardOutput.ReadToEnd();
            process.WaitForExit();

            if (process.ExitCode != 0)
                return 1.0;

            var commitCount = stdout
                .Split('\n')
                .Count(line => !string.IsNullOrWhiteSpace(line));

            if (commitCount == 0)
                return 1.0;

            // Boost scales linearly with recent commit count, capped at 20 commits
            // (2.0x multiplier) so a single file thrashing in the window can't
            // dominate the risk score indefinitely.
            return 1.0 + Math.Min(commitCount, 20) * 0.05;
        }
        catch
        {
            return 1.0;
        }
    }
}
