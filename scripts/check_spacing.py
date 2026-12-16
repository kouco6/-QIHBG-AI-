"""Spacing values in business styles, inline declarations and arbitrary utilities."""
import re

HINT = "请使用共享间距规范；确有必要须用户批准后由用户本人更新基线"
SIDES = r"(?:-?(?:block|inline))?(?:-?(?:top|left|right|bottom|start|end))?"
PROPERTY = re.compile(
    rf"""(?<![\w-])((?:scroll-?)?(?:padding|margin){SIDES}|"""
    rf"""(?:row|column|grid|grid-row|grid-column)?-?gap|border-?spacing|"""
    rf"""inset{SIDES}|top|right|bottom|left)\s*['"]?\s*:\s*([^,;}}\n]+)""", re.I)
NUMBER = r"-?(?:\d+\.?\d*|\.\d+)"
VALUE = re.compile(rf"(?<![\w.])({NUMBER})(px|rem)\b", re.I)
UTILITY = re.compile(
    rf"(?<![\w-])-?(?:(?:scroll-)?[pm][xytrblse]?|gap(?:-[xy])?|space-[xy]|"
    rf"inset(?:-[xy])?|top|left|right|bottom)-\[({NUMBER})(?:px|rem)\]", re.I)


def hits(source):
    for line, text in enumerate(source.splitlines(), 1):
        for prop in PROPERTY.finditer(text):
            for value in VALUE.finditer(prop[2]):
                if float(value[1]):
                    yield line, f"{prop[1]}: {value[0]}"
        for utility in UTILITY.finditer(text):
            if float(utility[1]):
                yield line, utility[0]
