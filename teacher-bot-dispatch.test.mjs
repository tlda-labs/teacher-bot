import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createTeacherBot } from './teacher-bot.mjs';
import { createTransportFixture } from '@tlda/bot';

const turn = () => new Promise(resolve => setImmediate(resolve));

async function login(socket, id = 'fleet:teacher-test') {
  await turn();
  const request = socket.sent.find(message => message.type === 'login');
  assert.ok(request, 'bot should send login');
  socket.reply(request, { ok: true, agent: { id, friendly_name: 'teacher' } });
  await turn();
  const subscription = socket.sent.find(message => message.type === 'subscribe-filter');
  assert.ok(subscription, 'bot should subscribe to its addressed chat');
  socket.reply(subscription, { ok: true });
  await turn();
}

function chat(socket, text) {
  socket.event({ event: 'fleet-event', data: {
    type: 'chat',
    from_id: 'fleet:requester',
    to_id: 'fleet:teacher-test',
    text,
  } });
}

function replies(socket) {
  return socket.sent
    .filter(message => message.type === 'chat')
    .map(message => message.message);
}

test('teacher dispatches registry help, teach, aliases, status, and cancel without running drills', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'teacher-bot-dispatch-'));
  const transport = createTransportFixture();
  const enqueued = [];
  let resolvedSubject = null;
  const bot = createTeacherBot({
    fleetId: 'fleet:teacher-test',
    pidFile: join(directory, 'teacher.pid'),
    idFile: join(directory, 'teacher.id'),
    server: 'http://teacher.test',
    WebSocketClass: transport.WebSocketClass,
    reconnectInitialMs: 1,
    reconnectMaxMs: 1,
    resolveSubject: async ref => {
      resolvedSubject = ref;
      return { id: 'fleet:subject', live: true };
    },
    enqueue: job => {
      enqueued.push(job);
      return enqueued.length - 1;
    },
  }).start();
  t.after(() => bot.stop());

  const socket = transport.sockets[0];
  await login(socket);

  chat(socket, 'help');
  await turn();
  assert.match(replies(socket).at(-1), /Available commands:/);
  assert.match(replies(socket).at(-1), /`teach <agent> \[with\] <course-or-drill>\.\.\.`/);

  const beforeTeachReplies = replies(socket).length;
  chat(socket, 'teach buttons with manners/hold');
  await turn();
  assert.equal(resolvedSubject, 'buttons');
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].requester, 'fleet:requester');
  assert.equal(enqueued[0].agentName, 'buttons');
  assert.equal(enqueued[0].subjectId, 'fleet:subject');
  assert.equal(enqueued[0].entry.id, 'manners/hold');
  assert.equal(replies(socket).length, beforeTeachReplies, 'single drill enqueue should not emit a preflight reply');

  chat(socket, 'list');
  await turn();
  assert.match(replies(socket).at(-1), /Courses & drills \(30\):/);
  assert.match(replies(socket).at(-1), /\*\*manners\/\*\*/);

  chat(socket, 'queue');
  await turn();
  assert.match(replies(socket).at(-1), /idle — no drill running/);

  chat(socket, 'cancel');
  await turn();
  assert.equal(replies(socket).at(-1), 'Nothing running to cancel.');
});
