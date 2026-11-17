"""Run the real installed CLIs against a loopback fixture, with no upstream spend.

Uses the exact hidden-process PowerShell script from chat.rs. Does not change
HOME/CODEX_HOME, tool configuration, credentials or the user's project files.
"""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

import httpx
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

# Permit direct execution from the repository's scripts directory.
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.app import create_app
from backend.config import Settings

received = []


def verify_gateway(project, upstream_port):
    """Replay actual CLI request bodies through auth, validation and settlement."""
    app = create_app(Settings(database=str(Path(project) / 'verification.sqlite3'),
        encryption_key=Fernet.generate_key().decode(), seed_default_plans=False))
    with TestClient(app) as client:
        login = client.post('/auth/register', json={'email': 'cli@example.test', 'password': 'fixture-password-12345'})
        headers = {'Authorization': 'Bearer ' + login.json()['access_token']}
        with app.state.database.connect() as db:
            user = db.execute('SELECT id FROM users').fetchone()[0]
            db.execute("UPDATE users SET role='admin'")
            db.execute("INSERT INTO wallet_entries(user_id,amount,kind,reference,created_at) VALUES (?,10000000,'recharge','fixture',1)", (user,))
        client_type = httpx.AsyncClient
        def upstream(request):
            with httpx.Client(trust_env=False) as local:
                response = local.post(f'http://127.0.0.1:{upstream_port}' + request.url.path,
                    content=request.content, headers={'Authorization': 'Bearer loopback-fixture-token'})
            return httpx.Response(response.status_code, content=response.content, headers={'Content-Type': response.headers['Content-Type']})
        for tool, path in [('codex', '/v1/responses'), ('claude', '/v1/messages')]:
            body = json.loads(Path(f'build/cli-verification/{tool}-request.json').read_text(encoding='utf-8'))
            saved = client.post('/admin/models', headers=headers, json={
                'name': tool, 'tool': tool, 'base_url': 'https://fixture.example/v1', 'model': 'fixture-model',
                'api_key': 'loopback-fixture-token', 'enabled': True, 'max_output': 4096,
                'input_rate': 1000000, 'output_rate': 5000000, 'cache_read_rate': 50000, 'cache_write_rate': 1250000})
            assert saved.status_code == 200, saved.text
            session = client.post('/gateway/sessions', headers=headers, json={'route_id': saved.json()['id']})
            assert session.status_code == 200, session.text
            with patch('backend.gateway.httpx.AsyncClient', side_effect=lambda **kw: client_type(transport=httpx.MockTransport(upstream))):
                response = client.post(path, json=body, headers={'Authorization': 'Bearer ' + session.json()['token']})
            assert response.status_code == 200, response.text
            assert 'Loopback CLI reply.' in response.text
            usage = client.get('/usage', headers=headers).json()
            record = next(r for r in usage if r['tool'] == tool)
            assert record['state'] == 'settled' and record['cost'] == 35, record
            assert client.get('/wallet', headers=headers).json()['held_micros'] == 0
            print(tool + ' actual CLI payload passed gateway validation, forwarding and exact Token settlement')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        output = Path('build/cli-verification')
        output.mkdir(parents=True, exist_ok=True)
        (output / ('claude-request.json' if '/messages' in self.path else 'codex-request.json')).write_text(json.dumps(body, ensure_ascii=False), encoding='utf-8')
        received.append((self.path, self.headers.get('Authorization'), self.headers.get('x-api-key')))
        model = body.get('model', 'fixture-model')
        text = 'Loopback CLI reply.'
        if '/count_tokens' in self.path:
            result = json.dumps({'input_tokens': 10}).encode()
            self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(result)
            return
        if self.path.startswith('/v1/messages'):
            usage = {'input_tokens': 10, 'output_tokens': 5, 'cache_read_input_tokens': 0, 'cache_creation_input_tokens': 0}
            message = {'id': 'msg_fixture', 'type': 'message', 'role': 'assistant', 'model': model,
                       'content': [{'type': 'text', 'text': text}], 'stop_reason': 'end_turn', 'stop_sequence': None, 'usage': usage}
            events = [
                {'type': 'message_start', 'message': {**message, 'content': [], 'stop_reason': None}},
                {'type': 'content_block_start', 'index': 0, 'content_block': {'type': 'text', 'text': ''}},
                {'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'text_delta', 'text': text}},
                {'type': 'content_block_stop', 'index': 0},
                {'type': 'message_delta', 'delta': {'stop_reason': 'end_turn', 'stop_sequence': None}, 'usage': {'output_tokens': 5}},
                {'type': 'message_stop'}]
            if not body.get('stream'):
                result = json.dumps(message).encode()
                self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(result)
                return
        elif self.path.startswith('/v1/responses'):
            part = {'type': 'output_text', 'text': text, 'annotations': []}
            item = {'id': 'msg_fixture', 'type': 'message', 'role': 'assistant', 'status': 'completed', 'content': [part]}
            response = {'id': 'resp_fixture', 'object': 'response', 'created_at': 1700000000, 'status': 'completed', 'model': model,
                        'output': [item], 'usage': {'input_tokens': 10, 'output_tokens': 5, 'total_tokens': 15, 'input_tokens_details': {'cached_tokens': 0}, 'output_tokens_details': {'reasoning_tokens': 0}}}
            events = [
                {'type': 'response.created', 'response': {**response, 'status': 'in_progress', 'output': []}},
                {'type': 'response.output_item.added', 'output_index': 0, 'item': {**item, 'status': 'in_progress', 'content': []}},
                {'type': 'response.content_part.added', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'part': {**part, 'text': ''}},
                {'type': 'response.output_text.delta', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'delta': text},
                {'type': 'response.output_text.done', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'text': text},
                {'type': 'response.content_part.done', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'part': part},
                {'type': 'response.output_item.done', 'output_index': 0, 'item': item},
                {'type': 'response.completed', 'response': response}]
        else:
            self.send_response(404); self.end_headers(); return
        data = ''.join('event: ' + event['type'] + '\ndata: ' + json.dumps({**event, 'sequence_number': i}) + '\n\n' for i, event in enumerate(events)).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    source = Path('src-tauri/src/chat.rs').read_text(encoding='utf-8')
    script = re.search(r'let script = r#"(.*?)"#;', source, re.S)[1]
    script = "$env:PATH=[Environment]::GetEnvironmentVariable('Path','User')+';'+[Environment]::GetEnvironmentVariable('Path','Machine')+';'+$env:PATH; " + script
    encoded = base64.b64encode(script.encode('utf-16le')).decode()
    try:
        with tempfile.TemporaryDirectory(prefix='edge-cli-') as project:
            for tool in ('codex', 'claude'):
                child_env = {**os.environ, 'EDGE_CHAT_TOOL': tool, 'EDGE_CHAT_PROJECT': project,
                    'EDGE_CHAT_ENDPOINT': f'http://127.0.0.1:{server.server_port}', 'EDGE_CHAT_MODEL': 'fixture-model',
                    'EDGE_MODEL_TOKEN': 'loopback-fixture-token', 'ANTHROPIC_AUTH_TOKEN': 'loopback-fixture-token',
                    'ANTHROPIC_API_KEY': 'loopback-fixture-token', 'ANTHROPIC_BASE_URL': f'http://127.0.0.1:{server.server_port}',
                    'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC': '1', 'NODE_TLS_REJECT_UNAUTHORIZED': '1'}
                child_env['CLAUDE_CODE_MAX_OUTPUT_TOKENS'] = '4096'
                for key in ('OPENAI_API_KEY','CLAUDE_CODE_OAUTH_TOKEN','CLAUDECODE'):
                    child_env.pop(key, None)
                result = subprocess.run(['powershell.exe','-NoProfile','-EncodedCommand',encoded], input='Say hello.\n',
                    text=True, encoding='utf-8', errors='replace', capture_output=True, env=child_env, timeout=90,
                    creationflags=subprocess.CREATE_NO_WINDOW)
                if result.returncode or 'Loopback CLI reply.' not in result.stdout:
                    # All inputs are disposable fixtures; still avoid dumping CLI diagnostics
                    # that could contain inherited personal configuration.
                    out = Path('build/cli-verification'); out.mkdir(parents=True,exist_ok=True)
                    (out/(tool+'-diagnostics.txt')).write_text(result.stdout+'\n'+result.stderr,encoding='utf-8')
                    raise RuntimeError(tool+' CLI loopback verification failed; inspect ignored build/cli-verification diagnostics')
                print(tool + ' real CLI loopback passed')
            verify_gateway(project, server.server_port)
        assert received and all(auth == 'Bearer loopback-fixture-token' or key == 'loopback-fixture-token' for _, auth, key in received)
        print('All CLI model requests used only the fixture platform token')
    finally:
        server.shutdown()
