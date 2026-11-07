"""Serve existing approved owners behind a future HTTPS service ingress.

Opt-in only. No default manifest, no initialization, migration or provider flags.
Loopback by default; isolated container ingress requires an approved hosted bundle.
"""
import argparse
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler
from pathlib import Path


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--approve-manifest", required=True)
    parser.add_argument("--bridge-policy")
    parser.add_argument("--approve-bridge-policy")
    parser.add_argument("--hosted-bundle", help="Explicit portable snapshot/storage approval bundle")
    parser.add_argument("--approve-bundle")
    parser.add_argument("--listen", choices=("127.0.0.1", "0.0.0.0"), default="127.0.0.1",
                        help="0.0.0.0 is only for an isolated container with no published backend port")
    parser.add_argument("--port", type=int, default=8010)
    args = parser.parse_args(argv)
    from src.owner_config import load_json, validate_manifest, digest
    from tools.sites_backend_boundary import protect_handler
    manifest = validate_manifest(load_json(args.manifest))
    if digest(manifest) != args.approve_manifest:
        raise PermissionError("The exact existing owner manifest must be approved.")
    # Validate service configuration before opening any owner database.
    from tools.hosted_runtime import service_config, BoundedServer, shutdown_signals, instance_lock
    config = service_config()
    protect_handler(BaseHTTPRequestHandler, **config)
    bundle = None
    if args.hosted_bundle or args.approve_bundle:
        if not args.hosted_bundle or not args.approve_bundle:
            raise ValueError("Provide the hosted bundle and its exact approval together.")
        from tools.hosted_storage import verify_bundle
        manifest, bundle = verify_bundle(args.manifest, args.hosted_bundle, args.approve_bundle)
    if args.listen != "127.0.0.1" and bundle is None:
        raise PermissionError("Container binding requires the separately approved hosted bundle.")
    backups = [load_json(spec["receipt"])["backup"] for spec in manifest["owners"]]
    from tools.private_owners_runtime import offline_runtime
    # Bind before installing the unchanged offline runtime, which allows only
    # loopback bind calls. No request is accepted until every startup gate passes.
    # Egress remains blocked by that runtime, even with container ingress enabled.
    with ExitStack() as service:
        if bundle is not None:
            sources = [Path(s["source"]) for s in manifest["owners"] if s["role"] == "native"]
            if len({p.parent for p in sources}) != 1:
                raise ValueError("Hosted native owners must share one dedicated persistent directory.")
            service.enter_context(instance_lock(sources[0].parent / ".acc-service.lock"))
        server = service.enter_context(BoundedServer((args.listen, args.port), BaseHTTPRequestHandler))
        with offline_runtime([s["source"] for s in manifest["owners"]], backups=backups):
            from src.storage_owners import OwnerRegistry
            from src.owner_routes import make_owner_handler
            if bundle is not None:
                from tools.hosted_owners import open_hosted_registry
                registry = open_hosted_registry(manifest, bundle["snapshots"])
            else:
                registry = OwnerRegistry.open_approved(manifest)
            try:
                bridge = None
                if args.bridge_policy or args.approve_bridge_policy:
                    if not args.bridge_policy or not args.approve_bridge_policy:
                        raise ValueError("Provide an exact existing bridge policy and approval together.")
                    from src.project_bridge import BridgePolicy, ProjectBridge
                    value = load_json(args.bridge_policy)
                    policy = BridgePolicy(value, args.approve_bridge_policy, digest(manifest),
                                          reader=lambda: load_json(args.bridge_policy))
                    bridge = ProjectBridge(registry.owners[policy.value["owner"]], policy)
                def readiness():
                    for owner in registry.owners.values():
                        with owner.db.connect(readonly=True) as con:
                            con.execute("SELECT 1").fetchone()
                readiness()
                server.RequestHandlerClass = protect_handler(make_owner_handler(registry, project_bridge=bridge),
                                                            **config, readiness=readiness)
                shutdown_signals(server)
                print(f"ACC authenticated service ready on {args.listen}:{server.server_port}; providers and ingestion disabled.", flush=True)
                server.serve_forever()
            finally:
                # Drain authenticated request threads before releasing snapshots
                # or removing the provider/network guard during shutdown.
                server.server_close()
                for owner in registry.owners.values():
                    pin = getattr(owner.db, "_readonly_pin", None)
                    if pin:
                        pin.close()


if __name__ == "__main__":
    from tools.hosted_runtime import bootstrap
    with bootstrap():
        main()
