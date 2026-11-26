"""Local-only throwaway preview. Run: python3 design/journey-prototype/serve.py"""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent.parent / 'public'

class Preview(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        route = urlsplit(path).path
        if route.startswith('/assets/'):
            target = (PUBLIC / route.lstrip('/')).resolve()
            if PUBLIC not in target.parents:
                return str(HERE / 'not-found')
            return str(target)
        return str(HERE / 'index.html') if route in ('/', '/prototype/journey/', '/index.html') else str(HERE / 'not-found')

print('Preview: http://127.0.0.1:8766/?variant=A', flush=True)
ThreadingHTTPServer(('127.0.0.1', 8766), Preview).serve_forever()
