[CmdletBinding(DefaultParameterSetName = 'Worker')]
param(
    [Parameter(Mandatory = $true, ParameterSetName = 'Worker')]
    [Parameter(Mandatory = $true, ParameterSetName = 'Core')]
    [Parameter(Mandatory = $true, ParameterSetName = 'TaskUi')] [string] $NodeExe,
    [Parameter(Mandatory = $true)] [string] $CoreOrigin,
    [Parameter(Mandatory = $true, ParameterSetName = 'Core')] [switch] $Core,
    [Parameter(ParameterSetName = 'Core')] [string] $StateRoot,
    [Parameter(Mandatory = $true, ParameterSetName = 'Worker')] [string] $RelayOrigin,
    [Parameter(Mandatory = $true, ParameterSetName = 'TaskUi')] [string] $TaskUiOrigin,
    [Parameter(Mandatory = $true, ParameterSetName = 'TaskUi')] [ValidateRange(1024, 65535)] [int] $ListenPort,
    [Parameter(Mandatory = $true, ParameterSetName = 'TaskUi')] [string] $CertificatePath,
    [Parameter(Mandatory = $true, ParameterSetName = 'TaskUi')] [string] $PrivateKeyPath,
    [Parameter(Mandatory = $true, ParameterSetName = 'Credentials')]
    [ValidateSet('task-ui', 'worker')] [string] $SaveCredentials,
    [Parameter(Mandatory = $true, ParameterSetName = 'Credentials')] [string] $CredentialOrigin,
    [Parameter(Mandatory = $true, ParameterSetName = 'Credentials')]
    [Parameter(ParameterSetName = 'Worker')]
    [Parameter(ParameterSetName = 'TaskUi')] [string] $CredentialFile
)

$ErrorActionPreference = 'Stop'

function Resolve-LocalFile([string] $Path) {
    if ($Path -notmatch '^[A-Za-z]:[\\/]' -or $Path -match '["\x00-\x1f]') { throw 'An absolute local file path is required.' }
    $item = Get-Item -LiteralPath $Path
    if ($item -isnot [IO.FileInfo]) { throw 'A local file is required.' }
    $item.FullName
}

function Get-ExactOrigin([string] $Value, [bool] $RequireLoopback = $false) {
    $uri = $null
    if ($Value -match '[\s"\\]' -or -not [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref] $uri)) { throw 'An exact HTTP(S) origin is required.' }
    $origin = $uri.GetLeftPart([UriPartial]::Authority)
    if ($uri.Scheme -notin @('http', 'https') -or $uri.UserInfo -or $uri.HostNameType -eq [UriHostNameType]::Unknown -or
        ($Value -cne $origin -and $Value -cne ($origin + '/'))) { throw 'An exact HTTP(S) origin is required.' }
    if ($RequireLoopback -or $uri.Scheme -eq 'http') {
        if ($uri.Scheme -ne 'http' -or $uri.Host -notin @('127.0.0.1', '[::1]') -or $uri.IsDefaultPort) {
            throw 'An explicit loopback HTTP origin is required.'
        }
    }
    $origin
}

$coreEndpoint = Get-ExactOrigin $CoreOrigin $true

function Get-CredentialPath([string] $Path) {
    if ($Path -notmatch '^[A-Za-z]:[\\/][^:"\x00-\x1f]+$') { throw 'Use an absolute local credential file path.' }
    $full = [IO.Path]::GetFullPath($Path)
    $parent = Get-Item -LiteralPath ([IO.Path]::GetDirectoryName($full))
    if ($parent -isnot [IO.DirectoryInfo]) { throw 'Use an existing credential directory.' }
    while ($null -ne $parent) {
        if ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Use a credential directory without reparse points.' }
        $parent = $parent.Parent
    }
    $full
}

if ($PSCmdlet.ParameterSetName -eq 'Credentials') {
    $kind = $SaveCredentials.ToLowerInvariant()
    $origin = Get-ExactOrigin $CredentialOrigin
    if ($origin -eq $coreEndpoint -or ($kind -eq 'task-ui' -and -not $origin.StartsWith('https://'))) {
        throw 'Use the distinct HTTPS Task UI or Worker relay origin.'
    }
    $path = Get-CredentialPath $CredentialFile
    if (Test-Path -LiteralPath $path) { throw 'The credential file already exists.' }
    function Read-Masked([string] $Prompt) {
        $secret = Read-Host -Prompt $Prompt -AsSecureString
        try {
            $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
            try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
            finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
        } finally { $secret.Dispose() }
    }
    $coreToken = Read-Masked 'Existing Core token'
    $key = Read-Masked 'Separate Owner or Worker key'
    if ($key -cnotmatch '^[A-Za-z0-9_-]{32,160}$' -or -not $coreToken -or [Text.Encoding]::UTF8.GetByteCount($coreToken) -gt 512 -or
        $coreToken -cne $coreToken.Trim() -or $coreToken -match '[\x00-\x1f\x7f]' -or $coreToken -ceq $key) {
        throw 'Enter a valid Core token and a distinct Owner or Worker key.'
    }
    Add-Type -AssemblyName System.Security
    $plain = [Text.Encoding]::UTF8.GetBytes((@{ schema = 'negi-mobile-windows-credentials/1'; kind = $kind; origin = $origin
        coreOrigin = $coreEndpoint; coreToken = $coreToken; key = $key } | ConvertTo-Json -Compress))
    try { $cipher = [Security.Cryptography.ProtectedData]::Protect($plain, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser) }
    finally { [Array]::Clear($plain, 0, $plain.Length); $coreToken = $null; $key = $null }
    $file = [IO.File]::Open($path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $file.Write($cipher, 0, $cipher.Length); $file.Flush($true) }
    finally { $file.Dispose() }
    'WINDOWS_MOBILE_CREDENTIALS_SAVED'
    return
}

$node = Resolve-LocalFile $NodeExe
if ([IO.Path]::GetFileName($node) -ine 'node.exe') { throw 'Use the absolute path to node.exe.' }
$workingDirectory = Split-Path -Parent $PSScriptRoot
if ($PSCmdlet.ParameterSetName -eq 'Core') {
    if (-not $Core -or $coreEndpoint -cnotmatch '^http://127\.0\.0\.1:[1-9][0-9]{0,4}$') { throw 'The Mobile Core task requires an explicit IPv4 loopback origin.' }
    $launcher = Resolve-LocalFile (Join-Path $PSScriptRoot 'start-server.mjs')
    $commandArguments = @($launcher, '--mobile-core', $coreEndpoint)
    if ($PSBoundParameters.ContainsKey('StateRoot')) {
        if ($StateRoot -notmatch '^[A-Za-z]:[\\/][^:"\x00-\x1f]*$') { throw 'Use an absolute local Core state directory.' }
        $state = Get-Item -LiteralPath $StateRoot
        if ($state -isnot [IO.DirectoryInfo]) { throw 'Use an existing Core state directory.' }
        $commandArguments += @('--state-root', $state.FullName)
    }
    $description = 'Negi-Teams Core for mobile access. Uses the installed Core configuration and listens on IPv4 loopback.'
} else {
    $compiled = Join-Path $workingDirectory 'dist/server/server/mobileQueueCli.js'
    if (Test-Path -LiteralPath $compiled) {
        $entryArguments = @(Resolve-LocalFile $compiled)
    } else {
        $entryArguments = @('--import', 'tsx', (Resolve-LocalFile (Join-Path $PSScriptRoot 'negi-mobile-queue.ts')))
    }
    if ($PSCmdlet.ParameterSetName -eq 'Worker') {
        $relay = Get-ExactOrigin $RelayOrigin
        if ($relay -eq $coreEndpoint) { throw 'Relay and Core origins must be distinct.' }
        $commandArguments = $entryArguments + @('worker', $relay, $coreEndpoint)
        $description = 'Negi-Teams mobile planning worker. Uses existing Worker and Core credentials from the task environment.'
    } else {
        $origin = Get-ExactOrigin $TaskUiOrigin
        if (-not $origin.StartsWith('https://') -or $coreEndpoint -eq ('http://127.0.0.1:' + $ListenPort)) { throw 'The Task UI needs HTTPS and its own loopback port.' }
        $certificate = Resolve-LocalFile $CertificatePath
        $privateKey = Resolve-LocalFile $PrivateKeyPath
        $commandArguments = $entryArguments + @('task-ui-https', '127.0.0.1', [string] $ListenPort, $origin, $coreEndpoint, $certificate, $privateKey)
        $description = 'Negi-Teams mobile Task3 HTTPS gateway. Uses existing Task UI Owner and Core credentials from the task environment.'
    }
    if ($PSBoundParameters.ContainsKey('CredentialFile')) {
        $path = Get-CredentialPath $CredentialFile
        $file = Get-Item -LiteralPath $path
        if ($file -isnot [IO.FileInfo] -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 1 -or $file.Length -gt 8192) {
            throw 'Use the existing encrypted Windows mobile credential file.'
        }
        $commandArguments += @('--credentials-file', $file.FullName)
        $description = 'Negi-Teams mobile process using a current-user encrypted credential file.'
    }
}

# An in-memory Windows definition only. Import and enable are separate owner operations.
$scheduler = New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$definition = $scheduler.NewTask(0)
$definition.RegistrationInfo.Description = $description
$definition.Principal.Id = 'NegiMobileUser'
$definition.Principal.UserId = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$definition.Principal.LogonType = 1 # TASK_LOGON_PASSWORD, required for an unattended network client.
$definition.Principal.RunLevel = 0 # TASK_RUNLEVEL_LUA
$definition.Settings.Enabled = $false
$definition.Settings.StartWhenAvailable = $true
$definition.Settings.ExecutionTimeLimit = 'PT0S'
$definition.Settings.MultipleInstances = 2 # TASK_INSTANCES_IGNORE_NEW
$definition.Settings.RestartInterval = 'PT1M'
$definition.Settings.RestartCount = 3
$trigger = $definition.Triggers.Create(8) # TASK_TRIGGER_BOOT
$trigger.Delay = 'PT30S'
$action = $definition.Actions.Create(0) # TASK_ACTION_EXEC
$action.Path = $node
$action.Arguments = ($commandArguments | ForEach-Object { '"' + $_ + '"' }) -join ' '
$action.WorkingDirectory = $workingDirectory
$definition.Actions.Context = $definition.Principal.Id
$definition.XmlText
