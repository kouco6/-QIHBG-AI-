import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from research_v2 import DossierError, Dossiers
from research_v2_import import export_archive, import_archive


class TransferTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.store = Dossiers(Path(temp.name)/'test.sqlite3')
        self.p = self.store.create('a','样本','demo')
        self.raw = export_archive(self.store,'a',self.p['id'])
        with zipfile.ZipFile(io.BytesIO(self.raw)) as archive:
            self.files = {key:archive.read(key) for key in archive.namelist()}

    def pack(self, entries):
        out = io.BytesIO()
        with zipfile.ZipFile(out,'w') as archive:
            for key,data in entries.items():
                archive.writestr(key,data)
        return out.getvalue()

    def test_round_trip(self):
        new = import_archive(self.store,'b',self.raw)
        self.assertEqual(new['owner'],'b')
        self.assertNotEqual(new['id'], self.p['id'])
        self.assertEqual([n['title'] for n in self.p['nodes']],[n['title'] for n in new['nodes']])
        self.assertTrue(set(x['id'] for x in self.p['nodes']).isdisjoint(x['id'] for x in new['nodes']))
        for old,a in zip(self.p['assets'],new['assets']):
            self.assertNotEqual(old['id'],a['id'])
            self.assertEqual(self.store.binary('b',a['id'])[1],self.files['assets/'+old['id']])
        with self.assertRaises(DossierError):
            export_archive(self.store,'a',new['id'])

    def test_corrupt_and_traversal(self):
        for key in ('../escape','assets/../a','/absolute','assets\\bad','extra'):
            with self.assertRaises(DossierError):
                import_archive(self.store,'b',self.pack({**self.files,key:b'x'}))
        for k,v in [('sha256','0'*64),('size',1)]:
            p = json.loads(self.files['dossier.json'])
            p['assets'][0][k] = v
            with self.assertRaises(DossierError):
                import_archive(self.store,'b',self.pack({**self.files,'dossier.json':json.dumps(p)}))
        self.assertEqual(self.store.listing('b'),[])

    def test_limits(self):
        for limit in ('IMAGE','ARCHIVE','TOTAL','BODY'):
            with patch('research_v2_import.'+limit,1),self.assertRaises(DossierError):
                import_archive(self.store,'b',self.raw)

    def test_rollback(self):
        with patch.object(self.store,'_insert',side_effect=RuntimeError),self.assertRaises(RuntimeError):
            import_archive(self.store,'b',self.raw)
        with self.store.db() as db:
            for table in ('dossier_projects','dossier_revisions'):
                self.assertEqual(db.execute('SELECT count(*) FROM '+table).fetchone()[0],1)
            self.assertEqual(db.execute('SELECT count(*) FROM dossier_nodes').fetchone()[0],len(self.p['nodes']))
