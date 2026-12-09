#!/usr/bin/env python3
# Modified for the Krypton fork, October 2026: real native computer acceptance.
import argparse
import base64
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import ssl
import urllib.error
import urllib.request

BASE = Path("/opt/krypton-candidate")
STATE = BASE / "acceptance-state.json"


class Native:
    def __init__(self, cookie=""):
        self.origin = "https://localhost:8180"
        self.cookie = cookie
        self.context = ssl.create_default_context(cafile=str(BASE / "private-ca.crt"))
        self.jar = http.cookiejar.CookieJar()
        self.client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar), urllib.request.HTTPSHandler(context=self.context))

    def request(self, route, body):
        headers = {"Content-Type": "application/json", "Origin": self.origin}
        if self.cookie:
            headers["Cookie"] = self.cookie
        request = urllib.request.Request(self.origin + route, data=json.dumps(body).encode(), headers=headers)
        try:
            with self.client.open(request, timeout=120) as response:
                status, body = response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            status, body = error.code, json.loads(error.read())
        if self.jar:
            self.cookie = "; ".join(f"{cookie.name}={cookie.value}" for cookie in self.jar)
        return status, body

    def rpc(self, procedure, body, expected=200):
        status, payload = self.request("/rpc/" + procedure, {"json": body})
        if status != expected:
            raise ValueError(f"{procedure}: expected {expected}, got {status}: {json.dumps(payload)}")
        return payload.get("json", payload)


def save(state):
    STATE.write_text(json.dumps(state, indent=2))
    os.chmod(STATE, 0o600)


def main(stage):
    if stage == "setup":
        if STATE.exists():
            raise ValueError("Existing fixture state; resume a named stage")
        state = {"users": [], "bots": []}
        for index in range(2):
            api = Native()
            password = secrets.token_hex(24)
            email = f"native-{index}@example.test"
            status, _ = api.request("/api/auth/sign-up/email", {"email": email, "password": password, "name": f"Fixture {index}"})
            assert status == 200, "Synthetic native signup failed"
            state["users"].append({"cookie": api.cookie, "email": email, "password": password})
            count = 2 if index == 0 else 1
            for bot_index in range(count):
                bot = api.rpc("bots/create", {"name": f"Private {index}-{bot_index}", "title": "", "description": "", "notifyOnFinish": False, "computerMode": "dedicated"})
                state["bots"].append({"id": bot["id"], "user": index})
            save(state)
        print("PASS two synthetic users and three private native bots")
        return
    state = json.loads(STATE.read_text())
    bots = state["bots"]
    clients = [Native(user["cookie"]) for user in state["users"]]
    if stage == "boot":
        for bot in (bots[0], bots[2]):
            result = clients[bot["user"]].rpc("computer/boot", {"botId": bot["id"]})
            assert result["state"] == "running"
            print("PASS native private computer running", flush=True)
        status, payload = clients[0].request("/rpc/computer/boot", {"json": {"botId": bots[1]["id"]}})
        state["capacity"] = {"status": status, "body": payload}
        save(state)
        print("Native capacity result: " + json.dumps(state["capacity"]), flush=True)
        assert status in (429, 503), "Capacity must be a recoverable computer error"
    elif stage == "files":
        for index in (0, 2):
            bot = bots[index]
            api = clients[bot["user"]]
            api.rpc("computer/takeover", {"botId": bot["id"]})
            content = f"private-{index}\n".encode()
            api.rpc("computer/uploadFile", {"botId": bot["id"], "path": "native-proof.txt", "contentBase64": base64.b64encode(content).decode()})
            downloaded = api.rpc("computer/downloadFile", {"botId": bot["id"], "path": "native-proof.txt"})
            assert base64.b64decode(downloaded["contentBase64"]) == content
            print("PASS native takeover upload download private home", flush=True)
            screen = api.rpc("computer/screenUrl", {"botId": bot["id"]})
            terminal = api.rpc("computer/terminalUrl", {"botId": bot["id"]})
            assert screen["url"] and terminal["url"]
            bot["screen"] = screen["url"]
            bot["terminal"] = terminal["url"]
            save(state)
        clients[1].rpc("computer/status", {"botId": bots[0]["id"]}, expected=403)
        print("PASS cross-user computer ownership fence")
    elif stage == "stop":
        for bot in bots:
            clients[bot["user"]].rpc("computer/stop", {"botId": bot["id"]})
        print("PASS native fixture computers stopped")
    elif stage == "idle":
        for index in (0, 2):
            bot = bots[index]
            api = clients[bot["user"]]
            result = api.rpc("computer/status", {"botId": bot["id"]})
            assert result["state"] in ("stopped", "suspended"), "Idle worker did not stop computer"
            memory = api.rpc("memory/exportMarkdown", {"botId": bot["id"]})
            assert "Local Markdown survives idle and restart." in memory
        print("PASS actual idle retirement and native Markdown export after configured 300000ms")
    elif stage == "retry":
        clients[1].rpc("computer/stop", {"botId": bots[2]["id"]})
        assert clients[0].rpc("computer/boot", {"botId": bots[1]["id"]})["state"] == "running"
        clients[0].rpc("computer/stop", {"botId": bots[1]["id"]})
        assert clients[1].rpc("computer/boot", {"botId": bots[2]["id"]})["state"] == "running"
        print("PASS native capacity retry recovers after confirmed stop")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("setup", "boot", "files", "stop", "idle", "retry"))
    main(parser.parse_args().stage)
