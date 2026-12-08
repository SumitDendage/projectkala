"""Confirms the original animations are untouched: compares them in src/page.html with the version from
before the light redesign (commit 9ed91f6). Usage: python3 tests/check-motion.py"""
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = '9ed91f6'
before = subprocess.run(['git', '-C', str(ROOT), 'show', f'{BASE}:src/page.html'], capture_output=True, text=True, check=True).stdout
after = (ROOT / 'src' / 'page.html').read_text()


def parts(src):
    script = re.findall(r'<script>(.*?)</script>', src, re.S)[-1]
    cut = lambda a, b=None: script[script.index(a):script.index(b) if b else len(script)]
    return {
        'scroll choreography': cut('/* ---------- Scroll choreography ---------- */'),
        'ring motion': cut('function layout(dt)', 'function loop(now)'),
        'intro loader': cut('function runIntro(done)', '/* ---------- Footer ridge'),
        'letter scramble': cut('function scramble(el', 'function setLabel'),
        'CSS keyframes': re.findall(r'@keyframes[^{]+\{(?:[^{}]*\{[^}]*\})*[^}]*\}', src),
    }


old, new = parts(before), parts(after)
changed = [k for k in old if old[k] != new[k]]
for k in old:
    print(f'{k}: {"CHANGED" if k in changed else "unchanged"}')
sys.exit(1 if changed else 0)
