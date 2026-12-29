# Asks Microsoft Word for the PDF of a Word file. Run by src/word_pdf.rs as the text of
# powershell.exe -Command (Windows PowerShell 5.1): ASCII only and no double quote in here. The
# paths come in the environment. Prints lines that start with openspecs: word <process id> <start
# time> when Word is known; changed just before settings of Word are changed, unchanged once Word
# confirms that they are back; ok, or error <number> <message>, as soon as the PDF is there or not;
# left <message> when the Word it started may still be there.
#
# Word gives every New-Object an instance of its own; that one is hidden, used and closed. A Word
# that shows a window or has a document, also one in Protected View, is not ours alone: it is never
# quit. Only contents lists and page numbers are updated: Fields.Update() would also ask the
# questions of FILLIN and ASK fields, in a window no one sees.
#
# When Word refuses to give a property (it does while it is busy), PowerShell gives $null and no
# error, whatever $ErrorActionPreference says. Methods and assignments do throw. So a property that
# decides something is tested for $null, and items are asked with Item(), a method: foreach over a
# collection that refuses can give the collection itself.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$clock = [System.Diagnostics.Stopwatch]::StartNew()
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }

function Say([string]$text) {
    $line = 'openspecs ' + ($text -replace '\s+', ' ')
    [Console]::Out.WriteLine($line)
}

# Without saving. 0 = wdDoNotSaveChanges; the form without it is for a Word that refuses it.
function Close-Document($d, [bool]$plain) {
    $d.Saved = $true
    if ($plain) { [void]$d.Close() } else { [void]$d.Close(0) }
}

# What is in Word at this moment. An error when Word leaves one question without an answer: no
# answer is not 'nothing there'.
function Get-Look {
    $all = $word.Documents
    if ($null -eq $all) { throw 'Word did not give its documents' }
    $count = $all.Count
    if ($null -eq $count) { throw 'Word did not say how many documents it has' }
    $guarded = $word.ProtectedViewWindows
    if ($null -eq $guarded) { throw 'Word did not give its Protected View windows' }
    $others = $guarded.Count
    if ($null -eq $others) { throw 'Word did not say how many Protected View windows it has' }
    $look = @{}
    $look.All = $all
    $look.Ours = $null
    $look.Empty = $count -eq 0 -and $others -eq 0
    for ($n = 1; $n -le $count; $n++) {
        $d = $all.Item($n)
        $title = $d.Name
        if ($null -eq $title) { throw 'Word did not give the name of a document' }
        if ($title -eq $name) { $look.Ours = $d } else { $others++ }
    }
    $look.Others = $others
    $shows = $word.Visible
    if ($null -eq $shows) { throw 'Word did not say if it shows a window' }
    $look.Shows = $shows
    $look.InUse = $shows -or -not $look.Empty
    return $look
}

# Whether an error says that Word is no longer there: 0x800706BA, the server is unavailable, or
# 0x80010108, the object is disconnected. PowerShell can wrap the error of Word in its own.
function Test-Gone($e) {
    while ($null -ne $e) {
        if ($e.HResult -eq -2147023174 -or $e.HResult -eq -2147417848) { return $true }
        $e = $e.InnerException
    }
    return $false
}

function Restore-Settings {
    $word.DisplayAlerts = $alerts
    $word.AutomationSecurity = $security
    # a refused read is $null, and that is not equal to a number either
    if ($word.DisplayAlerts -ne $alerts -or $word.AutomationSecurity -ne $security) {
        throw 'Word did not confirm its settings'
    }
    Say 'unchanged'
}

# Brings the contents lists of our document up to date, or only their page numbers.
function Update-Lists([bool]$numbers) {
    $count = $null
    for ($i = 0; $i -lt 10 -and $null -eq $count; $i++) {
        if ($i -gt 0) { Start-Sleep -Milliseconds 500 }
        $lists = $doc.TablesOfContents
        # $null.Count is 0
        if ($null -ne $lists) { $count = $lists.Count }
    }
    if ($null -eq $count) { throw 'Word did not give the contents lists' }
    for ($n = 1; $n -le $count; $n++) {
        $list = $lists.Item($n)
        if ($numbers) { [void]$list.UpdatePageNumbers() } else { [void]$list.Update() }
    }
}

# Puts the settings back, then closes our document and quits Word if no one else is in it. Someone
# can be in it by now, and Word refuses every request while a dialog is open: the settings are tried
# for 40 s, but not beyond 170 s, because the program that runs this script ends it after 180. The
# rest is tried ten times, and looked at again each time. When Word is gone there is nothing left to
# try; the program then finds out if its process still runs.
function Exit-Word {
    $back = -not $changed
    $until = [Math]::Min($clock.Elapsed.TotalSeconds + 40.0, 170.0)
    while (-not $back) {
        try {
            Restore-Settings
            $back = $true
        } catch {
            if (Test-Gone $_.Exception) { Say 'left Word is gone'; return }
            if ($clock.Elapsed.TotalSeconds -ge $until) { break }
            Start-Sleep -Milliseconds 500
        }
    }
    $why = 'Word is busy'
    for ($i = 0; $i -lt 10; $i++) {
        if ($i -gt 0) { Start-Sleep -Milliseconds 500 }
        $plain = ($i % 2) -eq 1
        try {
            $look = Get-Look
            $ours = $look.Ours
            if ($null -ne $ours) { Close-Document $ours $plain }
            if ($look.Shows -or $look.Others -gt 0) {
                # someone opened a document meanwhile and Windows gave it to our Word
                $word.Visible = $true
                if (-not $back) { Restore-Settings }
                return
            }
            # once more, just before: someone could have come since
            $look = Get-Look
            if ($look.InUse) { continue }
            if ($plain) { [void]$word.Quit() } else { [void]$word.Quit(0) }
            # settings not confirmed are not called so here: the program looks if the process is gone
            return
        } catch {
            if (Test-Gone $_.Exception) { Say 'left Word is gone'; return }
            $why = $_.Exception.Message
        }
    }
    Say ('left ' + $why)
}

$word = $null; $docs = $null; $doc = $null
$look = $null; $own = $false; $changed = $false
$name = Split-Path -Leaf $env:OPENSPECS_DOCX
$alerts = -1; $security = 1  # what a new Word has: wdAlertsAll, msoAutomationSecurityLow
try {
    $word = New-Object -ComObject Word.Application
    $why = ''
    for ($i = 0; $i -lt 10 -and $null -eq $look; $i++) {
        if ($i -gt 0) { Start-Sleep -Milliseconds 500 }
        try { $look = Get-Look } catch { $why = $_.Exception.Message }
    }
    if ($null -eq $look) { throw $why }
    if ($look.InUse) { throw 'Word gave an instance that is in use' }
    $own = $true
    $docs = $look.All
    # without an answer the values of a new Word stay
    $read = $word.DisplayAlerts
    if ($null -ne $read) { $alerts = $read }
    $read = $word.AutomationSecurity
    if ($null -ne $read) { $security = $read }
    Say 'changed'
    $changed = $true
    $word.DisplayAlerts = 0       # wdAlertsNone
    # A .docx holds no macros, but it can name an attached template (.dotm) that does.
    $word.AutomationSecurity = 3  # msoAutomationSecurityForceDisable

    # Which process is it? Only needed to end it when it hangs, so a failure is no matter. A
    # window has the number of its process, and only a document has a window.
    $blank = $null
    try {
        $blank = $docs.Add()
        $code = '[DllImport(~user32.dll~)] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint id);'
        $code = $code.Replace('~', [string][char]34)
        Add-Type -Namespace OpenSpecs -Name Native -MemberDefinition $code
        [uint32]$id = 0
        $window = [IntPtr]$word.ActiveWindow.Hwnd
        [void][OpenSpecs.Native]::GetWindowThreadProcessId($window, [ref]$id)
        $process = Get-Process -Id $id
        $start = $process.StartTime.ToFileTimeUtc()
        if ($process.ProcessName -eq 'WINWORD') { Say ('word {0} {1}' -f $id, $start) }
    } catch { }
    if ($null -ne $blank) {
        try { Close-Document $blank $false } catch { Close-Document $blank $true }
    }

    # FileName, ConfirmConversions, ReadOnly, AddToRecentFiles
    $doc = $docs.Open($env:OPENSPECS_DOCX, $false, $true, $false)
    $doc.Repaginate()
    Update-Lists $false
    # the list itself takes pages: now that it has its full length, the numbers are final
    $doc.Repaginate()
    Update-Lists $true

    # OutputFileName, ExportFormat 17 = PDF, OpenAfterExport, OptimizeFor 0 = print,
    # Range 0 = all, From, To, Item 0 = without markup, IncludeDocProps, KeepIRM,
    # CreateBookmarks 1 = headings, DocStructureTags, BitmapMissingFonts, UseISO19005_1
    $doc.ExportAsFixedFormat($env:OPENSPECS_PDF, 17, $false, 0, 0, 1, 1, 0, $true, $true, 1, $true, $true, $false)
    Say 'ok' # before Word is quit: that can hang too, and the PDF is there
} catch {
    Say ('error {0} {1}' -f $_.Exception.HResult, $_.Exception.Message)
} finally {
    if ($own) { Exit-Word }
    elseif ($null -ne $word -and $null -eq $look) { Say 'left Word did not answer the first questions' }
    foreach ($o in $doc, $docs, $word) {
        if ($null -ne $o) { try { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($o) } catch { } }
    }
    $doc = $null; $docs = $null; $look = $null; $word = $null
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
