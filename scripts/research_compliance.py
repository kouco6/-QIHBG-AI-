"""Verify Docmost provenance and collect exact installed third-party license notices.

This is an engineering license audit, not a replacement for an organization's legal review.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT/'底层能力/交互组件/src/ui/research'
EXCLUDED = ('apps/client/src/ee/','apps/server/src/ee/','packages/ee/','packages/base-formula/')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_provenance(write=False):
    lock = json.loads((ROOT/'docs/docmost/upstream-lock.json').read_text())
    path = ROOT/'docs/docmost/vendor-manifest.json'
    manifest = json.loads(path.read_text())
    assert manifest['upstreamCommit'] == lock['commit']
    for record in manifest['files']:
        assert not record['source'].startswith(EXCLUDED), record['source']
        assert lock['sourceFiles'][record['source']] == record['sha256'], record['source']
        target = ROOT/record['target']
        assert target.is_relative_to(VENDOR) and target.is_file() and not target.is_symlink(), str(target)
        if not write and 'adaptedSha256' in record:
            assert sha(target) == record['adaptedSha256'], record['target']
        record['adaptedSha256'] = sha(target)
    for file in VENDOR.rglob('*'):
        if file.suffix not in ('.ts','.tsx','.js','.jsx'):
            continue
        text=file.read_text()
        assert not re.search(r'''(?:from\s*|import\s*\(|require\s*\()\s*["'][^"']*(?:/ee/|@docmost/base-formula)''', text), str(file)
    if write:
        manifest['modificationSummary'] = [
            'Rebased aliases to local vendored source; kept AGPL license and upstream hashes.',
            'Excluded EE/Base-formula, AI/comments/member navigation and their imports.',
            'Platform-owned file URLs, immutable uploads, local single-user Yjs persistence and account-scoped drawing library.',
            'Per-editor slash keyboard handling and scoped find dialog for continuous multi-node editing.',
            'Removed subpages from table cell schema because that business node is not installed.',
        ]
        path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    return len(manifest['files'])


def collect_notices():
    lock = json.loads((ROOT/'web/package-lock.json').read_text())
    folder=ROOT/'docs/docmost/third-party-licenses'
    folder.mkdir(exist_ok=True)
    records=[];missing=[]
    for relative,package in lock['packages'].items():
        if not relative:
            continue
        installed=ROOT/'web'/relative
        metadata=installed/'package.json'
        if not metadata.is_file():
            continue # Optional binaries for other operating systems are locked, not shipped here.
        p=json.loads(metadata.read_text());name=p.get('name',relative);version=p.get('version',package.get('version'))
        texts=[]
        for file in sorted(installed.iterdir()):
            if file.is_file() and re.match(r'^(licen[sc]e|copying|notice)([.\-_]|$)',file.name,re.I):
                try:
                    raw=file.read_text()
                except (UnicodeError,OSError):
                    continue
                dest=folder/(re.sub(r'[^a-zA-Z0-9._-]','_',name)+'-'+version+'-'+file.name)
                dest.write_text(raw)
                texts.append({'file':dest.relative_to(ROOT).as_posix(),'sha256':sha(dest)})
        declared=p.get('license') or package.get('license')
        effective=declared
        if not effective and texts:
            body='\n'.join((ROOT/t['file']).read_text() for t in texts)
            if 'MIT License' in body or 'MIT license' in body:
                effective='MIT (verified in included text)'
        if not effective and name == 'fuzzy' and version == '0.1.3' and any(t['file'].endswith('LICENSE-MIT') for t in texts):
            effective='MIT (reviewed LICENSE-MIT copyright Matt York 2012)'
        if not effective:
            missing.append(name+'@'+version)
        records.append({'name':name,'version':version,'declaredLicense':declared,'verifiedLicense':effective,'selectedLicense':'MIT' if declared=='(MIT OR GPL-3.0-or-later)' else effective,'scope':'build/dev' if package.get('dev') else 'locked dependency (bundle may use a subset)','resolved':package.get('resolved'),'integrity':package.get('integrity'),'notices':texts,'repository':p.get('repository')})
    (ROOT/'docs/docmost/integrated-dependency-inventory.json').write_text(json.dumps({'scope':'Installed independent web lockfile; includes build tools, not a claim that every package is in browser output. Unmodified npm source is available at recorded resolved URLs.','packages':records,'unresolvedLicenseMetadata':missing},ensure_ascii=False,indent=2)+'\n')
    if missing:
        raise ValueError('Unresolved licenses: '+', '.join(missing))
    return len(records)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--write',action='store_true')
    args=parser.parse_args()
    count=check_provenance(args.write)
    packages=collect_notices() if args.write else None
    print(json.dumps({'upstreamFilesVerified':count,'installedPackagesAudited':packages,'commercialImports':0}))
