[CmdletBinding()]
param(
    [ValidateSet('Menu', 'Start', 'Status')]
    [string] $Action = 'Menu'
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).ProviderPath
Set-Location -LiteralPath $repo
$backend = Join-Path $PSScriptRoot 'desktop.mjs'
$logPath = Join-Path $repo '.pm\desktop\desktop.log'

function Start-DesktopCommand([string] $command) {
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { throw 'Windows could not find Node.js. Make node.exe available on your user PATH, then reopen the panel.' }
    if (-not (Test-Path -LiteralPath $backend -PathType Leaf)) { throw "The PM desktop controller is missing from $repo." }

    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $node.Source
    $info.Arguments = '"{0}" {1}' -f $backend, $command
    $info.WorkingDirectory = $repo
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8
    $info.StandardErrorEncoding = [Text.Encoding]::UTF8
    $process = [System.Diagnostics.Process]::Start($info)
    # Drain both pipes immediately, including while the form is busy painting.
    return [pscustomobject]@{
        Process = $process
        Output = $process.StandardOutput.ReadToEndAsync()
        Errors = $process.StandardError.ReadToEndAsync()
        Command = $command
    }
}

function Read-DesktopResult($operation) {
    try {
        $output = $operation.Output.GetAwaiter().GetResult()
        $errors = $operation.Errors.GetAwaiter().GetResult()
        try { $result = $output | ConvertFrom-Json -ErrorAction Stop } catch { $result = $null }
        if ($null -eq $result -or $result.ok -isnot [bool] -or [string]::IsNullOrWhiteSpace($result.message)) {
            if (-not [string]::IsNullOrWhiteSpace($errors)) { throw $errors.Trim() }
            throw 'The desktop controller returned no usable status. See Log for details.'
        }
        if ($operation.Process.ExitCode -ne 0) { $result.ok = $false }
        return $result
    } finally {
        $operation.Process.Dispose()
    }
}

if ($Action -ne 'Menu') {
    try {
        $operation = Start-DesktopCommand $Action.ToLowerInvariant()
        $operation.Process.WaitForExit()
        $result = Read-DesktopResult $operation
    } catch {
        $result = [pscustomobject]@{ ok = $false; state = 'error'; message = $_.Exception.Message }
    }
    if ($Action -eq 'Start' -and -not $result.ok) {
        # Sign-in is silent. Preserve failures that happened before Node could log.
        [IO.Directory]::CreateDirectory((Split-Path -Parent $logPath)) | Out-Null
        [IO.File]::AppendAllText($logPath, ('{0:u}  {1}{2}' -f [DateTime]::UtcNow, $result.message, [Environment]::NewLine))
    }
    $result | ConvertTo-Json -Compress
    if ($result.ok) { exit 0 } else { exit 1 }
}

try {
    . (Join-Path $PSScriptRoot 'PmDesktopWindow.ps1')
    $ui = New-PmPanel $repo
} catch {
    # The shortcut runs hidden: show why the panel could not open.
    Add-Type -AssemblyName PresentationFramework
    $null = [Windows.MessageBox]::Show('The Command Center panel could not open. ' + $_.Exception.Message, 'ERA PM Command Center', 'OK', 'Error')
    exit 1
}

# R142: the panel polls the controller's status so the Server, Chrome and Phone
# tiles stay current. A command and a poll can run side by side; status takes no lock.
$pollEvery = [TimeSpan]::FromSeconds(3)
$script:pending = $null
$script:probe = $null
$script:nextPoll = [DateTime]::MinValue
$script:status = [pscustomobject]@{ ok = $true; state = 'checking'; message = '' }
$script:notice = $null
$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(150)

function Test-OperationDone($operation) {
    return $null -ne $operation -and $operation.Process.HasExited -and $operation.Output.IsCompleted -and $operation.Errors.IsCompleted
}

function New-PanelNotice([bool] $ok, [string] $text) {
    return [pscustomobject]@{ ok = $ok; text = $text; until = [DateTime]::UtcNow.AddSeconds(15) }
}

function Update-Panel {
    if ($null -ne $script:notice -and [DateTime]::UtcNow -gt $script:notice.until) { $script:notice = $null }
    Set-PmPanelStatus $ui $script:status $script:notice
    if ($null -ne $script:pending) { Set-PmPanelBusy $ui $true $script:pending.Label }
    else { Set-PmPanelBusy $ui $false }
}

function Invoke-PanelCommand([string] $command, [string] $progressText) {
    if ($null -ne $script:pending) { return }
    $script:notice = $null
    try {
        $operation = Start-DesktopCommand $command
        $operation | Add-Member -NotePropertyName Label -NotePropertyValue $progressText
        $script:pending = $operation
    } catch {
        $script:notice = New-PanelNotice $false ($_.Exception.Message)
    }
    Update-Panel
}

function Complete-PanelCommand($operation) {
    try {
        $result = Read-DesktopResult $operation
        if ($operation.Command -eq 'open' -and $result.ok) {
            $address = $null
            if (-not [Uri]::TryCreate([string]$result.url, [UriKind]::Absolute, [ref]$address) -or
                $address.Scheme -ne 'http' -or -not $address.IsLoopback) {
                throw 'The controller did not return a local Command Center address. See Log for details.'
            }
            Start-Process -FilePath $address.AbsoluteUri
        }
        # A refusal or failure stays on screen; a success shows in the tiles.
        if (-not $result.ok) { $script:notice = New-PanelNotice $false ([string]$result.message) }
        elseif ($operation.Command -eq 'reload') { $script:notice = New-PanelNotice $true ([string]$result.message) }
        # Refusals (busy, build-failed, refused) describe the command, not the server.
        if ([string]$result.state -in @('running', 'starting', 'waiting', 'stopped', 'failed', 'manual', 'occupied', 'other-bridge')) { $script:status = $result }
    } catch {
        $script:notice = New-PanelNotice $false ($_.Exception.Message)
    }
}

$timer.Add_Tick({
    if (Test-OperationDone $script:pending) {
        $operation = $script:pending
        $script:pending = $null
        Complete-PanelCommand $operation
        $script:nextPoll = [DateTime]::MinValue
        Update-Panel
    }
    if (Test-OperationDone $script:probe) {
        $probe = $script:probe
        $script:probe = $null
        try { $script:status = Read-DesktopResult $probe }
        catch { $script:status = [pscustomobject]@{ ok = $false; state = 'error'; message = $_.Exception.Message } }
        Update-Panel
    }
    if ($null -eq $script:probe -and [DateTime]::UtcNow -ge $script:nextPoll) {
        $script:nextPoll = [DateTime]::UtcNow + $pollEvery
        try { $script:probe = Start-DesktopCommand 'status' }
        catch {
            $script:status = [pscustomobject]@{ ok = $false; state = 'error'; message = $_.Exception.Message }
            Update-Panel
        }
    }
})

$ui.OpenButton.Add_Click({ Invoke-PanelCommand 'open' 'Opening' })
$ui.RestartButton.Add_Click({ Invoke-PanelCommand 'restart' 'Restarting' })
$ui.RebuildButton.Add_Click({ Invoke-PanelCommand 'rebuild' 'Building, then restarting' })
$ui.ReloadButton.Add_Click({ Invoke-PanelCommand 'reload' 'Reloading Chrome' })
$ui.LogButton.Add_Click({
    try {
        if (Test-Path -LiteralPath $logPath -PathType Leaf) {
            Start-Process -FilePath notepad.exe -ArgumentList ('"{0}"' -f $logPath)
        } else {
            $script:notice = New-PanelNotice $false ('No log yet.')
            Update-Panel
        }
    } catch { $script:notice = New-PanelNotice $false ($_.Exception.Message); Update-Panel }
})
$ui.FolderButton.Add_Click({ try { Start-Process -FilePath explorer.exe -ArgumentList ('"{0}"' -f $repo) } catch { } })
$ui.Window.Add_ContentRendered({ $timer.Start() })
Update-Panel
try {
    $null = $ui.Window.ShowDialog()
} finally {
    $timer.Stop()
    # Closing the panel leaves a requested rebuild or restart running.
    foreach ($operation in @($script:pending, $script:probe)) { if ($null -ne $operation) { $operation.Process.Dispose() } }
}
