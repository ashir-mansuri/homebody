"""Puts the web files together the same way the Mac app does (see Page.swift)."""
import json, pathlib
WEB = pathlib.Path(__file__).resolve().parent.parent / 'web'
def page(boot):
    r = lambda n: (WEB / n).read_text()
    html = r('index.html')
    for k, v in {'{{STYLE}}': r('style.css'), '{{SCRIPT}}': '\n'.join(r(n) for n in ('icons.js', 'read.js', 'md.js', 'ai.js', 'folders.js', 'app.js')),
                 '{{ENGINE}}': f"http://127.0.0.1:{boot['port']}", '{{BOOT}}': json.dumps(boot).replace('<', '\\u003c')}.items():
        html = html.replace(k, v)
    return html
