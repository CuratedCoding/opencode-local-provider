"""Native Git package installation and synthetic saved-target discovery check."""

import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
from urllib.request import Request, urlopen


def profile_environment(root):
    home = root / "home"
    home.mkdir(parents=True, exist_ok=True)
    env = {
        "HOME": str(home), "PATH": os.defpath, "LANG": "C.UTF-8", "TERM": "dumb", "CI": "true",
        "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": str(root / "gitconfig"), "NPM_CONFIG_USERCONFIG": str(root / "npmrc"),
    }
    for variable, name in (("XDG_CONFIG_HOME", "config"), ("XDG_DATA_HOME", "data"), ("XDG_CACHE_HOME", "cache"), ("XDG_STATE_HOME", "state")):
        directory = root / name
        directory.mkdir(exist_ok=True)
        env[variable] = str(directory)
    config = root / "config" / "opencode"
    config.mkdir(exist_ok=True)
    env["OPENCODE_CONFIG_DIR"] = str(config)
    return env, config / "opencode.json"


def install(executable, target, root):
    env, config = profile_environment(root)
    config.write_text(json.dumps({"plugins": ["-opencode.provider.*"]}))
    subprocess.run([executable, "plugin", "add", target], cwd=root, env=env, check=True, timeout=120)
    assert target in json.loads(config.read_text())["plugins"]


def verify(executable, target, root):
    env, config = profile_environment(root)
    assert target in json.loads(config.read_text())["plugins"]
    env["OPENCODE_PASSWORD"] = "synthetic-server-password"
    auth = {"Authorization": "Basic " + base64.b64encode(b"opencode:synthetic-server-password").decode()}
    requests = []

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            authorized = self.headers.get("Authorization") == "Bearer dummy-batch-key"
            requests.append((self.path, authorized))
            if not authorized:
                self.send_error(401)
            elif self.path != "/v1/models":
                self.send_error(404)
            else:
                body = json.dumps({"data": [{"id": "test-model", "context_length": 32768}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

    provider = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
    threading.Thread(target=provider.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{provider.server_port}/v1"

    def location(name, explicit=False):
        directory = root / name
        directory.mkdir(exist_ok=True)
        options = {"includeDefaults": False}
        if explicit:
            options["targets"] = {"alpha": {"url": url, "kind": "openai", "apiKey": "dummy-batch-key"}}
        (directory / "opencode.json").write_text(json.dumps({
            "enabled_providers": ["local"],
            "plugins": ["-opencode.provider.*", {"package": target, "options": options}],
        }))
        return directory

    seed = location("import")
    saved = location("saved-only")
    explicit = location("explicit-target", explicit=True)
    credential = [{"id": "cred_synthetic_batch", "integrationID": "local-targets", "label": "alpha", "active": True,
                   "value": {"type": "oauth", "methodID": "target", "access": "dummy-batch-key", "refresh": "", "expires": 0,
                             "metadata": {"target": "alpha", "url": url, "kind": "openai"}}}]
    host = None
    try:
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            port = listener.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        with (root / "host.log").open("w") as log:
            host = subprocess.Popen([executable, "serve", "--hostname", "127.0.0.1", "--port", str(port)], cwd=seed, env=env, stdout=log, stderr=log)
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if host.poll() is not None:
                raise RuntimeError("Synthetic OpenCode server exited")
            try:
                with urlopen(Request(base + "/openapi.json", headers=auth), timeout=1):
                    break
            except OSError:
                time.sleep(0.2)
        else:
            raise RuntimeError("Synthetic OpenCode server did not become ready")

        imported = subprocess.run([executable, "auth", "import", "--server", base], cwd=seed, env=env,
                                  input=json.dumps(credential), text=True, capture_output=True, check=True, timeout=25)
        assert "Imported 1 credential" in imported.stderr

        for directory in (saved, explicit):
            before = len(requests)
            start = time.monotonic()
            result = subprocess.run([executable, "models", "--server", base], cwd=directory, env=env,
                                    text=True, capture_output=True, check=True, timeout=20)
            assert "local/alpha/test-model" in result.stdout.splitlines(), f"{directory.name} missed the initial catalog"
            assert len(requests) > before, f"{directory.name} made no discovery requests"
            print(f"{directory.name}: first catalog in {time.monotonic() - start:.2f} seconds", flush=True)
        assert requests and all(path == "/v1/models" and authorized for path, authorized in requests)
    finally:
        if host is not None and host.poll() is None:
            host.terminate()
            try:
                host.wait(timeout=5)
            except subprocess.TimeoutExpired:
                host.kill()
                host.wait(timeout=5)
        provider.shutdown()
        provider.server_close()


if __name__ == "__main__":
    mode, executable, target, profile = sys.argv[1:]
    root = Path(profile).resolve()
    root.mkdir(parents=True, exist_ok=True)
    if mode == "install":
        install(executable, target, root)
    elif mode == "verify":
        verify(executable, target, root)
    else:
        raise ValueError("Expected install or verify")
