import {createCipheriv, createDecipheriv, createHmac, randomBytes} from 'node:crypto';
import nodemailer from 'nodemailer';

const googleSmtp = 'smtp.gmail.com';
const smtpHosts = new Set([googleSmtp, 'smtp.hostinger.com']);
const mailboxPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export class AutomationSmtpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isAutomationEmail(value) {
  return typeof value === 'string' && value.length <= 254 && mailboxPattern.test(value) &&
    value.split('@')[0].length <= 64 && !value.startsWith('.') && !value.includes('..') &&
    !value.includes('.@');
}

function keyBytes(raw) {
  if (!/^[a-f0-9]{64}$/i.test(raw || '')) {
    throw new AutomationSmtpError('O armazenamento seguro do SMTP está indisponível.', 503);
  }
  return Buffer.from(raw, 'hex');
}

export function deriveAutomationSmtpKey(masterHex) {
  return createHmac('sha256', keyBytes(masterHex))
    .update('crm-apito/automation-smtp/credential-encryption/v1').digest('hex');
}

function channelKey() {
  return keyBytes(process.env.CRM_AUTOMATION_SMTP_KEY || deriveAutomationSmtpKey(process.env.CRM_ENCRYPTION_KEY));
}

function associatedData(username) {
  return Buffer.from('crm-apito/automation-smtp/v1\n' + username);
}

function seal(password, username, key=channelKey()) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(associatedData(username));
  const value = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), value]).toString('base64');
}

function unseal(value, username, key=channelKey()) {
  const data = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(associatedData(username));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

const metadata = 'host,port,username';

export async function getAutomationSmtp(query, {canConfigure = false} = {}) {
  const {rows:[row]} = await query(`
    SELECT ${metadata} FROM crm.automation_smtp_settings WHERE id=1`);
  return {configured:Boolean(row), canConfigure, ...(canConfigure && row ? row : {})};
}

async function readAutomationSmtp(query) {
  const {rows:[row]} = await query(`
    SELECT ${metadata},password_encrypted,revision FROM crm.automation_smtp_settings WHERE id=1`);
  return row;
}

export function createSmtpTransport({host, port, username, password}, createTransport = nodemailer.createTransport) {
  if (!smtpHosts.has(host) || ![465, 587].includes(port) || !isAutomationEmail(username)) {
    throw new AutomationSmtpError('A configuração do SMTP é inválida.', 503);
  }
  return createTransport({
    host, port, secure:port === 465, requireTLS:port === 587,
    auth:{user:username, pass:password},
    tls:{minVersion:'TLSv1.2', rejectUnauthorized:true, servername:host},
    connectionTimeout:8000, greetingTimeout:8000, socketTimeout:12000,
    disableFileAccess:true, disableUrlAccess:true,
  });
}

export async function openAutomationSmtp(query, createTransport = nodemailer.createTransport) {
  const row = await readAutomationSmtp(query);
  if (!row) return null;
  const password = unseal(row.password_encrypted, row.username);
  return {username:row.username, transport:createSmtpTransport({...row, password}, createTransport)};
}

export async function saveAutomationSmtp(query, body, {actor, createTransport = nodemailer.createTransport} = {}) {
  const host = typeof body?.host === 'string' ? body.host.trim().toLowerCase() : '';
  const port = Number(body?.port);
  const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
  let password = body?.password ?? '';
  if (!smtpHosts.has(host) || ![465, 587].includes(port)) {
    throw new AutomationSmtpError('Use o SMTP do Google ou da Hostinger na porta 465 (SSL/TLS) ou 587 (STARTTLS).');
  }
  if (!isAutomationEmail(username)) throw new AutomationSmtpError('Informe o endereço de e-mail da empresa.');
  if (typeof password !== 'string' || password.length > 1024 || /[\r\n\u0000]/.test(password)) {
    throw new AutomationSmtpError('Informe uma senha SMTP válida.');
  }
  const previous = await readAutomationSmtp(query);
  if (host === googleSmtp) password = password.replace(/ +/g, '');
  if (!password && previous?.username === username && previous.host === host) {
    password = unseal(previous.password_encrypted, username);
  }
  if (!password) throw new AutomationSmtpError('Informe a senha da caixa de e-mail.');
  const encrypted = seal(password, username);
  const transport = createSmtpTransport({host, port, username, password}, createTransport);
  try {
    await transport.verify();
  } catch (error) {
    if (error?.code === 'EAUTH') {
      throw new AutomationSmtpError(host === googleSmtp
        ? 'O Google recusou a conexão. Confira o endereço e a senha de app da conta.'
        : 'O SMTP recusou o e-mail ou a senha. Confira as credenciais.');
    }
    throw new AutomationSmtpError('Não foi possível validar a conexão segura com o SMTP. Tente novamente.', 502);
  } finally {
    transport.close();
  }
  const result = await query(`
    INSERT INTO crm.automation_smtp_settings(id,host,port,username,password_encrypted,updated_by)
    VALUES(1,$1,$2,$3,$4,$5)
    ON CONFLICT(id) DO UPDATE SET host=EXCLUDED.host,port=EXCLUDED.port,username=EXCLUDED.username,
      password_encrypted=EXCLUDED.password_encrypted,updated_by=EXCLUDED.updated_by,updated_at=now(),
      revision=crm.automation_smtp_settings.revision+1
    WHERE crm.automation_smtp_settings.revision=$6
    RETURNING ${metadata}`, [host, port, username, encrypted, actor || 'CRM Apito', previous?.revision ?? 0]);
  if (!result.rowCount) {
    throw new AutomationSmtpError('O SMTP foi atualizado enquanto você configurava. Reabra os dados e tente novamente.', 409);
  }
  return {configured:true, canConfigure:true, ...result.rows[0]};
}

// O remetente de propostas tem credencial e contexto próprios.
function proposalKey() {
  return createHmac('sha256', channelKey()).update('crm-apito/proposals/v1').digest();
}
function mailContext({host,username,port}){
  if(!smtpHosts.has(host))throw new AutomationSmtpError('Escolha Google ou Hostinger.');
  return [username,host,port].join('\n');
}
export function sealProposalPassword(password,settings) {
  return seal(password,mailContext(settings),proposalKey());
}
export function proposalPassword(row){
  try {
    return unseal(row.password_encrypted,mailContext(row),proposalKey());
  }catch{
    throw new AutomationSmtpError('Não foi possível abrir a credencial protegida. Informe a senha novamente.',503);
  }
}

export const proposalMailColumns='host,port,username,revision,updated_at AS "updatedAt"';
export async function readProposalMailbox(query){
  const {rows:[row]}=await query('SELECT '+proposalMailColumns+',password_encrypted FROM crm.proposal_mail_settings WHERE id=1');
  return row;
}

// Reabre a sessão a cada envio. Só há uma nova tentativa antes do envelope SMTP.
// Uma queda durante DATA pode significar entrega e nunca é repetida aqui.
export async function openProposalSmtp(query,createTransport=nodemailer.createTransport) {
  const row=await readProposalMailbox(query);
  if(!row)return openAutomationSmtp(query,createTransport);
  const settings={...row,password:proposalPassword(row)};
  let active=createSmtpTransport(settings,createTransport);
  const transport={
    close(){ active.close(); },
    async sendMail(message){
      try{return await active.sendMail(message);}
      catch(error){
        if(!/^(?:CONN|EHLO|HELO|STARTTLS)$/i.test(error?.command||'') ||
          !['ETIMEDOUT','ESOCKET','ECONNECTION','ECONNRESET','EAI_AGAIN','EDNS'].includes(error.code) ||
          error.responseCode)throw error;
        active.close();
        const latest=await readProposalMailbox(query);
        if(!latest || latest.revision!==row.revision)throw error;
        active=createSmtpTransport(settings,createTransport);
        return active.sendMail(message);
      }
    }
  };
  return {transport,username:row.username};
}
