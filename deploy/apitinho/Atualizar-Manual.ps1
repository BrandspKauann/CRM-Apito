<#
.SYNOPSIS
Publica os dois textos do Apitinho sem reiniciar o atendimento.
.DESCRIPTION
Lê somente atendimento.md e conhecimento.md da pasta deste script.
Requer OpenSSH, chave local já configurada, host conhecido e Python 3 na VPS.
A conta remota precisa ter permissão para gravar em /srv/apitinho e definir
o proprietário dos arquivos. A pasta manual deve existir na VPS.
Cada arquivo é substituído por renomeação atômica. Em caso de falha durante
a troca, o script restaura os arquivos anteriores. A cópia anterior fica
fora da pasta visível para o agente, em /srv/apitinho/manual-backups.
.PARAMETER Destino
Nome ou IPv4 da VPS com usuário SSH opcional. Use o destino do projeto.
.EXAMPLE
.\Atualizar-Manual.ps1 -Destino usuario@servidor -WhatIf
Valida os dois textos localmente, sem abrir conexão.
.EXAMPLE
.\Atualizar-Manual.ps1 -Destino usuario@servidor
Publica o manual e informa o caminho da cópia anterior.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory = $true)]
    [ValidateLength(1, 300)]
    [ValidatePattern('\A(?:[A-Za-z_][A-Za-z0-9_.-]{0,63}@)?[A-Za-z0-9][A-Za-z0-9.-]*\z')]
    [string] $Destino
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Read-ApitinhoManualBase64 {
    param([string] $Nome, [int] $Limite)

    $arquivo = Get-Item -LiteralPath (Join-Path $PSScriptRoot $Nome) -Force
    if ($arquivo.PSIsContainer -or ($arquivo.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "$Nome precisa ser um arquivo local regular."
    }
    if ($arquivo.Length -gt $Limite) {
        throw "$Nome excede o limite de $Limite bytes."
    }
    $utf8 = [Text.UTF8Encoding]::new($false, $true)
    $texto = $utf8.GetString([IO.File]::ReadAllBytes($arquivo.FullName)).TrimStart([char]0xFEFF)
    if ([string]::IsNullOrWhiteSpace($texto) -or $texto -match '[\x00-\x08\x0B\x0C\x0E-\x1F]') {
        throw "$Nome precisa conter texto UTF-8 legível."
    }
    if ($Nome -eq 'atendimento.md' -and $texto -cnotmatch '\A# Apitinho(?:\s|$)') {
        throw 'O atendimento.md deve começar com o título # Apitinho.'
    }
    $suspeito = '(?i)-----BEGIN [^-]*PRIVATE KEY-----|\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{12,}|\bBearer\s+\S{10,}|\b(?:[a-z0-9_]*(?:api[_-]?key|password|token|secret)|senha|chave de api|authorization|cookie)\s*["'']?\s*[:=]\s*\S+|\b[a-z][a-z0-9+.-]*://[^\s/:]+:[^\s/]+@'
    if ($texto -match $suspeito) {
        throw "Possível credencial em $Nome. Remova o conteúdo privado antes de publicar."
    }
    $bytes = $utf8.GetBytes($texto)
    if ($bytes.Length -gt $Limite) { throw "$Nome excede o limite de $Limite bytes." }
    return [Convert]::ToBase64String($bytes)
}

$manual = Read-ApitinhoManualBase64 'atendimento.md' (12KB)
$base = Read-ApitinhoManualBase64 'conhecimento.md' (25KB)
if (-not $PSCmdlet.ShouldProcess("$Destino /srv/apitinho/manual/", 'Atualizar atendimento.md e conhecimento.md')) {
    return
}

$chave = Join-Path $HOME '.ssh/apito_vps_mcp_ed25519'
if (-not (Test-Path -LiteralPath $chave -PathType Leaf)) {
    throw 'Chave SSH do projeto indisponível.'
}

# Somente o conteúdo em Base64 segue pela entrada padrão, sem passar pela
# linha de comando. O programa remoto usa nomes e caminhos fixos.
$programa = @'
import base64, fcntl, os, signal, tempfile
from pathlib import Path

root = Path("/srv/apitinho")
folder = root / "manual"
archives = root / "manual-backups"
updates = {
    "atendimento.md": base64.b64decode("__ATENDIMENTO__", validate=True),
    "conhecimento.md": base64.b64decode("__CONHECIMENTO__", validate=True),
}
os.umask(0o077)
if folder.is_symlink() or not folder.is_dir() or archives.is_symlink():
    raise SystemExit("Pasta do manual ou backup indisponivel.")
lock = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
archives.mkdir(mode=0o700, exist_ok=True)
backup = Path(tempfile.mkdtemp(prefix="manual-", dir=archives))
print("Backup:", backup, flush=True)

def install(target, data):
    fd, temporary = tempfile.mkstemp(prefix=".manual-", dir=folder)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fchown(stream.fileno(), 1000, 1000)
            os.fchmod(stream.fileno(), 0o400)
            os.fsync(stream.fileno())
        os.replace(temporary, target)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

for name in updates:
    path = folder / name
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise SystemExit("Destino invalido: " + name)
    if path.exists():
        with (backup / name).open("xb") as copy:
            copy.write(path.read_bytes())
            copy.flush()
            os.fsync(copy.fileno())

# Finish or restore both files even if the SSH connection closes mid-update.
signal.signal(signal.SIGHUP, signal.SIG_IGN)
changed = []
try:
    for name, data in updates.items():
        install(folder / name, data)
        changed.append(name)
    os.fsync(lock)
    for name, data in updates.items():
        path = folder / name
        info = path.stat()
        if info.st_uid != 1000 or (info.st_mode & 0o777) != 0o400 or path.read_bytes() != data:
            raise OSError("Falha ao conferir " + name)
except BaseException:
    failed = []
    for name in reversed(changed):
        try:
            if (backup / name).exists():
                install(folder / name, (backup / name).read_bytes())
            else:
                (folder / name).unlink()
        except OSError:
            failed.append(name)
    if failed:
        raise SystemExit("Recuperacao manual necessaria: " + ", ".join(failed))
    raise SystemExit("Atualizacao cancelada. Estado anterior preservado.")
print("Arquivos publicados e conferidos.")
'@
$programa = $programa.Replace('__ATENDIMENTO__', $manual).Replace('__CONHECIMENTO__', $base)
$programa | & ssh.exe -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o ConnectTimeout=8 -i $chave $Destino 'python3 -'
if ($LASTEXITCODE -ne 0) {
    throw 'Publicação sem confirmação. Confira o estado remoto antes de tentar outra vez.'
}
