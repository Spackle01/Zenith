'use strict';

// A stand-in for a model provider: an OpenAI-style /chat/completions endpoint on localhost whose answers
// come from a script. The tests use it to play the lead and the subagents, so the harness runs for real
// (prompts, tool loop, swarm, files) without calling a model.
//
//   const mock = await start();
//   mock.brain = (req) => ({ text, calls: [{ name, args }], delay, status, hang, breakStream, finish });
//   req = { model, who: 'lead' | 'm1' | 'm1.w2' | ..., name, sys, messages, step, last, attempt, streamOptions }
//   reply.callGap = ms between tool calls, as a model writing them one after another
//   reply.usage = { prompt_tokens, completion_tokens, ... } is sent as the usage chunk a provider ends its stream with
//     step     how many answers this agent has given in this conversation so far
//     last     the newest tool result or user message (string)
//     attempt  how many times this very request has been sent (retries)

const http = require('node:http');

function start() {
  const log = [];                 // every request: { t, who, model, step, messages, reply }
  const attempts = new Map();
  let inFlight = 0;
  const mock = { brain: () => ({ text: 'ok' }), log, maxInFlight: 0, url: '', close: null };

  const srv = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      let j; try { j = JSON.parse(body); } catch (e) { res.writeHead(400); return res.end(); }
      const sys = (j.messages[0] && j.messages[0].role === 'system' && j.messages[0].content) || '';
      // a team agent says who it is in its brief (its first message; a fork's brief is its last user message)
      const briefOf = () => { for (const x of j.messages) if (x.role === 'user' && typeof x.content === 'string' && x.content.includes('# Who you are\n')) return x.content; return ''; };
      const leadSys = /(^|\n)You are an AI agent powered by Zenith/.test(sys) || /(^|\n)You are the lead of a team/.test(sys) || /Plan mode|Scheduled run, read-only/.test(sys);
      const m = /You are “(.+?)” \((m[\d.w]+)\)/.exec(sys) || (leadSys ? null : /# Who you are\nYou are “(.+?)” \((m[\d.w]+)\)/.exec(briefOf()));
      const who = m ? m[2] : leadSys ? 'lead' : 'other';
      const messages = j.messages.slice(1);
      const step = messages.filter((x) => x.role === 'assistant').length;
      const lastMsg = messages[messages.length - 1] || {};
      const key = who + '|' + j.model + '|' + step + '|' + messages.length;
      const attempt = (attempts.get(key) || 0) + 1;
      attempts.set(key, attempt);
      const r = { model: j.model, who, name: m ? m[1] : '', sys, messages, step, last: typeof lastMsg.content === 'string' ? lastMsg.content : '', attempt, tools: (j.tools || []).map((t) => t.function.name), streamOptions: j.stream_options };
      let reply;
      try { reply = (await mock.brain(r)) || { text: 'ok' }; } catch (e) { reply = { status: 500, message: 'brain error: ' + e.message }; }
      log.push({ t: Date.now(), who, name: r.name, model: j.model, step, attempt, sys, messages, tools: r.tools, streamOptions: r.streamOptions, reply });
      inFlight++; mock.maxInFlight = Math.max(mock.maxInFlight, inFlight);
      const done = () => { inFlight--; };
      res.on('close', done);
      if (reply.delay) await new Promise((ok) => setTimeout(ok, reply.delay));
      if (res.destroyed) return;
      if (reply.hang) return;                                  // never answers; the client has to give up
      if (reply.status) {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: reply.message || 'mock failure ' + reply.status } }));
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (delta, finish) => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish || null }] }) + '\n\n');
      if (reply.reasoning) send({ reasoning_content: reply.reasoning });
      if (reply.breakStream) { send({ reasoning_content: 'thinking…' }); return res.destroy(); }
      if (reply.text) for (let i = 0; i < reply.text.length; i += 40) send({ content: reply.text.slice(i, i + 40) });
      const calls = reply.calls || [];
      for (let index = 0; index < calls.length; index++) {
        if (index && reply.callGap) { await new Promise((ok) => setTimeout(ok, reply.callGap)); if (res.destroyed) return; }   // the model writing the next call
        const c = calls[index], args = typeof c.raw === 'string' ? c.raw : JSON.stringify(c.args || {});
        send({ tool_calls: [{ index, id: 'call_' + log.length + '_' + index, type: 'function', function: { name: c.name, arguments: '' } }] });
        for (let i = 0; i < args.length; i += 60) send({ tool_calls: [{ index, function: { arguments: args.slice(i, i + 60) } }] });
      }
      send({}, reply.finish || ((reply.calls || []).length ? 'tool_calls' : 'stop'));
      if (reply.usage) res.write('data: ' + JSON.stringify({ choices: [], usage: reply.usage }) + '\n\n');   // the last chunk, as providers that report usage send it
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      mock.url = 'http://127.0.0.1:' + srv.address().port + '/chat/completions';
      mock.close = () => new Promise((ok) => { srv.closeAllConnections(); srv.close(() => ok()); });
      mock.reset = () => { log.length = 0; attempts.clear(); mock.maxInFlight = 0; };
      resolve(mock);
    });
  });
}

// Everything an agent was told: the text of all user and tool messages of its newest request.
const heard = (log, who) => {
  const reqs = log.filter((e) => e.who === who);
  const lastReq = reqs[reqs.length - 1];
  return lastReq ? lastReq.messages.filter((m) => m.role === 'user' || m.role === 'tool').map((m) => m.content).join('\n---\n') : '';
};
const first = (log, who) => { const e = log.find((x) => x.who === who); return e ? e.messages[0].content : ''; };

module.exports = { start, heard, first };
