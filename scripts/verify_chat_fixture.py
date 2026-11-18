"""Shared, local-only model fixture. Never connects to a real upstream."""
import importlib.util
from pathlib import Path
import threading
from http.server import ThreadingHTTPServer

def start_fixture():
    spec=importlib.util.spec_from_file_location('cli_fixture',Path(__file__).with_name('verify-chat-cli.py'))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    server=ThreadingHTTPServer(('127.0.0.1',0),module.Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    return server

if __name__=='__main__':
    import sys
    if '--tool' in sys.argv:
        spec=importlib.util.spec_from_file_location('tool_fixture',Path(__file__).with_name('verify-flowkey-engine.py'))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        if '--expect-high-effort' in sys.argv:
            module.ToolFixture.expected_effort = 'high'
        if '--expect-image' in sys.argv:
            module.ToolFixture.expect_image = True
        server=ThreadingHTTPServer(('127.0.0.1',0),module.ToolFixture)
        threading.Thread(target=server.serve_forever,daemon=True).start()
    else:
        server=start_fixture()
    print(server.server_port,flush=True)
    sys.stdin.read()
    server.shutdown()
