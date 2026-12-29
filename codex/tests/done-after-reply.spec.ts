import assert from 'node:assert/strict'
import { test } from 'node:test'

import { remoteRowDigest } from '../../core/remote/remote-commands'
import type { RemoteCommand } from '../../core/remote/remote-commands'
import { press, wakeAfterSettle } from '../../core/runtime/host-press'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS } from '../../core/view/timing'
import { remoteCommandFixture as fixture } from './remote-commands-fixture'

test('a task closed with Done that holds a later reply is left out of the Done notice and keeps its reply in lastActions', async () => {
  const f = fixture()
  await f.host.update(s => ({
    ...s,
    lastActions: {},
    presence: { ...s.presence, isTurnRunning: true },
    ledger: {
      ...s.ledger,
      closed: [],
      items: [
        {
          id: 'i2',
          kind: 'task',
          label: null,
          from: 'record',
          ask: 'Run the migration on staging',
          options: [],
          rec: null,
          helps: [],
          turn: s.ledger.turn,
          at: 1,
        },
        {
          id: 'i3',
          kind: 'task',
          label: null,
          from: 'record',
          ask: 'Verify staging health',
          options: [],
          rec: null,
          helps: [],
          turn: s.ledger.turn,
          at: 1,
        },
      ],
    },
  }))
  const holds = { ...NO_HOLDS, shownSince: await f.host.now() }
  await press(f.host, { action: 'done', id: 'i2' }, false, holds)
  await press(f.host, { action: 'done', id: 'i3' }, false, holds)
  f.advance(10)
  await press(f.host, { action: 'type', id: 'i2', text: 'It failed, not done' }, false, holds)
  f.advance(f.host.settleWindowMs)
  await wakeAfterSettle(f.host)

  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0]!, /It failed, not done/)

  await f.host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false } }))
  await wakeAfterSettle(f.host)

  assert.equal(f.delivered.length, 2)
  assert.equal(f.delivered[1], 'Done: Verify staging health')
  assert.equal(f.state().lastActions.i2?.action, 'type')
  assert.equal(f.state().lastActions.i2?.reply, 'It failed, not done')
  assert.equal(f.state().lastActions.i3?.action, 'done')
  const view = sessionView(f.state(), await f.host.now(), f.host.settleWindowMs, holds)
  const i2State = view.needsYou.tasks.find(r => r.id === 'i2')?.state
  assert.equal(i2State?.is, 'settled')
  assert.equal(i2State?.is === 'settled' && i2State.reply, 'It failed, not done')
})

test('a reply sent before Done still lets the Done notice go out, and cancelling a held reply after Done still sends Done', async () => {
  const f = fixture()
  await f.host.update(s => ({
    ...s,
    lastActions: {},
    presence: { ...s.presence, isTurnRunning: true },
    ledger: {
      ...s.ledger,
      closed: [],
      items: [
        {
          id: 'i2',
          kind: 'task',
          label: null,
          from: 'record',
          ask: 'Run the migration on staging',
          options: [],
          rec: null,
          helps: [],
          turn: s.ledger.turn,
          at: 1,
        },
        {
          id: 'i3',
          kind: 'task',
          label: null,
          from: 'record',
          ask: 'Verify staging health',
          options: [],
          rec: null,
          helps: [],
          turn: s.ledger.turn,
          at: 1,
        },
      ],
    },
  }))
  const holds = { ...NO_HOLDS, shownSince: await f.host.now() }
  await press(f.host, { action: 'type', id: 'i2', text: 'Starting now' }, false, holds)
  f.advance(f.host.settleWindowMs)
  await wakeAfterSettle(f.host)
  assert.equal(f.delivered.length, 1)

  f.advance(10)
  await press(f.host, { action: 'done', id: 'i2' }, false, holds)
  await press(f.host, { action: 'done', id: 'i3' }, false, holds)
  f.advance(10)
  await press(f.host, { action: 'type', id: 'i3', text: 'Actually wait' }, false, holds)
  await press(f.host, { action: 'undo', id: 'i3' }, false, holds)

  await f.host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false } }))
  f.advance(f.host.settleWindowMs)
  await wakeAfterSettle(f.host)

  assert.equal(f.delivered.length, 2)
  assert.equal(f.delivered[1], 'Done:\n- Run the migration on staging\n- Verify staging health')
  assert.equal(f.state().lastActions.i2?.action, 'done')
  assert.equal(f.state().lastActions.i3?.action, 'done')
})

test('a remote Done command superseded by a later reply stops awaiting a Done notice', async () => {
  const f = fixture()
  await f.host.update(s => ({
    ...s,
    lastActions: {},
    presence: { ...s.presence, isTurnRunning: true },
    ledger: {
      ...s.ledger,
      closed: [],
      items: [
        {
          id: 'i2',
          kind: 'task',
          label: null,
          from: 'record',
          ask: 'Run the migration on staging',
          options: [],
          rec: null,
          helps: [],
          turn: s.ledger.turn,
          at: 1,
        },
      ],
    },
  }))
  const holds = { ...NO_HOLDS, shownSince: await f.host.now() }
  const command: RemoteCommand = {
    ...f.command(),
    expected: await remoteRowDigest(f.state(), 'i2'),
    press: { action: 'done', id: 'i2' },
  }
  await f.run(command)
  assert.equal((await f.receipt(command.id))?.pendingDelivery, true)

  f.advance(10)
  await press(f.host, { action: 'type', id: 'i2', text: 'It failed, not done' }, false, holds)
  f.advance(f.host.settleWindowMs)
  await wakeAfterSettle(f.host)
  await f.host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false } }))
  await wakeAfterSettle(f.host)

  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0]!, /It failed, not done/)
  assert.equal(f.state().lastActions.i2?.action, 'type')
  assert.equal((await f.receipt(command.id))?.pendingDelivery, false)
})
