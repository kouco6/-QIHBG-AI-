"""Scan source files locally. Diagnostics must never include matched text."""
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP = {'.git', 'node_modules', 'dist', '.runtime', 'artifacts', 'release',
        'smart-layouts-out', '__pycache__', '.cache', '.vite', '.pytest_cache',
        'playwright-report', 'test-results', 'logs', 'backups'}
SOURCE = {'.py', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.sh', '.ps1',
          '.bat', '.command', '.json', '.yaml', '.yml', '.toml', '.ini', '.md',
          '.html', '.xml', '.sql', '.conf', '.properties', '.example', '.env'}
KEY = re.compile(
    r'-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|'
    r'\b(?:sk-[\w-]{18,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z0-9]{16}|'
    r'xox[baprs]-[\w-]{12,}|AIza[\w-]{35})\b')
URL = re.compile(
    r'(?i:https?://[^/\s:@]+:[^/\s@]+@)')
# Match literal assignments, including short defaults and environment fallbacks.
ASSIGN = re.compile(
    r"""(?ix)\b([\w-]*?(?:password|passwd|pwd|api_?key|secret(?:_?key)?|access_?token|"""
    r"""auth_?token|api_?token|gateway_?token|private_?key|signing_?key)|token)["']?\s*"""
    r"""(?:[:=](?!=|>)|\|\||\?\?|\bor\b)\s*(["'\x60])([^"'\x60\r\n]+)\2""")
FALLBACK = re.compile(
    r"""(?i)\b(?:getenv|environ\.get)\(\s*["']\w*(?:password|passwd|api_?key|secret(?:_?key)?|token)"""
    r"""["']\s*,\s*["']([^"'\r\n]+)["']""")
ENV = re.compile(r'(?i)^\s*(?:export\s+)?\w*(?:password|passwd|api_?key|secret(?:_?key)?|token)'
                 r'\s*[:=]\s*([^\s#]+)')
CONSTANT = re.compile(r'(?i)\b(?:fixed|default|initial|bootstrap|admin)_?'
                      r'(?:admin_?)?(?:password|passwd|secret|token|api_?key)\b')


def literal(value):
    return (value != '[已隐藏]'
            and not value.startswith(('$', '<', '{', '%', 'process.env.')))


def suspicious(path, line):
    fixture = 'tests' in path.parts or 'test' in path.parts or '.test.' in path.name
    if KEY.search(line) or (not fixture and URL.search(line)):
        return True
    if any(literal(match[1]) for match in FALLBACK.finditer(line)):
        return True
    if path.suffix in {'.example', '.env', '.yaml', '.yml', '.ini', '.conf', '.properties'}:
        entry = ENV.search(line)
        if entry and (value := entry[1].strip("\"'")) and literal(value):
            return True
    # Tests carry synthetic credentials. Still flag provider signatures and default constants.
    if path.parts[-2:] == ('docmost', 'zh-CN.json'):  # editor translations
        return False
    for match in ASSIGN.finditer(line):
        # UI tokens, field-type selectors and boolean flags are not credentials.
        if (match[1] == 'token' and len(match[3]) < 20) or match[1].startswith('needs_'):
            continue
        if line[:match.start()].rstrip().endswith(('? "', "? '")):
            continue
        if literal(match[3]) and (not fixture or CONSTANT.fullmatch(match[1])
                                  or match[1].lower().endswith(('secret_key', 'api_key', 'apikey'))):
            return True
    return False


def main():
    result = 0
    for folder, dirs, files in os.walk(ROOT):
        base = Path(folder)
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not (base == ROOT and d == 'data')
                         and not (base / d).is_symlink())
        for name in sorted(files):
            file = base / name
            path = file.relative_to(ROOT)
            if file.is_symlink() or not file.is_file() or name.startswith('.env') and name != '.env.example':
                continue
            if file.suffix.lower() not in SOURCE and name != 'Dockerfile':
                continue
            if name.endswith('.local.json') or name.startswith(('secrets.', 'credentials.')):
                continue
            try:
                with file.open(encoding='utf-8', errors='replace') as source:
                    for number, line in enumerate(source, 1):
                        if suspicious(path, line):
                            print(f'{path.as_posix()}:{number}')
                            result = 1
            except OSError:
                print(f'{path.as_posix()}:0', file=sys.stderr)
                return 2
    return result


if __name__ == '__main__':
    sys.exit(main())
