"""Keep source publication separate from private state and authoring artifacts."""
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('package_source', Path(__file__).resolve().parents[1] / 'scripts/package_source.py')
package_source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package_source)


class SourcePublicationTests(unittest.TestCase):
    def test_private_state_and_authoring_outputs_are_excluded(self):
        for name in ('data/users.sqlite3', '.runtime/config.json', 'artifacts/work/source.svg',
                     'smart-layouts-out/page.json', 'docs/验收截图/preview.png',
                     '原始素材.pptx', '原始素材.PPTX', 'backup.sqlite3-wal',
                     'backup.db-shm', 'control.json', '.env.production', 'credentials.json'):
            with self.subTest(name=name):
                self.assertFalse(package_source.allowed(Path(name)))

    def test_source_runtime_assets_and_licenses_are_preserved(self):
        for name in ('web/src/App.tsx', 'backend/http_server.py', 'web/.env.example',
                     'baseline/manifest.json', 'backend/assets/exhibitions-import-template.xlsx', '底层能力/字体/font.woff2',
                     'docs/docmost/LICENSE', 'docs/docmost/upstream-lock.json',
                     'services/ai-gateway/src/artifacts.mjs'):
            with self.subTest(name=name):
                self.assertTrue(package_source.allowed(Path(name)))

    def test_source_data_directories_are_not_runtime_data(self):
        for name in ('web/src/data', 'web/src/data/personnel.ts',
                     'web/src/data/dingtalk-login.ts', 'web/src/data/data-control.ts'):
            with self.subTest(name=name):
                self.assertTrue(package_source.allowed(Path(name)))
        self.assertFalse(package_source.allowed(Path('data')))
        self.assertFalse(package_source.allowed(Path('data/dingtalk.local.json')))
