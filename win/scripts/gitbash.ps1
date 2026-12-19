<#
.SYNOPSIS
  Sets up Git Bash inside Windows Terminal, installing Git for Windows (and Windows Terminal) with winget when missing.

.DESCRIPTION
  install  Installs Git for Windows if bash.exe is not found, then adds or updates a "Git Bash" profile in
           Windows Terminal's settings.json (command line, icon, starting directory), makes it the default
           profile and binds Ctrl+C to copy (it still interrupts when nothing is selected) and Ctrl+V to paste.
           The previous settings.json is kept as settings.json.bak. Running it again changes only what differs.
  status   Prints where Git Bash and the Windows Terminal settings are, and what is already set up. Changes nothing.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File gitbash.ps1 install -Dir "%USERPROFILE%\Code"
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet('install', 'status')]
    [string]$Command = 'status',

    # Starting directory of the profile. Environment variables like %USERPROFILE% are kept as written.
    [string]$Dir = '%USERPROFILE%',

    # Add or update the profile but leave the default profile as it is.
    [switch]$NoDefault,

    # Leave the Ctrl+C / Ctrl+V bindings as they are.
    [switch]$NoKeys,

    # Use this settings.json instead of finding Windows Terminal's (for testing).
    [string]$SettingsPath
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

# Used only when no Git Bash profile exists yet; an existing one keeps its guid.
$NewProfileGuid = '{b4d1e7a2-6c3f-4e8a-9a51-2f0c7d9e3b61}'
# The dynamic profile that Git for Windows itself can register with Windows Terminal.
$GitDynamicGuid = '{2ece5bfe-50ed-5f3a-ab87-5cd4baafed2b}'

function Write-Step([string]$Text) { Write-Host "-> $Text" }

# ---------------------------------------------------------------- Git Bash

function Find-GitBash {
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Git\bin\bash.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Git\bin\bash.exe')
    )
    if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} 'Git\bin\bash.exe') }
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }

    # git.exe on PATH lives in <root>\cmd or <root>\bin; bash.exe is in <root>\bin.
    $git = Get-Command git.exe -ErrorAction SilentlyContinue
    if ($git) {
        $root = Split-Path (Split-Path $git.Source -Parent) -Parent
        $bash = Join-Path $root 'bin\bash.exe'
        if (Test-Path -LiteralPath $bash) { return $bash }
    }
    return $null
}

function Assert-Winget {
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw 'winget is not available. Install "App Installer" from the Microsoft Store, then run this again.'
    }
}

function Install-WithWinget([string]$Id, [string]$Label) {
    Assert-Winget
    Write-Step "Installing $Label with winget (Windows may ask for administrator permission)..."
    & winget.exe install --id $Id --exact --source winget --silent --accept-package-agreements --accept-source-agreements
    # 0 = installed; -1978335189 (0x8A15002B) = already installed / no newer version.
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) {
        throw "winget could not install $Label (exit code $LASTEXITCODE)."
    }
}

# ---------------------------------------------------------------- Windows Terminal

function Get-TerminalSettingsCandidates {
    @(
        (Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json'),
        (Join-Path $env:LOCALAPPDATA 'Packages\Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe\LocalState\settings.json'),
        (Join-Path $env:LOCALAPPDATA 'Microsoft\Windows Terminal\settings.json')
    )
}

function Test-TerminalInstalled {
    if (Get-Command wt.exe -ErrorAction SilentlyContinue) { return $true }
    return [bool](Get-AppxPackage -Name 'Microsoft.WindowsTerminal*' -ErrorAction SilentlyContinue)
}

function Find-TerminalSettings {
    if ($SettingsPath) { return $SettingsPath }
    foreach ($c in Get-TerminalSettingsCandidates) { if (Test-Path -LiteralPath $c) { return $c } }
    return $null
}

# ---------------------------------------------------------------- JSON with comments

# settings.json may hold // and /* */ comments and trailing commas, which Windows PowerShell 5.1 cannot parse.
function Remove-JsonComments([string]$Text) {
    $sb = New-Object System.Text.StringBuilder
    $i = 0; $n = $Text.Length; $inString = $false
    while ($i -lt $n) {
        $ch = $Text[$i]
        if ($inString) {
            [void]$sb.Append($ch)
            if ($ch -eq '\' -and $i + 1 -lt $n) { [void]$sb.Append($Text[$i + 1]); $i += 2; continue }
            if ($ch -eq '"') { $inString = $false }
            $i++; continue
        }
        if ($ch -eq '"') { $inString = $true; [void]$sb.Append($ch); $i++; continue }
        if ($ch -eq '/' -and $i + 1 -lt $n -and $Text[$i + 1] -eq '/') {
            while ($i -lt $n -and $Text[$i] -ne "`n") { $i++ }
            continue
        }
        if ($ch -eq '/' -and $i + 1 -lt $n -and $Text[$i + 1] -eq '*') {
            $end = $Text.IndexOf('*/', $i + 2)
            $i = if ($end -lt 0) { $n } else { $end + 2 }
            continue
        }
        if ($ch -eq ',') {
            # Drop a trailing comma: one followed only by whitespace and } or ].
            $j = $i + 1
            while ($j -lt $n -and [char]::IsWhiteSpace($Text[$j])) { $j++ }
            if ($j -lt $n -and ($Text[$j] -eq '}' -or $Text[$j] -eq ']')) { $i++; continue }
        }
        [void]$sb.Append($ch); $i++
    }
    return $sb.ToString()
}

function ConvertTo-JsonString([string]$s) {
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    foreach ($ch in $s.ToCharArray()) {
        switch ($ch) {
            '"' { [void]$sb.Append('\"') }
            '\' { [void]$sb.Append('\\') }
            "`n" { [void]$sb.Append('\n') }
            "`r" { [void]$sb.Append('\r') }
            "`t" { [void]$sb.Append('\t') }
            default {
                if ([int]$ch -lt 0x20 -or ([int]$ch -ge 0xE000 -and [int]$ch -le 0xF8FF)) {
                    # Control characters, and private-use glyphs (icon fonts) kept readable as escapes.
                    [void]$sb.AppendFormat('\u{0:x4}', [int]$ch)
                } else { [void]$sb.Append($ch) }
            }
        }
    }
    [void]$sb.Append('"')
    return $sb.ToString()
}

# Pretty-prints like Windows Terminal does (4 spaces), instead of ConvertTo-Json's odd 5.1 layout.
function ConvertTo-PrettyJson($Value, [int]$Indent = 0) {
    $pad = ' ' * (4 * $Indent); $inner = ' ' * (4 * ($Indent + 1))
    if ($null -eq $Value) { return 'null' }
    if ($Value -is [bool]) { return $(if ($Value) { 'true' } else { 'false' }) }
    if ($Value -is [string]) { return ConvertTo-JsonString $Value }
    if ($Value -is [int] -or $Value -is [long] -or $Value -is [decimal] -or $Value -is [double] -or $Value -is [single]) {
        return ([System.IFormattable]$Value).ToString($null, [System.Globalization.CultureInfo]::InvariantCulture)
    }
    if ($Value -is [System.Management.Automation.PSCustomObject]) {
        $props = @($Value.PSObject.Properties)
        if ($props.Count -eq 0) { return '{}' }
        $parts = foreach ($p in $props) { "$inner$(ConvertTo-JsonString $p.Name): $(ConvertTo-PrettyJson $p.Value ($Indent + 1))" }
        return "{`n$($parts -join ",`n")`n$pad}"
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $items = @($Value)
        if ($items.Count -eq 0) { return '[]' }
        $parts = foreach ($it in $items) { "$inner$(ConvertTo-PrettyJson $it ($Indent + 1))" }
        return "[`n$($parts -join ",`n")`n$pad]"
    }
    return ConvertTo-JsonString ([string]$Value)
}

function Set-Prop($Object, [string]$Name, $Value) {
    if ($Object.PSObject.Properties[$Name]) { $Object.$Name = $Value }
    else { $Object | Add-Member -NotePropertyName $Name -NotePropertyValue $Value }
}

function Get-Prop($Object, [string]$Name) {
    if ($null -ne $Object -and $Object.PSObject.Properties[$Name]) { return $Object.$Name }
    return $null
}

# ---------------------------------------------------------------- settings changes

function Find-GitBashProfile($Settings) {
    $list = @(Get-Prop (Get-Prop $Settings 'profiles') 'list')
    foreach ($p in $list) {
        $cmd = [string](Get-Prop $p 'commandline')
        if ($cmd -match '\\Git\\(usr\\)?bin\\bash\.exe') { return $p }
    }
    foreach ($p in $list) {
        if ((Get-Prop $p 'guid') -eq $GitDynamicGuid -or (Get-Prop $p 'source') -eq 'Git') { return $p }
    }
    foreach ($p in $list) { if ([string](Get-Prop $p 'name') -match '^\s*git\s*bash\s*$') { return $p } }
    return $null
}

function Update-Settings($Settings, [string]$Bash) {
    $changes = New-Object System.Collections.Generic.List[string]
    $gitRoot = Split-Path (Split-Path $Bash -Parent) -Parent
    $icon = Join-Path $gitRoot 'mingw64\share\git\git-for-windows.ico'

    if (-not (Get-Prop $Settings 'profiles')) { Set-Prop $Settings 'profiles' ([pscustomobject]@{ list = @() }) }
    $profiles = $Settings.profiles
    if (-not (Get-Prop $profiles 'list')) { Set-Prop $profiles 'list' @() }

    $profile = Find-GitBashProfile $Settings
    if (-not $profile) {
        $profile = [pscustomobject]@{ guid = $NewProfileGuid; name = 'Git Bash' }
        $profiles.list = @($profiles.list) + $profile
        $changes.Add('added the Git Bash profile')
    }

    $wanted = [ordered]@{
        commandline       = "`"$Bash`" -i -l"
        icon              = $icon
        startingDirectory = $Dir
        hidden            = $false
    }
    # A profile generated by Git for Windows gets its command line from its source; don't pin one on it.
    if (Get-Prop $profile 'source') { $wanted.Remove('commandline') }
    foreach ($k in $wanted.Keys) {
        if ((Get-Prop $profile $k) -ne $wanted[$k]) {
            Set-Prop $profile $k $wanted[$k]
            $changes.Add("set $k = $($wanted[$k])")
        }
    }

    if (-not $NoDefault -and (Get-Prop $Settings 'defaultProfile') -ne $profile.guid) {
        Set-Prop $Settings 'defaultProfile' $profile.guid
        $changes.Add('made Git Bash the default profile')
    }

    if (-not $NoKeys) {
        if ($null -eq (Get-Prop $Settings 'keybindings')) { Set-Prop $Settings 'keybindings' @() }
        $bindings = [System.Collections.ArrayList]@($Settings.keybindings)
        foreach ($pair in @(@('ctrl+c', 'Terminal.CopyToClipboard'), @('ctrl+v', 'Terminal.PasteFromClipboard'))) {
            $keys = $pair[0]; $id = $pair[1]
            $existing = @($bindings | Where-Object { (Get-Prop $_ 'keys') -eq $keys })
            if ($existing.Count -eq 1 -and (Get-Prop $existing[0] 'id') -eq $id) { continue }
            foreach ($e in $existing) { $bindings.Remove($e) }
            [void]$bindings.Add([pscustomobject]@{ id = $id; keys = $keys })
            $changes.Add("bound $keys to $id")
        }
        $Settings.keybindings = @($bindings)
    }

    return , $changes
}

# ---------------------------------------------------------------- commands

function Show-Status {
    $bash = Find-GitBash
    Write-Host ("Git Bash:            " + $(if ($bash) { $bash } else { 'not installed' }))
    Write-Host ("Windows Terminal:    " + $(if (Test-TerminalInstalled) { 'installed' } else { 'not installed' }))
    $path = Find-TerminalSettings
    Write-Host ("Terminal settings:   " + $(if ($path) { $path } else { 'not created yet (open Windows Terminal once)' }))
    if (-not $path) { return }
    $settings = (Remove-JsonComments ([IO.File]::ReadAllText($path))) | ConvertFrom-Json
    $p = Find-GitBashProfile $settings
    if (-not $p) { Write-Host 'Git Bash profile:    missing'; return }
    Write-Host "Git Bash profile:    $($p.name) $($p.guid)"
    Write-Host "  startingDirectory: $(Get-Prop $p 'startingDirectory')"
    Write-Host "  default profile:   $((Get-Prop $settings 'defaultProfile') -eq $p.guid)"
    foreach ($k in 'ctrl+c', 'ctrl+v') {
        $b = @(@(Get-Prop $settings 'keybindings') | Where-Object { $_ -and (Get-Prop $_ 'keys') -eq $k })
        Write-Host ("  {0}:            {1}" -f $k, $(if ($b) { $b[0].id } else { 'Windows Terminal default' }))
    }
}

function Invoke-Install {
    $bash = Find-GitBash
    if ($bash) { Write-Step "Git Bash found: $bash" }
    else {
        Install-WithWinget 'Git.Git' 'Git for Windows'
        $bash = Find-GitBash
        if (-not $bash) { throw 'Git for Windows was installed but bash.exe was not found. Open a new terminal and run this again.' }
        Write-Step "Git Bash installed: $bash"
    }

    if (-not $SettingsPath -and -not (Test-TerminalInstalled)) {
        Install-WithWinget 'Microsoft.WindowsTerminal' 'Windows Terminal'
    }

    $path = Find-TerminalSettings
    if (-not $path) {
        # Windows Terminal writes settings.json on its first start; create a minimal one where the Store build reads it.
        $path = (Get-TerminalSettingsCandidates)[0]
        New-Item -ItemType Directory -Force -Path (Split-Path $path -Parent) | Out-Null
        [IO.File]::WriteAllText($path, '{ "$schema": "https://aka.ms/terminal-profiles-schema", "profiles": { "list": [] } }')
        Write-Step "Created $path"
    }

    $raw = [IO.File]::ReadAllText($path)
    $settings = (Remove-JsonComments $raw) | ConvertFrom-Json
    $changes = Update-Settings $settings $bash

    if ($changes.Count -eq 0) {
        Write-Step "Windows Terminal is already set up: $path"
        return
    }

    Copy-Item -LiteralPath $path -Destination "$path.bak" -Force
    $json = (ConvertTo-PrettyJson $settings) + "`n"
    $json | ConvertFrom-Json | Out-Null  # never write a file Windows Terminal cannot read
    [IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))

    Write-Step "Updated $path (previous version: $path.bak)"
    foreach ($c in $changes) { Write-Host "   - $c" }
    Write-Step 'Open (or restart) Windows Terminal to use Git Bash.'
}

switch ($Command) {
    'install' { Invoke-Install }
    'status' { Show-Status }
}
