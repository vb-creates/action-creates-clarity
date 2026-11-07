"""Authenticated loopback readiness probe; never prints the service secret."""
import http.client
import json
import sys


def main():
    from tools.hosted_runtime import service_config
    config = service_config()
    connection = http.client.HTTPConnection("127.0.0.1", 8010, timeout=5)
    try:
        connection.request("GET", "/api/hosting-health", headers={"Authorization": "Bearer " + config["token"],
            "Origin": config["site_origin"], "X-ACC-Sites-User": config["site_user"]})
        response = connection.getresponse()
        body = json.loads(response.read(4096))
        return 0 if response.status == 200 and body.get("status") == "ready" else 1
    except (OSError, ValueError):
        return 1
    finally:
        connection.close()


if __name__ == "__main__":
    sys.exit(main())
