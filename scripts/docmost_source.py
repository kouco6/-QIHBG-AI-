"""Verify or acquire pinned, unmodified Docmost source outside this workspace.

This does not install, start, integrate or authorize deployment of Docmost.
"""
import argparse
import hashlib
import json
from pathlib import Path
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
LOCK = json.loads((ROOT / 'docs/docmost/upstream-lock.json').read_text())


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify(source):
    failures = []
    for name, expected in LOCK['sourceFiles'].items():
        path = source / name
        if not path.is_file() or path.is_symlink() or digest(path) != expected:
            failures.append(name)
    if failures:
        raise ValueError('Upstream source mismatch: ' + ', '.join(failures[:20]))
    print(f"Verified {len(LOCK['sourceFiles'])} files: {LOCK['tag']} {LOCK['commit']}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--verify', action='store_true')
    parser.add_argument('--archive', type=Path, help='Use an already downloaded official archive')
    args = parser.parse_args()
    destination = args.destination.resolve()
    if destination == ROOT or ROOT in destination.parents or destination in ROOT.parents:
        parser.error('Upstream source must be outside the platform workspace and its ancestors.')
    if args.verify:
        verify(destination)
        return
    if destination.exists():
        parser.error('Destination already exists; use --verify or choose a new directory.')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='docmost-acquire-', dir=destination.parent) as temporary:
        work = Path(temporary)
        archive = args.archive
        if archive is None:
            archive = work / 'upstream.tar.gz'
            with urllib.request.urlopen(LOCK['archive']['url'], timeout=60) as response, archive.open('wb') as output:
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
        if digest(archive) != LOCK['archive']['sha256']:
            raise ValueError('Official archive checksum mismatch; no source was installed.')
        extracted = work / 'source'
        extracted.mkdir()
        with tarfile.open(archive, 'r:gz') as bundle:
            bundle.extractall(extracted, filter='data')
        roots = list(extracted.iterdir())
        if len(roots) != 1 or not roots[0].is_dir():
            raise ValueError('Unexpected archive structure.')
        verify(roots[0])
        roots[0].rename(destination)
    print(f'Original source retained at {destination}; customize a separate copy.')


if __name__ == '__main__':
    main()
