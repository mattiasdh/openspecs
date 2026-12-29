# Ends the Word that word-pdf.ps1 started and that hangs. ASCII only, no double quote. Only when it
# is certain: the very process it named, by number and start time, no window of it shows, and the
# window of each document in it, hidden too, has the name of ours. Prints openspecs ended when that
# process is gone, also when it was gone before.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Each document of Word has a main window of its own, of the class OpusApp, with its name as the
# title. GetWindowText reads the title of another program without asking it, so a Word that hangs
# does not hang this. ~ stands for the double quote.
$code = '
delegate bool Each(IntPtr w, IntPtr p);
[DllImport(~user32.dll~)] static extern bool EnumWindows(Each each, IntPtr p);
[DllImport(~user32.dll~)] static extern uint GetWindowThreadProcessId(IntPtr w, out uint id);
[DllImport(~user32.dll~)] static extern bool IsWindowVisible(IntPtr w);
[DllImport(~user32.dll~, CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, System.Text.StringBuilder s, int size);
[DllImport(~user32.dll~, CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, System.Text.StringBuilder s, int size);
public static bool OnlyOurs(uint process, string name) {
    bool only = true;
    bool all = EnumWindows(delegate(IntPtr w, IntPtr p) {
        uint id;
        GetWindowThreadProcessId(w, out id);
        if (id != process) return true;
        System.Text.StringBuilder title = new System.Text.StringBuilder(1000);
        System.Text.StringBuilder kind = new System.Text.StringBuilder(300);
        GetWindowText(w, title, 1000);
        if (GetClassName(w, kind, 300) == 0) only = false;
        string t = title.ToString();
        bool empty = t == ~~ || t == ~Word~ || t == ~Microsoft Word~;
        if (IsWindowVisible(w)) only = false;
        if (kind.ToString() == ~OpusApp~ && !empty && !t.Contains(name)) only = false;
        return true;
    }, IntPtr.Zero);
    return all && only;
}'
$code = $code.Replace('~', [string][char]34)

# The process, or $null when it is gone. PowerShell gives $null, no error, for a property that cannot
# be read: that is not 'gone', so it is an error here and nothing is ended or said.
function Get-Ours {
    $p = Get-Process -Id $env:OPENSPECS_WORD_ID -ErrorAction SilentlyContinue
    if ($null -eq $p) { return $null }
    $exited = $p.HasExited
    if ($null -eq $exited) { throw 'not known if the process still runs' }
    if ($exited) { return $null }
    $kind = $p.ProcessName
    $time = $p.StartTime
    if ($null -eq $kind -or $null -eq $time) { throw 'not known which process it is' }
    $start = [string]$time.ToFileTimeUtc()
    if ($kind -eq 'WINWORD' -and $start -eq $env:OPENSPECS_WORD_START) { return $p }
    return $null
}

$gone = $true
$p = Get-Ours
if ($null -ne $p) {
    Add-Type -Namespace OpenSpecs -Name Windows -MemberDefinition $code
    $gone = $false
    $id = [uint32]$env:OPENSPECS_WORD_ID
    if ([OpenSpecs.Windows]::OnlyOurs($id, $env:OPENSPECS_NAME)) {
        $p.Kill()
        $gone = $p.WaitForExit(5000)
    }
}
if ($gone) { [Console]::Out.WriteLine('openspecs ended') }
