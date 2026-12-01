"""Install locked frontend dependencies if missing and build only the V2 application."""
from pathlib import Path
import os,shutil,subprocess,sys
root=Path(__file__).resolve().parents[1]
web=root/'web'
npm=shutil.which('npm')
if not npm:raise SystemExit('需要 Node.js 22.18+ 与 npm')
if not (web/'node_modules/vite/bin/vite.js').is_file():
    subprocess.run([npm,'ci','--ignore-scripts','--no-audit','--no-fund'],cwd=web,check=True,shell=os.name=='nt')
subprocess.run([sys.executable,str(root/'backend/drawio_assets.py'),'--install'],check=True)
subprocess.run([sys.executable,str(root/'scripts/research_compliance.py'),'--write'],check=True)
subprocess.run([npm,'run','build'],cwd=web,check=True,shell=os.name=='nt')

# Every independent build provides the corresponding source required by this integration.
subprocess.run([sys.executable,str(root/'scripts/package_source.py'),'--output',str(root/'release/research-corresponding-source.zip')],check=True)
