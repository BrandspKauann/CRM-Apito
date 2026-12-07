#requires -Version 7.4
[CmdletBinding()]
param(
    [ValidateSet('homologacao', 'producao')]
    [string] $Environment = 'homologacao',
    [ValidatePattern('^[0-9a-fA-F]{40}$')]
    [string] $CertificateThumbprint,
    [switch] $ListCertificates,
    [switch] $Once
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security.Cryptography.Xml
$script:CrmBase = 'https://crm-apito.vercel.app/api/nfse-connector'
$script:Endpoints = @{
    homologacao = 'https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional'
    producao = 'https://sefin.nfse.gov.br/SefinNacional'
}
$script:EnvironmentCodes = @{ homologacao = '2'; producao = '1' }
$script:XmlNamespace = 'http://www.sped.fazenda.gov.br/nfse'
$script:SignatureNamespace = 'http://www.w3.org/2000/09/xmldsig#'
$script:XmlLimit = 1MB
$script:JsonLimit = 2MB
$script:Utf8 = [Text.UTF8Encoding]::new($false, $true)

function Read-NfseXml {
    param([string] $Xml)
    if (-not $Xml -or $script:Utf8.GetByteCount($Xml) -gt $script:XmlLimit) {
        throw 'Documento fiscal fora do limite permitido.'
    }
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
    $settings.MaxCharactersInDocument = $script:XmlLimit
    $settings.XmlResolver = $null
    $inputText = [IO.StringReader]::new($Xml)
    $reader = [Xml.XmlReader]::Create($inputText, $settings)
    try {
        $document = [Xml.XmlDocument]::new()
        $document.PreserveWhitespace = $true
        $document.XmlResolver = $null
        $document.Load($reader)
        return ,$document
    } finally {
        $reader.Dispose()
        $inputText.Dispose()
    }
}

function Get-XmlNamespaceManager {
    param([Xml.XmlDocument] $Document)
    $manager = [Xml.XmlNamespaceManager]::new($Document.NameTable)
    $manager.AddNamespace('n', $script:XmlNamespace)
    $manager.AddNamespace('s', $script:SignatureNamespace)
    return ,$manager
}

function Sign-NfseDps {
    param(
        [string] $Xml,
        [string] $DpsId,
        [Security.Cryptography.X509Certificates.X509Certificate2] $Certificate
    )
    $document = Read-NfseXml $Xml
    $manager = Get-XmlNamespaceManager $document
    $dpsInfo = $document.SelectSingleNode('/n:DPS/n:infDPS', $manager)
    if ($DpsId -cnotmatch '^DPS[0-9]{42}$' -or -not $dpsInfo -or
        $dpsInfo.GetAttribute('Id') -cne $DpsId -or $document.SelectNodes('//n:infDPS', $manager).Count -ne 1 -or
        $document.SelectNodes('/n:DPS/*', $manager).Count -ne 1 -or $document.SelectSingleNode('//s:Signature', $manager)) {
        throw 'A declaração fiscal recebida está inválida.'
    }

    $key = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($Certificate)
    if (-not $key) { throw 'A chave privada RSA do certificado está indisponível.' }
    try {
        if ($key.KeySize -lt 2048) { throw 'A chave RSA do certificado não atende ao padrão fiscal.' }
        $signature = [Security.Cryptography.Xml.SignedXml]::new($document)
        $signature.SigningKey = $key
        $signature.SignedInfo.CanonicalizationMethod = [Security.Cryptography.Xml.SignedXml]::XmlDsigC14NTransformUrl
        $signature.SignedInfo.SignatureMethod = [Security.Cryptography.Xml.SignedXml]::XmlDsigRSASHA1Url
        $reference = [Security.Cryptography.Xml.Reference]::new('#' + $DpsId)
        $reference.DigestMethod = [Security.Cryptography.Xml.SignedXml]::XmlDsigSHA1Url
        $reference.AddTransform([Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform]::new())
        $reference.AddTransform([Security.Cryptography.Xml.XmlDsigC14NTransform]::new())
        $signature.AddReference($reference)
        $signature.KeyInfo = [Security.Cryptography.Xml.KeyInfo]::new()
        $signature.KeyInfo.AddClause([Security.Cryptography.Xml.KeyInfoX509Data]::new($Certificate))
        $signature.ComputeSignature()
        $null = $document.DocumentElement.AppendChild($document.ImportNode($signature.GetXml(), $true))
        return $document.OuterXml
    } finally {
        $key.Dispose()
    }
}

function New-PinnedHttpClient {
    param([Security.Cryptography.X509Certificates.X509Certificate2] $Certificate)
    $handler = [Net.Http.HttpClientHandler]::new()
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $handler.SslProtocols = [Security.Authentication.SslProtocols]::Tls12 -bor [Security.Authentication.SslProtocols]::Tls13
    if ($Certificate) {
        $handler.ClientCertificateOptions = [Net.Http.ClientCertificateOption]::Manual
        [void] $handler.ClientCertificates.Add($Certificate)
    }
    return [Net.Http.HttpClient]::new($handler)
}

function Read-BoundedStream {
    param([IO.Stream] $Stream, [int] $Limit, [Threading.CancellationToken] $CancellationToken)
    $output = [IO.MemoryStream]::new()
    $buffer = [byte[]]::new(8192)
    try {
        while ($true) {
            $bytes = $Stream.ReadAsync($buffer, 0, $buffer.Length, $CancellationToken).GetAwaiter().GetResult()
            if ($bytes -eq 0) { break }
            if ($output.Length + $bytes -gt $Limit) { throw 'Resposta fora do limite permitido.' }
            $output.Write($buffer, 0, $bytes)
        }
        return ,($output.ToArray())
    } finally {
        $output.Dispose()
    }
}

function Invoke-BoundedRequest {
    param(
        [Net.Http.HttpClient] $Client,
        [string] $Method,
        [uri] $Uri,
        [hashtable] $Body,
        [string] $Token
    )
    $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::new($Method), $Uri)
    $deadline = [Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds(15))
    try {
        $request.Headers.Accept.ParseAdd('application/json')
        if ($Token) { $request.Headers.Authorization = [Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer', $Token) }
        if ($null -ne $Body) {
            $data = ConvertTo-Json -InputObject $Body -Depth 12 -Compress
            if ($script:Utf8.GetByteCount($data) -gt $script:JsonLimit) { throw 'Requisição fora do limite permitido.' }
            $request.Content = [Net.Http.StringContent]::new($data, $script:Utf8, 'application/json')
        }
        $response = $Client.SendAsync($request, [Net.Http.HttpCompletionOption]::ResponseHeadersRead, $deadline.Token).GetAwaiter().GetResult()
        try {
            $stream = $response.Content.ReadAsStreamAsync($deadline.Token).GetAwaiter().GetResult()
            try {
                $bytes = Read-BoundedStream $stream $script:JsonLimit $deadline.Token
            } finally {
                $stream.Dispose()
            }
            $parsed = $null
            if ($bytes.Length) {
                try {
                    $parsed = ConvertFrom-Json -InputObject ($script:Utf8.GetString($bytes)) -AsHashtable -Depth 16
                } catch {
                    $parsed = $null
                }
            }
            if ($parsed -isnot [Collections.IDictionary]) { $parsed = $null }
            return @{ statusCode = [int] $response.StatusCode; body = $parsed }
        } finally {
            $response.Dispose()
        }
    } finally {
        $request.Dispose()
        $deadline.Dispose()
    }
}

function Compress-DpsXml {
    param([string] $Xml)
    $plain = $script:Utf8.GetBytes($Xml)
    if ($plain.Length -gt $script:XmlLimit) { throw 'Documento fiscal fora do limite permitido.' }
    $output = [IO.MemoryStream]::new()
    $gzip = [IO.Compression.GZipStream]::new($output, [IO.Compression.CompressionMode]::Compress, $true)
    try {
        $gzip.Write($plain, 0, $plain.Length)
        $gzip.Dispose()
        return [Convert]::ToBase64String($output.ToArray())
    } finally {
        $gzip.Dispose()
        $output.Dispose()
    }
}

function Expand-NfseXml {
    param([string] $Encoded)
    if (-not $Encoded -or $Encoded.Length -gt [Math]::Ceiling($script:XmlLimit / 3) * 4) {
        throw 'XML fiscal compactado fora do limite permitido.'
    }
    $packed = [Convert]::FromBase64String($Encoded)
    if ($packed.Length -gt $script:XmlLimit -or [Convert]::ToBase64String($packed) -cne $Encoded) {
        throw 'XML fiscal compactado inválido.'
    }
    $inputBytes = [IO.MemoryStream]::new($packed)
    $gzip = [IO.Compression.GZipStream]::new($inputBytes, [IO.Compression.CompressionMode]::Decompress)
    try {
        $bytes = Read-BoundedStream $gzip $script:XmlLimit ([Threading.CancellationToken]::None)
        return $script:Utf8.GetString($bytes)
    } finally {
        $gzip.Dispose()
        $inputBytes.Dispose()
    }
}

function Read-AuthorizedNfse {
    param([Collections.IDictionary] $Body, [string] $DpsId, [string] $JobEnvironment, [string] $ExpectedAccessKey)
    $key = $Body['chaveAcesso']
    if ([string] $Body['tipoAmbiente'] -cne $script:EnvironmentCodes[$JobEnvironment] -or
        $key -cnotmatch '^[0-9]{50}$' -or ($ExpectedAccessKey -and $key -cne $ExpectedAccessKey)) {
        return @{ status = 'pending' }
    }
    $xml = Expand-NfseXml $Body['nfseXmlGZipB64']
    $document = Read-NfseXml $xml
    $manager = Get-XmlNamespaceManager $document
    $info = $document.SelectSingleNode('/n:NFSe/n:infNFSe', $manager)
    $dpsInfo = $document.SelectSingleNode('/n:NFSe/n:infNFSe/n:DPS/n:infDPS', $manager)
    $number = $document.SelectSingleNode('/n:NFSe/n:infNFSe/n:nNFSe', $manager)?.InnerText
    $status = $document.SelectSingleNode('/n:NFSe/n:infNFSe/n:cStat', $manager)?.InnerText
    $xmlEnvironment = $document.SelectSingleNode('/n:NFSe/n:infNFSe/n:DPS/n:infDPS/n:tpAmb', $manager)?.InnerText
    if (-not $info -or -not $dpsInfo -or $info.GetAttribute('Id') -cne ('NFS' + $key) -or
        $dpsInfo.GetAttribute('Id') -cne $DpsId -or $number -cnotmatch '^[1-9][0-9]{0,12}$' -or
        $status -cne '100' -or $xmlEnvironment -cne $script:EnvironmentCodes[$JobEnvironment]) {
        return @{ status = 'pending' }
    }
    return @{ status = 'authorized'; accessKey = $key; number = $number; xml = $xml }
}

function Get-SefinErrorCodes {
    param($Body)
    if ($null -eq $Body) { return }
    if ($Body['erros'] -is [array]) {
        foreach ($item in $Body['erros']) {
            if ($item -is [Collections.IDictionary]) { [string] $item['codigo'] }
        }
    } elseif ($Body['erro'] -is [Collections.IDictionary]) {
        [string] $Body['erro']['codigo']
    }
}

function Process-NfseJob {
    param([Collections.IDictionary] $Job, [string] $Xml, [Net.Http.HttpClient] $Client)
    $dpsId = [string] $Job['dpsId']
    $jobEnvironment = [string] $Job['environment']
    $url = $script:Endpoints[$jobEnvironment]
    $type = $script:EnvironmentCodes[$jobEnvironment]
    if (-not $url -or $dpsId -cnotmatch '^DPS[0-9]{42}$') { return @{ status = 'pending' } }
    try {
        if ($Job['action'] -ceq 'lookup') {
            $lookup = Invoke-BoundedRequest -Client $Client -Method GET -Uri ($url + '/dps/' + $dpsId)
            $lookupBody = $lookup.body
            if (-not $lookupBody) { return @{ status = 'pending' } }
            $codes = @(Get-SefinErrorCodes $lookupBody)
            if ($lookup.statusCode -eq 404 -and $codes.Count -eq 1 -and $codes[0] -ceq 'E2404' -and
                [string] $lookupBody['tipoAmbiente'] -cin @('0', $type)) {
                return @{ status = 'not_found' }
            }
            $key = $lookupBody['chaveAcesso']
            if ($lookup.statusCode -ne 200 -or [string] $lookupBody['tipoAmbiente'] -cne $type -or
                $lookupBody['idDps'] -cne $dpsId -or $key -cnotmatch '^[0-9]{50}$') {
                return @{ status = 'pending' }
            }
            $invoice = Invoke-BoundedRequest -Client $Client -Method GET -Uri ($url + '/nfse/' + $key)
            if ($invoice.statusCode -ne 200 -or -not $invoice.body) { return @{ status = 'pending' } }
            return Read-AuthorizedNfse $invoice.body $dpsId $jobEnvironment $key
        }
        if ($Job['action'] -cne 'submit' -or -not $Xml) { return @{ status = 'pending' } }
        $response = Invoke-BoundedRequest -Client $Client -Method POST -Uri ($url + '/nfse') -Body @{
            dpsXmlGZipB64 = Compress-DpsXml $Xml
        }
        if ($response.statusCode -eq 201 -and $response.body -and $response.body['idDps'] -ceq $dpsId) {
            return Read-AuthorizedNfse $response.body $dpsId $jobEnvironment
        }
        if ($response.statusCode -eq 400 -and $response.body -and [string] $response.body['tipoAmbiente'] -ceq $type) {
            $codes = @(Get-SefinErrorCodes $response.body)
            $unknown = @($codes | Where-Object { $_ -cnotmatch '^E[0-9]{4}$' -or $_ -cin @('E0014', 'E9999', 'E2404') })
            if ($codes.Count -gt 0 -and $unknown.Count -eq 0) {
                return @{ status = 'rejected'; code = $codes[0] }
            }
        }
    } catch {
        # A ausência de uma resposta conclusiva não permite repetir uma emissão.
    }
    return @{ status = 'pending' }
}

function Send-CrmResult {
    param([Net.Http.HttpClient] $Client, [string] $Token, [Collections.IDictionary] $Job, [hashtable] $Result)
    $response = Invoke-BoundedRequest -Client $Client -Method POST -Uri ($script:CrmBase + '/report') -Token $Token -Body @{
        jobId = $Job['jobId']
        leaseToken = $Job['leaseToken']
        result = $Result
    }
    if ($response.statusCode -ne 200) { throw 'O CRM não confirmou o recebimento do resultado.' }
}

function Invoke-ConnectorCycle {
    param([Net.Http.HttpClient] $Crm, [Net.Http.HttpClient] $Sefin, [string] $Token,
          [Security.Cryptography.X509Certificates.X509Certificate2] $Certificate, [string] $AllowedEnvironment)
    $claim = Invoke-BoundedRequest -Client $Crm -Method POST -Uri ($script:CrmBase + '/claim') -Body @{environment = $AllowedEnvironment} -Token $Token
    if ($claim.statusCode -in 401, 403) { return 'unauthorized' }
    if ($claim.statusCode -ne 200 -or -not $claim.body -or -not $claim.body.Contains('job')) {
        throw 'O CRM não confirmou a consulta de emissões.'
    }
    $job = $claim.body['job']
    if ($null -eq $job) { return 'idle' }
    if ($job -isnot [Collections.IDictionary] -or $job['environment'] -cne $AllowedEnvironment) {
        return 'environment'
    }
    $signedXml = [string] $job['signedXml']
    if ($job['action'] -ceq 'submit' -and -not $signedXml) {
        try {
            $source = Read-NfseXml $job['xml']
            $manager = Get-XmlNamespaceManager $source
            $xmlEnvironment = $source.SelectSingleNode('/n:DPS/n:infDPS/n:tpAmb', $manager)?.InnerText
            if ($xmlEnvironment -cne $script:EnvironmentCodes[$AllowedEnvironment]) {
                throw 'Ambiente da declaração incompatível com o conector.'
            }
            $signedXml = Sign-NfseDps $job['xml'] $job['dpsId'] $Certificate
        } catch {
            Send-CrmResult $Crm $Token $job @{ status = 'pending' }
            return 'signature'
        }
        Send-CrmResult $Crm $Token $job @{ status = 'signed'; signedXml = $signedXml }
    }
    if ($job['action'] -ceq 'submit') {
        $source = Read-NfseXml $signedXml
        $manager = Get-XmlNamespaceManager $source
        $xmlEnvironment = $source.SelectSingleNode('/n:DPS/n:infDPS/n:tpAmb', $manager)?.InnerText
        if ($xmlEnvironment -cne $script:EnvironmentCodes[$AllowedEnvironment]) {
            Send-CrmResult $Crm $Token $job @{ status = 'pending' }
            return 'environment'
        }
    }
    $deadline = [DateTimeOffset] $job['leaseExpiresAt']
    if ($deadline -le [DateTimeOffset]::UtcNow.AddSeconds(20)) {
        return 'expired'
    }
    $result = Process-NfseJob $job $signedXml $Sefin
    Send-CrmResult $Crm $Token $job $result
    return $result.status
}

if ($MyInvocation.InvocationName -eq '.') { return }

if (-not $IsWindows) { throw 'Execute o conector no Windows com PowerShell 7.4 ou superior.' }
$certificates = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object {
    $_.HasPrivateKey -and $_.NotBefore -le (Get-Date) -and $_.NotAfter -gt (Get-Date)
})
if ($ListCertificates) {
    $certificates | Select-Object Subject, Thumbprint, NotAfter
    return
}
if (-not $CertificateThumbprint) { throw 'Informe -CertificateThumbprint. Use -ListCertificates para consultar o identificador.' }
$found = @($certificates | Where-Object Thumbprint -EQ $CertificateThumbprint)
if ($found.Count -ne 1) { throw 'O certificado informado não está disponível no repositório pessoal deste usuário do Windows.' }
$certificate = $found[0]
$token = $env:CRM_NFSE_WORKER_TOKEN
if (-not $token) {
    $protectedToken = Read-Host 'Código de conexão do CRM' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($protectedToken)
    try {
        $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $protectedToken.Dispose()
    }
}
if ($token -cnotmatch '^[A-Za-z0-9_.~-]{32,256}$') { throw 'Código de conexão com formato inválido.' }

$crm = New-PinnedHttpClient
$sefin = New-PinnedHttpClient $certificate
try {
    Write-Host ('Conector de NFS-e em execução no ambiente ' + $Environment + '.')
    do {
        $outcome = $null
        try {
            $outcome = Invoke-ConnectorCycle $crm $sefin $token $certificate $Environment
            switch ($outcome) {
                authorized { Write-Host 'Emissão confirmada e registrada no CRM.' }
                rejected { Write-Host 'Declaração rejeitada pela Sefin Nacional. Consulte o CRM.' }
                pending { Write-Host 'Emissão aguardando confirmação. Consulte o CRM.' }
                not_found { Write-Host 'A Sefin confirmou ausência de nota para esta declaração.' }
                expired { Write-Warning 'A reserva da operação expirou. Consulte a situação no CRM.' }
                signature { Write-Warning 'A assinatura falhou. Verifique se o certificado está conectado e o PIN foi aceito.' }
                unauthorized { throw 'O CRM recusou o código de conexão.' }
                environment { throw 'Há uma emissão do CRM para outro ambiente. Revise a seleção do conector.' }
            }
        } catch {
            if ($outcome -in @('environment', 'unauthorized') -or $Once) {
                throw 'A comunicação com o CRM, o acesso ao certificado ou a seleção de ambiente precisa ser revisada.'
            }
            Write-Warning 'O conector não concluiu a operação. A comunicação será retomada na próxima consulta.'
        }
        if (-not $Once) { Start-Sleep -Seconds 10 }
    } while (-not $Once)
} finally {
    $crm.Dispose()
    $sefin.Dispose()
}
