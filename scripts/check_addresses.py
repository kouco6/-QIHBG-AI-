"""Count endpoints without printing query strings, userinfo or any credential values."""
from ipaddress import ip_address
import re

# A URL (including its optional port) counts once. Relative API paths are not endpoints.
ENDPOINT = re.compile(
    r"""(?P<url>https?://[^\s<>"'\x60{}]+)|"""
    r"(?<![.\w])(?P<host>(?:\d{1,3}\.){3}\d{1,3}|localhost|\[[\da-f:]+\])"
    r"(?::\d{1,5})?(?![.\w])|^:\d{1,5}(?=/|$)", re.I)
# XML identifiers are not network endpoints.
NAMESPACE = re.compile(r"https?://(?:schemas\.[^/]+/|www\.w3\.org/|purl\.org/|ns\.adobe\.com/)", re.I)
HOST = re.compile(r"(?:[a-z0-9-]+\.)+[a-z]{2,63}(?::\d{1,5})?", re.I)
FIELD = re.compile(r"""(?i)(?:host(?:name)?|server|domain|endpoint|base_?url|origin)['"]?\s*[:=]\s*['"\x60]""")
PORT = re.compile(r"""(?i)(?:\b(?:\w+_)?port\b['"]?\s*(?:=|:|\?\?|\|\||,)|\.listen\(|--port\s+)\s*['"]?(\d{1,5})\b""")


def hits(code, literals, numbers):
    lines = code.splitlines()
    ports = {}
    for line, text in enumerate(lines, 1):
        for match in PORT.finditer(text):
            port = int(match[1])
            if 0 < port <= 65535:
                ports[line, port] = ports.get((line, port), 0) + 1
    for line, text in literals:
        if text.isascii() and text.isdecimal() and len(text) <= 5:
            numbers.append((line, int(text)))
        matched = False
        for match in ENDPOINT.finditer(text):
            if match["url"] and NAMESPACE.match(match[0]):
                continue
            host = match["host"]
            if host and host.lower() != "localhost":
                try:
                    ip_address(host.strip("[]"))
                except ValueError:
                    continue
            matched = True
            yield line + text.count("\n", 0, match.start()), "网址" if match["url"] else "主机"
        if matched or line > len(lines):
            continue
        # A dotted filename is not a hostname. Check bare names in connection fields.
        if FIELD.search(lines[line - 1]) and (HOST.fullmatch(text) or re.fullmatch(r"[a-z0-9-]+", text, re.I)):
            yield line, "主机"
        elif ":" in text:
            try:
                if ip_address(text).version == 6:
                    yield line, "主机"
            except ValueError:
                pass
    for line, number in numbers:
        if ports.get((line, number), 0):
            ports[line, number] -= 1
            yield line, "端口"
