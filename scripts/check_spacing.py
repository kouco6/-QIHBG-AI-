"""Spacing values in business styles, inline declarations and arbitrary utilities."""
import re
from decimal import Decimal

HINT = "请使用共享间距变量，禁止新增固定间距"
SIDES = r"(?:-?(?:block|inline))?(?:-?(?:top|left|right|bottom|start|end))?"
NAME = (
    rf"""(?<![\w-])((?:scroll-?)?(?:padding|margin){SIDES}|"""
    rf"""(?:row|column|grid|grid-row|grid-column)?-?gap|border-?spacing|"""
    rf"""inset{SIDES}|top|right|bottom|left)\s*['"]?\s*:\s*""")
LEGACY = re.compile(NAME + r"([^,;}\n]+)", re.I)
PROPERTY = re.compile(NAME, re.I)
NUMBER = r"-?(?:\d+\.?\d*|\.\d+)"
VALUE = re.compile(rf"(?<![\w.])({NUMBER})(px|rem)\b", re.I)
UTILITY = re.compile(
    rf"(?<![\w-])-?(?:(?:scroll-)?[pm][xytrblse]?|gap(?:-[xy])?|space-[xy]|"
    rf"inset(?:-[xy])?|top|left|right|bottom)-\[({NUMBER})(?:px|rem)\]", re.I)


def _value(text, start):
    # Commas inside var(), calc(), etc. are part of the declaration.
    depth = 0
    for i in range(start, len(text)):
        char = text[i]
        if char in ";{}" or (not depth and char in ",)\n"):
            return text[start:i]
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
    return text[start:]


def _number(value):
    text = format(Decimal(value), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def hits(source, *, legacy=False):
    if legacy:
        # Historical caps are based on the original single-line scan.
        for line, text in enumerate(source.splitlines(), 1):
            for prop in LEGACY.finditer(text):
                for value in VALUE.finditer(prop[2]):
                    if float(value[1]):
                        yield line, f"{prop[1]}: {value[0]}"
    else:
        offset, line = 0, 1
        for prop in PROPERTY.finditer(source):
            line += source.count("\n", offset, prop.end())
            offset = prop.end()
            text = _value(source, offset)
            for value in VALUE.finditer(text):
                if Decimal(value[1]):
                    yield line + text.count("\n", 0, value.start()), f"{prop[1]}: {_number(value[1])}{value[2].lower()}"
    for line, text in enumerate(source.splitlines(), 1):
        for utility in UTILITY.finditer(text):
            if float(utility[1]):
                yield line, utility[0].lower().replace(utility[1], _number(utility[1]))
