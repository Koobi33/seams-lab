# Summarize a goose --output-format json run: tool calls, tool results (isError), final text.
import json, sys
raw = open(sys.argv[1]).read(); d = json.loads(raw[raw.index('{'):])
for m in d['messages']:
    for c in m['content']:
        t = c.get('type')
        if t == 'toolRequest':
            tc = c.get('toolCall', {}); v = tc.get('value', tc)
            print('CALL', json.dumps(v)[:200])
        elif t == 'toolResponse':
            print('RESULT', json.dumps(c.get('toolResult', c))[:300])
        elif t == 'text' and m['role'] == 'assistant':
            print('TEXT', c['text'][:300])
