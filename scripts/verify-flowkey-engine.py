"""Exercise the pinned native app-server with a loopback model, no real API spend."""
import json
import os
from pathlib import Path
import queue
import subprocess
import tempfile
import threading
import time
from verify_chat_fixture import start_fixture
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class ToolFixture(BaseHTTPRequestHandler):
    turn = 0
    expected_effort = None
    expect_image = False
    generate_image = False
    expect_model_switch = False
    rate_limit_requests = 0
    def log_message(self,*args):pass
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if body.get('model') == 'rate-limit-fixture':
            ToolFixture.rate_limit_requests += 1
            data = json.dumps({'error':{'message':'Image channel rate limited','type':'rate_limit_error','code':'rate_limit_exceeded'}}).encode()
            self.send_response(429)
            self.send_header('Content-Type','application/json')
            self.send_header('Retry-After','60')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers(); self.wfile.write(data)
            return
        if self.expected_effort is not None:
            assert body.get('reasoning', {}).get('effort') == self.expected_effort
        assert self.headers['Authorization']=='Bearer loopback-fixture-token'
        first=ToolFixture.turn==0
        if self.expect_model_switch:
            expected = 'gpt-image-fixture' if ToolFixture.turn == 2 else 'fixture-model'
            assert body['model'] == expected, (body['model'], expected)
        if first and self.expect_image:
            images = [part for item in body.get('input', []) if isinstance(item, dict) for part in item.get('content', []) if isinstance(part, dict) and part.get('type') == 'input_image']
            assert any(part.get('image_url', '').startswith('data:image/') for part in images), 'Missing native image input: ' + str([item for item in body.get('input', []) if item.get('role') == 'user'])[-3000:]

        ToolFixture.turn+=1
        item=({'id':'fc_proof','type':'function_call','call_id':'call_proof','name':'exec_command',
               'arguments':json.dumps({'cmd':"Set-Content -LiteralPath flowkey-proof.txt -Value 'FlowKey fixture'",'sandbox_permissions':'require_escalated','justification':'Write the user-requested test file in the selected folder.'})}
              if first else {'id':'msg_proof','type':'message','role':'assistant','status':'completed','content':[{'type':'output_text','text':'Task fixture completed.','annotations':[]}]})
        output = [item]
        if not first and self.generate_image:
            output.insert(0, {'type':'image_generation_call','id':'ig_fixture','status':'completed','revised_prompt':'A small dog.',
                              'result':'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6n3sAAAAASUVORK5CYII='})
        response={'id':'resp_proof','object':'response','created_at':1700000000,'status':'completed','model':body['model'],'output':output,
                  'usage':{'input_tokens':100,'output_tokens':10,'total_tokens':110,'input_tokens_details':{'cached_tokens':0}}}
        events=[{'type':'response.created','response':{**response,'output':[],'status':'in_progress'}}]
        for index, result in enumerate(output):
            events.extend([{'type':'response.output_item.added','output_index':index,'item':{**result,'status':'in_progress'}},
                           {'type':'response.output_item.done','output_index':index,'item':result}])
        events.append({'type':'response.completed','response':response})
        data=''.join('event: '+e['type']+'\ndata: '+json.dumps(e)+'\n\n' for e in events).encode()
        self.send_response(200);self.send_header('Content-Type','text/event-stream');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)

    def do_GET(self):
        if self.path != '/rate-limit-count':
            self.send_response(404);self.end_headers();return
        data = json.dumps({'requests':ToolFixture.rate_limit_requests}).encode()
        self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)

ROOT=Path(__file__).resolve().parents[1]

def main():
    server=start_fixture()
    executable=ROOT/'build/flowkey-runtime/bin/codex.exe'
    # Codex helper processes can briefly retain Windows handles after exit.
    # Leave any locked disposable test files under the ignored build directory.
    (ROOT / 'build').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='flowkey-engine-', dir=ROOT / 'build', ignore_cleanup_errors=True) as directory:
        root=Path(directory)
        home=root/'codex';home.mkdir()
        (home/'config.toml').write_text(f'''model_provider = "flowkey"
web_search = "disabled"
[features]
multi_agent = false
[model_providers.flowkey]
name = "FlowKey"
base_url = "http://127.0.0.1:{server.server_port}/v1"
wire_api = "responses"
env_key = "FLOWKEY_API_KEY"
requires_openai_auth = false
''',encoding='utf-8')
        env={**os.environ,'CODEX_HOME':str(home),'FLOWKEY_API_KEY':'loopback-fixture-token'}
        for name in ['OPENAI_API_KEY','OPENAI_BASE_URL','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY']:
            env.pop(name,None)
        process=subprocess.Popen([str(executable),'app-server','--stdio'],env=env,cwd=root,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='utf-8',creationflags=subprocess.CREATE_NO_WINDOW)
        incoming=queue.Queue()
        def read():
            for line in process.stdout:
                try:incoming.put(json.loads(line))
                except ValueError:pass
        threading.Thread(target=read,daemon=True).start()
        def send(value):
            process.stdin.write(json.dumps(value)+'\n');process.stdin.flush()
        def wait(predicate):
            deadline=time.monotonic()+60
            while time.monotonic()<deadline:
                event=incoming.get(timeout=max(.1,deadline-time.monotonic()))
                if event.get('error'):raise RuntimeError(event['error'])
                if predicate(event):return event
            raise RuntimeError('Protocol timeout')
        try:
            send({'id':1,'method':'initialize','params':{'clientInfo':{'name':'FlowKey','version':'1.0.1'},'capabilities':{'experimentalApi':True}}})
            wait(lambda e:e.get('id')==1)
            send({'method':'initialized','params':{}})
            send({'id':2,'method':'thread/start','params':{'model':'fixture-model','modelProvider':'flowkey','cwd':str(root),'approvalPolicy':'untrusted','sandbox':'read-only'}})
            thread=wait(lambda e:e.get('id')==2)['result']['thread']['id']
            for index in range(2):
                send({'id':3+index,'method':'turn/start','params':{'threadId':thread,'input':[{'type':'text','text':'Say hello.' if not index else 'Continue.','text_elements':[]}]}})
                text='';usage=None
                while True:
                    event=wait(lambda e:True)
                    method=event.get('method');params=event.get('params',{})
                    if method=='item/agentMessage/delta':text+=params.get('delta','')
                    if method=='thread/tokenUsage/updated':usage=params['tokenUsage']['last']
                    if method=='turn/completed':
                        assert params['turn']['status']=='completed',params
                        break
                assert 'Loopback CLI reply.' in text,text
                assert usage and usage['inputTokens']>0,usage
            print('Native Codex without Node: private config, app-server handshake, two conversation turns, text streaming and usage passed.')
            server.RequestHandlerClass=ToolFixture
            for allow in (False,True):
                ToolFixture.turn=0
                send({'id':10+int(allow),'method':'thread/start','params':{'model':'fixture-model','modelProvider':'flowkey','cwd':str(root),'approvalPolicy':'untrusted','sandbox':'read-only'}})
                tool_thread=wait(lambda e:e.get('id')==10+int(allow))['result']['thread']['id']
                send({'id':20+int(allow),'method':'turn/start','params':{'threadId':tool_thread,'input':[{'type':'text','text':'Create flowkey-proof.txt in the selected folder using exec_command.','text_elements':[]}]}})
                approval_seen=False
                while True:
                    event=wait(lambda e:True)
                    method=event.get('method','')
                    if event.get('id') is not None and method:
                        assert method in ('item/commandExecution/requestApproval','item/fileChange/requestApproval'),method
                        approval_seen=True
                        send({'id':event['id'],'result':{'decision':'accept' if allow else 'decline'}})
                    if method=='turn/completed':
                        assert event['params']['turn']['status']=='completed',event
                        break
                assert approval_seen,'Expected an interactive approval before writing'
                assert (root/'flowkey-proof.txt').exists()==allow
                print('Native tool approval ' + ('accept created the selected-folder file.' if allow else 'decline prevented file creation.'))
        finally:
            subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],capture_output=True)
            process.wait();server.shutdown()

if __name__=='__main__':main()
