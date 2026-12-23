"""Temporary synthetic fixture for the independent V2 project."""
import sys,tempfile,secrets,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'backend'))
from identity import Identity
from runtime import Settings
from http_server import Server

def main():
    with tempfile.TemporaryDirectory(prefix='v2-independent-') as tmp:
        if '--dossiers' in sys.argv:
            sys.path.insert(0, str(ROOT / 'scripts'))
            from research_backup import prepare_dossier_copy
            from reviews import Reviews
            source = Reviews(Path(tmp) / 'before')
            prepare_dossier_copy(source.path, Path(tmp) / 'data')
            example = ROOT / '.runtime' / 'soundcard.dossier.zip'
            if example.is_file():
                import shutil
                shutil.copyfile(example, Path(tmp) / 'data' / example.name)
        settings=Settings(0,Path(tmp)/'data')
        accounts=Identity(settings.data/'identity.sqlite3')
        initial,password,salt=secrets.token_urlsafe(24),secrets.token_urlsafe(24),secrets.token_hex(16)
        accounts.bootstrap('ai-admin','隔离管理员',salt,accounts.password_hash(initial,salt),'v2-fixture')
        session,_=accounts.login('ai-admin',initial,False)
        accounts.change_password(session,initial,password)
        session,_=accounts.login('ai-admin',password,False)
        fixture={'admin':{'login':'ai-admin','password':password}}
        for name, tag in [('planner','企划'), ('designer','UI')]:
            temporary,final=secrets.token_urlsafe(24),secrets.token_urlsafe(24)
            person=accounts.create_account(session,{'login':'ai-'+name,'name':'隔离用户' if name=='planner' else '隔离设计人员','role':'user','tags':[tag],'password':temporary},settings.provision_account)
            token,_=accounts.login(person['login'],temporary,False)
            accounts.change_password(token,temporary,final)
            fixture[name]={'login':person['login'],'password':final,'id':person['id']}
        with Server(settings,accounts) as server:
            fixture['url']=f'http://127.0.0.1:{server.server_port}'
            fixture['data']=str(settings.data)
            file=Path(tmp)/'fixture.json';file.write_text(json.dumps(fixture));file.chmod(0o600)
            print(file,flush=True)
            try:server.serve_forever()
            except KeyboardInterrupt:pass
if __name__=='__main__':main()
