"""Pinned draw.io static editor, on an isolated loopback origin, with no Java service."""
import argparse
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import shutil
import tempfile
import threading
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen
import zipfile

ROOT=Path(__file__).resolve().parents[1]
LOCK=json.loads((ROOT/'docs/docmost/drawio-runtime-lock.json').read_text())
CACHE=ROOT/'.runtime/drawio'/LOCK['tag']/LOCK['deploymentProfile']
PUBLIC=CACHE/'www'


def digest(path):
    with path.open('rb') as f:
        h=hashlib.sha256()
        while block:=f.read(1024*1024):h.update(block)
        return h.hexdigest()


def installed():
    try:
        marker=json.loads((CACHE/'.complete.json').read_text())
        return marker['sha256']==LOCK['sha256'] and marker['profile']==LOCK['deploymentProfile'] and (PUBLIC/'index.html').is_file()
    except (OSError,ValueError,KeyError):
        return False


def install(archive=None):
    if installed():return PUBLIC
    CACHE.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='drawio-install-',dir=CACHE) as temporary:
        stage=Path(temporary);package=stage/'draw.war'
        if archive:
            shutil.copyfile(archive,package)
        else:
            with urlopen(Request(LOCK['url'],headers={'User-Agent':'QIHBG-Independent-Source-Build'}),timeout=30) as response, package.open('wb') as output:
                size=0
                while block:=response.read(1024*1024):
                    size+=len(block)
                    if size>LOCK['size']:raise ValueError('Draw.io archive exceeds locked size.')
                    output.write(block)
        if package.stat().st_size!=LOCK['size'] or digest(package)!=LOCK['sha256']:
            raise ValueError('Draw.io官方部署包摘要不符，未安装。')
        public=stage/'www';public.mkdir()
        manifest={}
        with zipfile.ZipFile(package) as z:
            for info in z.infolist():
                if info.is_dir():continue
                name=info.filename;relative=Path(name)
                if relative.is_absolute() or '..' in relative.parts or '\\' in name:
                    raise ValueError('Invalid archive path.')
                # Java/web-container implementation is never deployed or served.
                if relative.parts[0] in {'WEB-INF','META-INF'} or relative.suffix.lower() in {'.class','.jar','.jsp','.java'}:continue
                profile=LOCK['profile']
                if name in profile['excludeFiles'] or any(name.startswith(prefix) for prefix in profile['excludePrefixes']):continue
                target=public/relative;target.parent.mkdir(parents=True,exist_ok=True);raw=z.read(info);target.write_bytes(raw)
                if name==profile['extensionPath']:
                    if hashlib.sha256(raw).hexdigest()!=profile['extensionOriginalSha256']:
                        raise ValueError('Draw.io扩展包不是已审查的版本。')
                    cut=profile['extensionRetainedBytes']
                    if not raw[cut:].startswith(b'var initAvoidModule=') or b'LibavoidRouting' not in raw[cut:]:
                        raise ValueError('Draw.io可选引擎边界不符，未部署。')
                    raw=raw[:cut]+b'\n// QIHBG 2026-11-21: optional libavoid engine and its binding tail omitted; see drawio-runtime-lock.json.\n'
                    if hashlib.sha256(raw).hexdigest()!=profile['extensionServedSha256']:
                        raise ValueError('Draw.io裁剪后摘要不符，未部署。')
                    target.write_bytes(raw)
                manifest[name]=hashlib.sha256(raw).hexdigest()
        if not (public/'index.html').is_file():raise ValueError('Draw.io静态入口缺失。')
        if PUBLIC.exists():raise ValueError('目标目录不完整，需检查后移开，未覆盖。')
        public.rename(PUBLIC)
        (CACHE/'.complete.json').write_text(json.dumps({'sha256':LOCK['sha256'],'profile':LOCK['deploymentProfile'],'files':manifest},indent=2)+'\n')
        if not (CACHE/'draw.war').exists():package.rename(CACHE/'draw.war')
    return PUBLIC


class DrawioAssets:
    def __init__(self,parent_port):
        if not installed():raise ValueError('Draw.io离线资源尚未安装，请运行独立构建脚本。')
        public=PUBLIC.resolve();parent_port=int(parent_port)
        class Handler(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_POST(self):self.send_error(405)
            def do_GET(self):self.respond()
            def do_HEAD(self):self.respond()
            def respond(self):
                parsed=urlsplit(self.path)
                path=unquote(parsed.path).lstrip('/') or 'index.html'
                candidate=(public/path).resolve()
                if parsed.scheme or parsed.netloc or not candidate.is_relative_to(public) or not candidate.is_file():
                    return self.send_error(404)
                mime=mimetypes.guess_type(candidate.name)[0] or 'application/octet-stream'
                if candidate.suffix=='.js':mime='text/javascript'
                if candidate.suffix=='.wasm':mime='application/wasm'
                if candidate.suffix in {'.js','.html','.css','.txt','.xml','.json'}:mime+='; charset=utf-8'
                self.send_response(200);self.send_header('Content-Type',mime);self.send_header('Content-Length',str(candidate.stat().st_size))
                self.send_header('X-Content-Type-Options','nosniff');self.send_header('Referrer-Policy','no-referrer')
                self.send_header('Content-Security-Policy',f"frame-ancestors http://127.0.0.1:{parent_port} http://localhost:{parent_port}; object-src 'none'; base-uri 'self'")
                self.send_header('Cache-Control','public, max-age=3600');self.end_headers()
                if self.command!='HEAD':
                    try:
                        with candidate.open('rb') as stream:shutil.copyfileobj(stream,self.wfile)
                    except (BrokenPipeError,ConnectionResetError):pass
        self.server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
        self.thread=threading.Thread(target=self.server.serve_forever,daemon=True);self.thread.start()
        self.url=f'http://127.0.0.1:{self.server.server_port}'
    def close(self):
        self.server.shutdown();self.server.server_close();self.thread.join(timeout=3)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--install',action='store_true');parser.add_argument('--archive',type=Path);args=parser.parse_args()
    if args.install:print(install(args.archive))
    else:print(json.dumps({'installed':installed(),'tag':LOCK['tag']}))
