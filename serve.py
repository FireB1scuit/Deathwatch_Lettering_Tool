"""Tiny local test server (no Docker needed):  python serve.py  ->  http://localhost:8080"""
import functools
import http.server
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "src")


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


Handler.extensions_map.update({".js": "text/javascript", ".mjs": "text/javascript", ".woff": "font/woff"})

if __name__ == "__main__":
    handler = functools.partial(Handler, directory=SRC)
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler) as httpd:
        print(f"Deathwatch Lettering Tool: http://localhost:{PORT}  (Ctrl+C to stop)")
        httpd.serve_forever()
