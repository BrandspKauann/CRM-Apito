import {createSmtpTransport, isAutomationEmail, openAutomationSmtp} from './automation-smtp.mjs';
import {query} from './db.mjs';

const subjects = {
  register: 'Confirme seu e-mail no CRM Apito',
  login: 'Seu código de acesso ao CRM Apito',
};

async function openAuthSmtp(env, execute, createTransport) {
  const {CRM_AUTH_SMTP_USERNAME: username, CRM_AUTH_SMTP_PASSWORD: password,
    CRM_AUTH_SMTP_HOST: host, CRM_AUTH_SMTP_PORT: port} = env;
  if (!username && !password && !host && !port) return openAutomationSmtp(execute, createTransport);
  if (!username || !password) throw Error('SMTP de autenticação incompleto.');
  const transport = createSmtpTransport({
    host: host || 'smtp.hostinger.com',
    port: Number(port || 465),
    username,
    password,
  }, createTransport);
  return {username, transport};
}

export async function sendAuthCode({email, code, kind}, {env = process.env, execute = query, createTransport} = {}) {
  if (!isAutomationEmail(email) || !Object.hasOwn(subjects, kind) || !/^\d{6}$/.test(code)) {
    throw Error('Dados de verificação inválidos.');
  }
  const sender = await openAuthSmtp(env, execute, createTransport);
  if (!sender) throw Error('E-mail de autenticação indisponível.');
  try {
    const result = await sender.transport.sendMail({
      from: {name: 'CRM Apito de Mestre', address: sender.username},
      to: email,
      subject: subjects[kind],
      text: [
        'Use este código no CRM Apito de Mestre:',
        code,
        'O código é válido por 10 minutos. Use-o apenas na tela do CRM.',
        'Se você não solicitou este código, ignore este e-mail.',
      ].join('\n\n'),
      headers: {'Auto-Submitted': 'auto-generated'},
    });
    if (!result.accepted?.length) throw Error('O servidor de e-mail recusou o envio.');
  } finally {
    sender.transport.close();
  }
}
