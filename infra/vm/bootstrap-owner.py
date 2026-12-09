#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: private supported owner bootstrap.
"""Run once inside the private guest; output contains checks, never credentials."""
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import urllib.error
import urllib.request


def built_in_memory_key(project):
    """The key the built-in Supermemory server generated, read from memory-gate's read-only mount."""
    labels = ["--filter", f"label=com.docker.compose.project={project}", "--filter", "label=com.docker.compose.service=memory-gate"]
    container = subprocess.run(["docker", "ps", "-q", *labels], check=True, capture_output=True, text=True).stdout.split()
    if len(container) != 1:
        raise ValueError("built-in memory is not running")
    key = subprocess.run(["docker", "exec", container[0], "cat", "/run/krypton-memory/api-key"], check=True, capture_output=True, text=True).stdout.strip()
    if not key.startswith("sm_"):
        raise ValueError("built-in memory key unavailable")
    return key


def main():
    base = Path("/opt/krypton-candidate")
    environment = dict(line.split("=", 1) for line in (base / "candidate.env").read_text().splitlines() if line and not line.startswith("#"))
    origin = environment["KRYPTON_ORIGIN"]
    email = environment["KRYPTON_OWNER_EMAIL"]
    password = (base / "secrets/owner_password.secret").read_text().strip()
    certificate = base / "private-ca.crt"
    subprocess.run(["docker", "cp", "krypton-candidate-caddy-1:/data/caddy/pki/authorities/local/root.crt", str(certificate)], check=True, capture_output=True)
    os.chmod(certificate, 0o600)
    context = ssl.create_default_context(cafile=str(certificate))
    jar = http.cookiejar.CookieJar()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar), urllib.request.HTTPSHandler(context=context))

    def request(path, data=None, authenticated=True):
        req = urllib.request.Request(origin + path, data=json.dumps(data).encode() if data is not None else None, headers={"Content-Type": "application/json", "Origin": origin})
        opener = client if authenticated else urllib.request.build_opener(urllib.request.HTTPSHandler(context=context))
        try:
            with opener.open(req, timeout=30) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def require(condition, check):
        if not condition:
            raise ValueError(check)
        print("PASS " + check, flush=True)

    status, _ = request("/rpc/me", {"json": {}}, False)
    require(status == 401, "unauthenticated native RPC rejected")
    status, _ = request("/api/auth/sign-up/email", {"email": "wrong-owner@example.test", "password": secrets.token_hex(24), "name": "Rejected fixture"}, False)
    require(status == 400, "wrong-email bootstrap rejected")
    status, body = request("/api/auth/sign-up/email", {"email": email, "password": password, "name": "Owner"})
    require(status == 200 and body.get("user", {}).get("email") == email, "supported first-owner bootstrap")
    status, body = request("/rpc/deployment/update", {"json": {"signupsEnabled": False}})
    require(status == 200 and body.get("json", {}).get("signupsEnabled") is False, "persisted registration closed")
    # Closed environment also makes a future fresh database fail closed.
    text = (base / "candidate.env").read_text().replace("KRYPTON_BOOTSTRAP_SIGNUPS=true\n", "KRYPTON_BOOTSTRAP_SIGNUPS=false\n")
    (base / "candidate.env").write_text(text)
    os.chmod(base / "candidate.env", 0o600)
    jar.clear()
    status, body = request("/api/auth/sign-in/email", {"email": email, "password": password})
    require(status == 200 and body.get("user", {}).get("email") == email, "fresh owner login succeeds")
    require(any(cookie.secure and cookie.has_nonstandard_attr("HttpOnly") for cookie in jar), "secure HttpOnly session cookie")
    status, body = request("/rpc/deployment/get", {"json": {}})
    require(status == 200 and body.get("json", {}).get("signupsEnabled") is False, "fresh owner session confirms persisted closed policy")
    status, _ = request("/api/auth/sign-up/email", {"email": email, "password": secrets.token_hex(24), "name": "Closed fixture"}, False)
    require(status == 400, "signup remains closed after bootstrap")
    launcher = json.loads((base / "launcher.json").read_text())
    if launcher.get("memory") == "supermemory":
        # Same call as Settings -> Memory -> Supermemory -> Local -> Connect in the app.
        status, body = request("/rpc/memory/connectProvider", {"json": {
            "provider": "supermemory",
            "settings": {"mode": "local", "baseUrl": "http://localhost:6767"},
            "credentials": {"apiKey": built_in_memory_key(launcher["project"])},
        }})
        require(status == 200 and body.get("json", {}).get("provider") == "supermemory", "built-in Supermemory connected in Local mode")
    print("Initial credential: /opt/krypton-candidate/secrets/owner_password.secret", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        raise SystemExit(f"Bootstrap refused: {type(error).__name__}; inspect protected state before retry") from None
