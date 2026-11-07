"""Only for synthetic browser verification of the SAME manual preview on 8024."""
import argparse
from .runtime import ROOT, private_directory, install_isolation, create_owners, resume_owners, make_handler
from tools.hosted_runtime import bootstrap, BoundedServer, shutdown_signals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--resume')
    args = parser.parse_args()
    with bootstrap():
        from .growth import Context, ManualFlow, JourneyMarketing
        folder = private_directory(ROOT / '.tmp', resume=args.resume)
        names = ('preview-history', 'founder-test', 'preview-native-two', 'preview-writing')
        install_isolation(folder, [folder / (n + suffix + '.sqlite3') for n in names for suffix in ('', '-backup')], port=8024)
        registry = resume_owners(folder) if args.resume else create_owners(folder)
        context = Context(registry.owners['founder-test'])
        handler = make_handler(registry, ManualFlow(context), journey=JourneyMarketing(registry.owners['founder-test'], context), port=8024)
        with BoundedServer(('127.0.0.1', 8024), handler, max_requests=8) as server:
            shutdown_signals(server)
            print('SYNTHETIC BROWSER FIXTURE http://127.0.0.1:8024/onboarding', flush=True)
            print('Synthetic data: ' + str(folder), flush=True)
            server.serve_forever()


if __name__ == '__main__': main()
