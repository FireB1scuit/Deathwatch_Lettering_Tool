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

class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128  # the page asks for dozens of files at once; the default of 5 turns some away


if __name__ == "__main__":
    handler = functools.partial(Handler, directory=SRC)
    with Server(("127.0.0.1", PORT), handler) as httpd:
        print(f"Deathwatch Lettering Tool: http://localhost:{PORT}  (Ctrl+C to stop)")
        httpd.serve_forever()
