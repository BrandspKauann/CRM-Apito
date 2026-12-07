self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function taskReference(value) {
  return value && Number.isSafeInteger(value.id) && value.id > 0 &&
    typeof value.remind_at === 'string' && Number.isFinite(Date.parse(value.remind_at)) &&
    typeof value.recipient === 'string' && /^[a-f0-9]{64}$/.test(value.recipient);
}

async function verifyReminder(item) {
  const query = new URLSearchParams({at:item.remind_at, recipient:item.recipient});
  const response = await fetch('/api/task-reminders/'+item.id+'?'+query, {cache:'no-store', credentials:'same-origin'});
  if (!response.ok) return null;
  const reminder = await response.json();
  return reminder.id === item.id && Date.parse(reminder.remind_at) === Date.parse(item.remind_at) ? reminder : null;
}

self.addEventListener('push', event => event.waitUntil((async () => {
  let item;
  try { item = event.data?.json(); } catch { return; }
  if (!taskReference(item)) return;
  const reminder = await verifyReminder(item);
  if (!reminder || reminder.read) return;
  await self.registration.showNotification('Tarefa no CRM Apito', {
    body:'Você tem um lembrete de tarefa.',
    icon:'/favicon.png', tag:'crm-task-'+item.id, data:item
  });
})().catch(() => {})));

self.addEventListener('notificationclick', event => {
  const item = event.notification.data;
  event.notification.close();
  if (!taskReference(item)) return;
  event.waitUntil((async () => {
    if (!await verifyReminder(item)) return;
    await Promise.all([
      self.clients.openWindow('/#tarefas/'+item.id),
      fetch('/api/task-reminders/read', {
        method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:item.id,remind_at:item.remind_at})
      }).catch(() => {})
    ]);
  })().catch(() => {}));
});
