<#
.SYNOPSIS
  Inicia o servidor local do ÓticaFlow no Windows.
.DESCRIPTION
  Cria backend\.venv (na primeira vez), instala/atualiza as dependências quando
  backend\requirements.txt muda, inicia o servidor em http://localhost:8765 e abre o navegador.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\run.ps1
  powershell -ExecutionPolicy Bypass -File scripts\run.ps1 -Demo -Port 8800
#>
param(
  [int]$Port = 8765,
  [switch]$Demo,       # OTICAFLOW_DEMO_PROVIDERS=1 (integrações simuladas, sem internet)
  [switch]$Lan,        # escuta em 0.0.0.0 (acesso por outros computadores da rede)
  [switch]$NoBrowser
)
# 'Continue': no Windows PowerShell 5.1, stderr de comandos nativos (pip, py) viraria erro fatal com 'Stop'.
$ErrorActionPreference = 'Continue'

$LogFile = Join-Path $PSScriptRoot 'run-log.txt'
try { Start-Transcript -Path $LogFile -Force | Out-Null } catch { }
function Stop-WithError([string]$msg) {
  Write-Host ''
  Write-Host "ERRO: $msg" -ForegroundColor Red
  Write-Host "Detalhes salvos em: $LogFile" -ForegroundColor Yellow
  try { Stop-Transcript | Out-Null } catch { }
  Read-Host 'Pressione Enter para fechar'
  exit 1
}
trap { Stop-WithError $_.Exception.Message }

function Find-Python {
  foreach ($cand in @('py -3', 'python', 'python3')) {
    $parts = $cand.Split(' ')
    $exe = $parts[0]
    $extra = @($parts | Select-Object -Skip 1)
    $cmd = Get-Command $exe -ErrorAction SilentlyContinue
    # ignora o atalho da Microsoft Store (WindowsApps\python.exe), que não é um Python de verdade
    if ($cmd -and $cmd.Source -notlike '*\WindowsApps\*') {
      $ver = $null
      try { $ver = & $exe @extra -c "import sys; print('%d.%d' % sys.version_info[:2])" 2>$null } catch { }
      if ($LASTEXITCODE -eq 0 -and $ver -and ([version]$ver -ge [version]'3.10')) { return ,$parts }
    }
  }
  # instalações por usuário que ainda não entraram no PATH desta janela
  $roots = @("$env:LOCALAPPDATA\Programs\Python", "$env:ProgramFiles\Python*", "C:\Python*")
  foreach ($r in $roots) {
    $found = Get-ChildItem -Path $r -Filter python.exe -Recurse -Depth 2 -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -notlike '*\venv*' } | Sort-Object FullName -Descending | Select-Object -First 1
    if ($found) { return ,@($found.FullName) }
  }
  return $null
}

$Backend = (Resolve-Path (Join-Path $PSScriptRoot '..\backend') -ErrorAction Stop).Path
Set-Location $Backend

# --- Python 3.10+ -----------------------------------------------------------
$py = Find-Python
if (-not $py) {
  Write-Host 'Python 3.10 ou superior não foi encontrado neste computador.' -ForegroundColor Yellow
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    $ans = Read-Host 'Deseja instalar o Python 3.12 agora pelo winget? (S/N)'
    if ($ans -match '^[sSyY]') {
      winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine')
      $py = Find-Python
    }
  }
  if (-not $py) {
    Start-Process 'https://www.python.org/downloads/'
    Stop-WithError 'Instale o Python 3.10+ (em python.org, marque "Add python.exe to PATH") e rode o script de novo.'
  }
}
Write-Host ("Usando Python: " + ($py -join ' ')) -ForegroundColor DarkGray

# --- venv + dependências ----------------------------------------------------
$venvPy = Join-Path $Backend '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPy)) {
  Write-Host 'Criando ambiente virtual em backend\.venv ...'
  $pyArgs = @($py | Select-Object -Skip 1)
  & $py[0] @pyArgs -m venv .venv
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'Falha ao criar o ambiente virtual (backend\.venv).' }
}
$reqHash = (Get-FileHash (Join-Path $Backend 'requirements.txt') -Algorithm SHA256).Hash
$marker = Join-Path $Backend '.venv\.requirements.sha256'
if (-not (Test-Path $marker) -or (Get-Content $marker -Raw).Trim() -ne $reqHash) {
  Write-Host 'Instalando dependências (requirements.txt) ...'
  & $venvPy -m pip install --disable-pip-version-check -q --upgrade pip
  & $venvPy -m pip install --disable-pip-version-check -q -r requirements.txt
  if ($LASTEXITCODE -ne 0) { Stop-WithError 'Falha ao instalar as dependências. Verifique a conexão com a internet.' }
  Set-Content -Path $marker -Value $reqHash
}

# --- execução ---------------------------------------------------------------
if ($Demo) { $env:OTICAFLOW_DEMO_PROVIDERS = '1'; Write-Host 'Modo demonstração: integrações simuladas.' -ForegroundColor Yellow }
$hostAddr = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
$url = "http://localhost:$Port"

if (-not $NoBrowser) {
  # abre o navegador assim que /api/health responder
  Start-Job -ArgumentList $url -ScriptBlock {
    param($u)
    for ($i = 0; $i -lt 40; $i++) {
      try { Invoke-WebRequest "$u/api/health" -UseBasicParsing -TimeoutSec 1 | Out-Null; Start-Process $u; break }
      catch { Start-Sleep -Milliseconds 500 }
    }
  } | Out-Null
}

Write-Host "ÓticaFlow em $url  (documentação da API: $url/docs)  -  Ctrl+C para parar" -ForegroundColor Green
& $venvPy -m uvicorn app.main:app --host $hostAddr --port $Port
$code = $LASTEXITCODE
if ($code -ne 0) { Stop-WithError "O servidor parou com o código $code. Se a porta $Port estiver ocupada, rode com -Port 8800." }
try { Stop-Transcript | Out-Null } catch { }
