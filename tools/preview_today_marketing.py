"""Disposable conversation-first ACC preview. No real-data path or providers."""
import tempfile
from pathlib import Path
from tools.hosted_runtime import bootstrap, BoundedServer, shutdown_signals


def main():
    with bootstrap():
        from tools.sites_synthetic_fixture import create_fixture, close_fixture
        from tools.private_owners_runtime import offline_runtime
        from src.owner_routes import make_owner_handler
        from src.server import STATIC
        from urllib.parse import urlparse
        root=Path(__file__).resolve().parent.parent/'.tmp/marketing-preview'
        root.mkdir(parents=True,exist_ok=True)
        with tempfile.TemporaryDirectory(dir=root) as folder:
            if not Path(folder).resolve().is_relative_to(root.resolve()):raise ValueError('Preview path escaped its workspace.')
            registry,bridge=create_fixture(folder)
            try:
                with offline_runtime([o.db.path for o in registry.owners.values()],backups=[Path(folder)/(o.id+'-backup.sqlite3') for o in registry.owners.values()]):
                    base=make_owner_handler(registry,project_bridge=bridge,today_marketing=True)
                    class PreviewHandler(base):
                        def do_GET(self):
                            # Only this disposable, offline preview exposes fixture controls.
                            path=urlparse(self.path).path
                            if path=='/_fixture/controller.js':
                                return self.respond(200,(root.parent.parent/'tests/fixtures/today_conversation_browser.js').read_bytes(),'text/javascript; charset=utf-8')
                            if path in {'/_fixture/legacy','/_fixture/speech','/_fixture/speech-failure','/_fixture/refresh-failure'}:
                                html=(STATIC/'index.html').read_text(encoding='utf8').replace('/app.js','/_fixture/controller.js')
                                return self.respond(200,html.encode('utf8'),'text/html; charset=utf-8')
                            return super().do_GET()
                    with BoundedServer(('127.0.0.1',0),PreviewHandler,max_requests=240) as server:
                        shutdown_signals(server)
                        print(f'Synthetic TODAY preview: http://127.0.0.1:{server.server_port}',flush=True)
                        server.serve_forever()
            finally:close_fixture(registry)


if __name__=='__main__':main()
