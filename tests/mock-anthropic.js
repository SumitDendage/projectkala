// Stand-in for the Anthropic Messages API (streaming), to test the consultant offline.
// The last user message decides: "REFUSE" → refusal, "BADKEY" → 401, "NOPLACES" → answer without the
// places block, "PLAN" → a two-day plan ending with a trip block; otherwise a streamed answer that ends with a places block. Requests are logged to
// $MOCK_LOG (optional). Listens on :9911.
const http = require('http');
const fs = require('fs');
const LOG = process.env.MOCK_LOG || '';
http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    const json = JSON.parse(body || '{}');
    if (LOG) fs.appendFileSync(LOG, JSON.stringify({ path: req.url, beta: req.headers['anthropic-beta'] || null, body: json }) + '\n');
    const last = (json.messages || []).slice(-1)[0] || {};
    const text = typeof last.content === 'string' ? last.content : '';
    if (text.includes('BADKEY')) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    ev('message_start', { message: { id: 'msg_test', type: 'message', role: 'assistant', model: json.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 50, output_tokens: 0 } } });
    const refuse = text.includes('REFUSE');
    const places = '\n\n```places\n[{"name": "Vattavada", "state": "Kerala", "lat": 10.18, "lon": 77.25, "wiki": "Vattavada"}, {"name": "Munnar", "state": "Kerala", "lat": 10.0889, "lon": 77.0595, "wiki": "Munnar"}, {"name": "Paris", "state": "France", "lat": 48.85, "lon": 2.35, "wiki": "Paris"}]\n```';
    const trip = '\n\n```trip\n' + JSON.stringify({ title: '2 days around Munnar', summary: 'Tea hills, a garlic village and a sunrise viewpoint.', days: [
      { title: 'Munnar and the tea hills', stops: [{ name: 'Munnar', state: 'Kerala', lat: 10.0889, lon: 77.0595, wiki: 'Munnar', note: 'Walk the tea estates in the morning.' }, { name: 'Anamudi', state: 'Kerala', lat: 10.17, lon: 77.06, wiki: 'Anamudi', note: 'Highest peak in South India; see it from Eravikulam.' }] },
      { title: 'Top Station and Vattavada', stops: [{ name: 'Top Station', state: 'Kerala', lat: 10.1206, lon: 77.2427, wiki: 'Top Station', note: 'Sunrise over the Tamil Nadu plains.' }, { name: 'Vattavada', state: 'Kerala', lat: 10.18, lon: 77.25, wiki: 'Vattavada', note: 'Terraced garlic and strawberry farms.' }, { name: 'Paris', state: 'France', lat: 48.85, lon: 2.35, wiki: 'Paris', note: 'Not in India: must be dropped.' }] }
    ] }) + '\n```';
    const plan = '**Day 1: Munnar and the tea hills.** Walk the estates, then see Anamudi from Eravikulam.\n\n**Day 2: Top Station and Vattavada.** Sunrise at Top Station, then the garlic terraces of Vattavada.';
    const answer = refuse ? '' : text.includes('PLAN') ? plan + trip : 'Try **Vattavada** in Idukki, Kerala: terraced farms at about 1,500 m, where garlic and strawberries grow on steep slopes far from the Munnar crowds. Best months: September to March. Getting there: drive about 45 km from Munnar via Top Station. Budget: about 2,500 to 4,000 rupees a day for a homestay, food and a local jeep.' + (text.includes('NOPLACES') ? '' : places);
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    let i = 0;
    const tick = () => {
      if (i < answer.length) { ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: answer.slice(i, i + 12) } }); i += 12; return setTimeout(tick, 8); }
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: refuse ? 'refusal' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 30 } });
      ev('message_stop', {});
      res.end();
    };
    tick();
  });
}).listen(9911, '127.0.0.1', () => console.log('mock Anthropic on 9911'));
