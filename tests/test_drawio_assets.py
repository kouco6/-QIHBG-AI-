"""The third-party drawing origin serves static bytes only, with no platform data."""
import http.client
import sys
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
import drawio_assets as assets

class DrawioOriginTests(unittest.TestCase):
    def test_static_only_origin_and_parent_frame_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            public=Path(tmp)/'www';public.mkdir();(public/'index.html').write_text('<html>drawing</html>');(Path(tmp)/'private.txt').write_text('private')
            with patch.object(assets,'PUBLIC',public),patch.object(assets,'installed',return_value=True):
                runtime=assets.DrawioAssets(12345)
                try:
                    def request(path,method='GET'):
                        c=http.client.HTTPConnection('127.0.0.1',runtime.server.server_port,timeout=5);c.request(method,path);r=c.getresponse();result=(r.status,r.read(),dict(r.getheaders()));c.close();return result
                    status,body,headers=request('/?embed=1');self.assertEqual(status,200);self.assertIn(b'drawing',body);self.assertEqual(headers['X-Content-Type-Options'],'nosniff');self.assertIn('http://127.0.0.1:12345',headers['Content-Security-Policy'])
                    for path in ['/../private.txt','/%2e%2e/private.txt','/platform/v2/research/projects','/WEB-INF/web.xml']:
                        self.assertEqual(request(path)[0],404,path)
                    self.assertEqual(request('/','POST')[0],405)
                finally:runtime.close()
                self.assertFalse(runtime.thread.is_alive())

    def test_corrupt_deployment_archive_is_rejected_before_extracting(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache=Path(tmp)/'cache';public=cache/'www';archive=Path(tmp)/'bad.war';archive.write_bytes(b'not official')
            with patch.object(assets,'CACHE',cache),patch.object(assets,'PUBLIC',public):
                with self.assertRaises(ValueError):assets.install(archive)
                self.assertFalse(public.exists())
if __name__=='__main__':unittest.main()
