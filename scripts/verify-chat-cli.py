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

received = []


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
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
        assert received and all(auth == 'Bearer loopback-fixture-token' or key == 'loopback-fixture-token' for _, auth, key in received)
        print('All CLI model requests used only the fixture platform token')
    finally:
        server.shutdown()
