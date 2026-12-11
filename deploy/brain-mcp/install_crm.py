"""Run as root from /opt/vps-mcp after copying crm_connector.py and crm_tools.py."""
from pathlib import Path
import hashlib
import shutil

root = Path('/opt/vps-mcp')
backup = root / 'before-crm-connector'
backup.mkdir(exist_ok=True,mode=0o700)
changes = [
    ('broker.py', "        if action == 'brain_read':",
     "        if action in ('crm_read','crm_propose'):\n            from crm_connector import dispatch\n            return dispatch(self,actor,action,req['params'])\n"),
    ('server.py', "@mcp.custom_route('/healthz'",
     "from crm_tools import register_crm\nregister_crm(mcp,request,READ_ONLY)\n\n"),
    ('Dockerfile','COPY server.py /app/server.py','COPY crm_tools.py /app/crm_tools.py\n')
]
for file, marker, addition in changes:
    path = root / file
    original = path.read_text()
    if addition in original:
        continue
    if original.count(marker) != 1:
        raise RuntimeError('Base incompatível: '+file)
    destination = backup / file
    if not destination.exists():
        shutil.copy2(path,destination)
    updated = original.replace(marker,addition+marker)
    if file.endswith('.py'):
        compile(updated,file,'exec')
    path.write_text(updated)
