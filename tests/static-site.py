# Serves the built site/ folder (as Hostinger would) on :8787. config.js points at the local backend
# (HG_API, default http://127.0.0.1:8790/hg) instead of Supabase.
import functools, http.server, os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site')
API = os.environ.get('HG_API', 'http://127.0.0.1:8790/hg')
class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.split('?')[0] == '/config.js':
            body = f"window.HG_API = '{API}';\n".encode()
            self.send_response(200); self.send_header('Content-Type', 'application/javascript')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body); return
        return super().do_GET()
http.server.ThreadingHTTPServer(('127.0.0.1', 8787), functools.partial(Handler, directory=ROOT)).serve_forever()
