"""Loopback-only development adapter for Tencent's official open model."""
import argparse, json, os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--download', action='store_true')
parser.add_argument('--smoke', action='store_true')
parser.add_argument('--evaluate', help='JSON test cases with input and expected abv')
parser.add_argument('--port', type=int, default=8765)
args = parser.parse_args()
root = Path(__file__).resolve().parent.parent / '.runtime' / 'hunyuan-model'
os.environ['HF_HOME'] = str(root.parent / 'huggingface-cache')
model_id = 'tencent/Hunyuan-0.5B-Instruct'
if args.download:
    from huggingface_hub import snapshot_download
    snapshot_download(model_id, local_dir=str(root), allow_patterns=['*.json', '*.safetensors', '*.model', 'tokenizer*', '*.txt'])
    print('Downloaded official Tencent model to', root)
    raise SystemExit()
import torch
from transformers import AutoTokenizer, AutoModelForCausalLM
tokenizer = AutoTokenizer.from_pretrained(root, local_files_only=True, trust_remote_code=False)
model = AutoModelForCausalLM.from_pretrained(root, local_files_only=True, trust_remote_code=False, dtype=torch.float32)
model.eval()
torch.set_num_threads(min(4, os.cpu_count() or 1))
def generate(messages, limit):
    text = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    inputs = tokenizer(text, return_tensors='pt', return_token_type_ids=False)
    if inputs['input_ids'].shape[1] > 12000:
        raise ValueError('Local context too long')
    with torch.inference_mode():
        output = model.generate(**inputs, max_new_tokens=min(limit, 800), do_sample=False)
    answer = tokenizer.decode(output[0][inputs['input_ids'].shape[1]:], skip_special_tokens=True).strip()
    if answer.startswith('<answer>') and answer.endswith('</answer>'):
        answer = answer[len('<answer>'):-len('</answer>')].strip()
    return answer
if args.smoke or args.evaluate:
    import time
    cases = [('测试酒A，酒精度5.2%。', 5.2), ('测试酒B，未提供酒精度。', None)]
    if args.evaluate:
        cases = [(row['input'], row['expected']) for row in json.loads(Path(args.evaluate).read_text())]
    results = []
    for text, expected in cases:
        started = time.monotonic()
        answer = generate([{'role':'system','content':'只输出JSON {"abv":数字或null}。根据给定文字提取酒精度，缺失则null，不猜测。'}, {'role':'user','content':text}], 100)
        try:
            passed = json.loads(answer)['abv'] == expected
        except Exception:
            passed = False
        results.append({'input':text,'output':answer,'passed':passed,'seconds':round(time.monotonic()-started, 2)})
    (root.parent / 'hunyuan-smoke.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print(json.dumps(results, ensure_ascii=False, indent=2))
    raise SystemExit()
class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if self.path != '/v1/chat/completions' or not 0 < size <= 100000:
                raise ValueError('Invalid request')
            body = json.loads(self.rfile.read(size))
            result = generate(body['messages'], int(body.get('max_tokens', 800)))
            payload = json.dumps({'choices':[{'message':{'content':result}}]}).encode()
            self.send_response(200)
        except Exception:
            payload = b'{"error":"Local inference failed"}'
            self.send_response(400)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(payload)
    def log_message(self, *_):
        pass
print('Local Hunyuan listening on loopback', args.port, flush=True)
HTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
