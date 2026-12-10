"""Serve frontend/ em modo demo (sem o servidor do ÓticaFlow): python scripts/serve_demo.py [porta]

Igual a `python -m http.server`, mas força o MIME de JavaScript para .js. No Windows o registro pode
mapear .js para text/plain, e o navegador se recusa a executar módulos ES servidos assim.
"""
import functools
import http.server
import sys
from pathlib import Path

FRONTEND = Path(__file__).resolve().parent.parent / "frontend"


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}

    def end_headers(self):
        # Desenvolvimento: nunca servir JS/CSS do cache (senão edições não aparecem no browser).
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=str(FRONTEND)))
    print(f"ÓticaFlow (modo demo) em http://localhost:{port}  -  Ctrl+C para parar")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
