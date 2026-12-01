"""Local Responses fixture for FlowKey. Uses only the Python standard library."""
import json
import importlib.util
from pathlib import Path
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class Handler(BaseHTTPRequestHandler):
    generate_image = False
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert self.headers.get('Authorization') == 'Bearer loopback-fixture-token'
        model = body.get('model', 'fixture-model')
        text = 'Loopback CLI reply.'
        if self.path == '/v1/responses':
            part = {'type': 'output_text', 'text': text, 'annotations': []}
            item = {'id': 'msg_fixture', 'type': 'message', 'role': 'assistant', 'status': 'completed', 'content': [part]}
            response = {'id': 'resp_fixture', 'object': 'response', 'created_at': 1700000000, 'status': 'completed', 'model': model,
                        'output': [item], 'usage': {'input_tokens': 10, 'output_tokens': 5, 'total_tokens': 15, 'input_tokens_details': {'cached_tokens': 0}, 'output_tokens_details': {'reasoning_tokens': 0}}}
            image = {'type':'image_generation_call','id':'ig_desktop_fixture','status':'completed','revised_prompt':'A small dog.',
                     'result':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6n3sAAAAASUVORK5CYII='}
            if self.generate_image:
                response['output'].append(image)
            events = [
                {'type': 'response.created', 'response': {**response, 'status': 'in_progress', 'output': []}},
                {'type': 'response.output_item.added', 'output_index': 0, 'item': {**item, 'status': 'in_progress', 'content': []}},
                {'type': 'response.content_part.added', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'part': {**part, 'text': ''}},
                {'type': 'response.output_text.delta', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'delta': text},
                {'type': 'response.output_text.done', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'text': text},
                {'type': 'response.content_part.done', 'output_index': 0, 'content_index': 0, 'item_id': item['id'], 'part': part},
                {'type': 'response.output_item.done', 'output_index': 0, 'item': item},
                {'type': 'response.completed', 'response': response}]
            if self.generate_image:
                events[-1:-1] = [
                    {'type':'response.output_item.added','output_index':1,'item':{**image,'status':'in_progress','result':''}},
                    {'type':'response.output_item.done','output_index':1,'item':image}]
        else:
            self.send_response(404); self.end_headers(); return
        data = ''.join('event: ' + event['type'] + '\ndata: ' + json.dumps({**event, 'sequence_number': i}) + '\n\n' for i, event in enumerate(events)).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def start_fixture():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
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
        if '--generate-image' in sys.argv:
            module.ToolFixture.generate_image = True
        if '--expect-model-switch' in sys.argv:
            module.ToolFixture.expect_model_switch = True
        server=ThreadingHTTPServer(('127.0.0.1',0),module.ToolFixture)
        threading.Thread(target=server.serve_forever,daemon=True).start()
    else:
        Handler.generate_image = '--generate-image' in sys.argv
        server=start_fixture()
    print(server.server_port,flush=True)
    sys.stdin.read()
    server.shutdown()
