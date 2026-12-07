#requires -Version 7.4
Set-Location (Join-Path $PSScriptRoot '..')
. (Join-Path $PSScriptRoot '../public/nfse-connector.ps1')

function Assert-Equal($Actual, $Expected) {
    if ($Actual -cne $Expected) { throw 'Resultado diferente do esperado no teste do conector.' }
}

$key = [System.Security.Cryptography.RSA]::Create(2048)
$certificateRequest = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
    'CN=Teste NFS-e', $key, [System.Security.Cryptography.HashAlgorithmName]::SHA256,
    [System.Security.Cryptography.RSASignaturePadding]::Pkcs1
)
$certificate = $certificateRequest.CreateSelfSigned([DateTimeOffset]::Now.AddMinutes(-1), [DateTimeOffset]::Now.AddMinutes(1))
try {
    $dpsId = 'DPS355030821240127600016000100000000000000001'
    $xml = '<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="' + $script:XmlNamespace +
        '" versao="1.01"><infDPS Id="' + $dpsId + '"><tpAmb>2</tpAmb><xDescServ>Produção de evento</xDescServ></infDPS></DPS>'
    $signedXml = Sign-NfseDps $xml $dpsId $certificate
    Assert-Equal (Expand-NfseXml (Compress-DpsXml $signedXml)) $signedXml
    $dpsRequest = @{ xml = $xml; signedXml = $signedXml; dpsId = $dpsId }
    $verify = "import {readFileSync} from 'node:fs'; import {validateSignedDps} from './nfse-sefin.mjs'; const a = JSON.parse(readFileSync(0, 'utf8')); validateSignedDps(a.signedXml,{dpsId:a.dpsId,unsignedXml:a.xml});"
    ConvertTo-Json -InputObject $dpsRequest -Compress | node --input-type=module --eval $verify
    if ($LASTEXITCODE -ne 0) { throw 'A assinatura do Windows não foi validada em Node.js.' }

    $accessKey = '1' * 50
    $invoice = '<NFSe xmlns="' + $script:XmlNamespace + '"><infNFSe Id="NFS' + $accessKey +
        '"><nNFSe>22</nNFSe><cStat>100</cStat>' + $xml.Substring($xml.IndexOf('<DPS', [StringComparison]::Ordinal)) + '</infNFSe></NFSe>'
    $invoiceBody = @{ tipoAmbiente = 2; chaveAcesso = $accessKey; nfseXmlGZipB64 = Compress-DpsXml $invoice }
    $script:Replies = [Collections.Generic.Queue[hashtable]]::new()
    $script:Requests = [Collections.Generic.List[hashtable]]::new()
    function Invoke-BoundedRequest($Client, $Method, $Uri, $Body, $Token) {
        $script:Requests.Add(@{ method=$Method; uri=$Uri; payload=$Body; token=$Token })
        return $script:Replies.Dequeue()
    }

    $job = @{jobId='1'; leaseToken='mock'; leaseExpiresAt=[DateTimeOffset]::UtcNow.AddMinutes(2); dpsId=$dpsId; environment='homologacao'; action='submit'; xml=$xml; signedXml=$null}
    $script:Replies.Enqueue(@{statusCode=200; body=@{job=$job}})
    $script:Replies.Enqueue(@{statusCode=200; body=@{issue=@{}}})
    $script:Replies.Enqueue(@{statusCode=201; body=($invoiceBody + @{idDps=$dpsId})})
    $script:Replies.Enqueue(@{statusCode=200; body=@{issue=@{}}})
    Assert-Equal (Invoke-ConnectorCycle $null $null 'token-sintetico' $certificate 'homologacao') 'authorized'
    Assert-Equal $script:Requests.Count 4
    Assert-Equal $script:Requests[0].uri ($script:CrmBase + '/claim')
    Assert-Equal $script:Requests[1].payload.result.status 'signed'
    Assert-Equal $script:Requests[2].method 'POST'
    Assert-Equal $script:Requests[2].uri ($script:Endpoints.homologacao + '/nfse')
    Assert-Equal $script:Requests[2].token $null
    Assert-Equal $script:Requests[3].payload.result.number '22'

    $script:Requests.Clear()
    $job['action'] = 'lookup'
    $script:Replies.Enqueue(@{statusCode=404; body=@{tipoAmbiente=0; erro=@{codigo='E2404'}}})
    Assert-Equal (Process-NfseJob $job '' $null).status 'not_found'
    Assert-Equal $script:Requests[0].method 'GET'
    Assert-Equal $script:Requests[0].uri ($script:Endpoints.homologacao + '/dps/' + $dpsId)
    $script:Replies.Enqueue(@{statusCode=404; body=$null})
    Assert-Equal (Process-NfseJob $job '' $null).status 'pending'

    $script:Replies.Enqueue(@{statusCode=200; body=@{job=$job}})
    Assert-Equal (Invoke-ConnectorCycle $null $null 'token-sintetico' $certificate 'producao') 'environment'
    Write-Host 'Conector Windows validado com certificado sintético e respostas simuladas.'
} finally {
    $certificate.Dispose()
    $key.Dispose()
}
