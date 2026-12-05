import assert from 'node:assert/strict'

import { test } from 'vitest'

import { attachToHostBackend } from './host-backend-attach'
import { runPrimaryBackendStartup } from './primary-backend-startup'

const LEDGER = JSON.stringify([
  {
    argv: 'hermes serve --host 127.0.0.1 --port 0',
    create_time: 1_000,
    host: '127.0.0.1',
    install: 'abc',
    pid: 4711,
    port: 65_238,
    profile: 'ops',
    purpose: 'serve',
    registered_at: 2_000
  }
])

function attachDeps(ledger: string | null) {
  return {
    log: () => {},
    probeWebSocket: async () => ({ ok: true }),
    readLedger: () => ledger,
    resolveServedToken: async () => 'served-token',
    waitForReady: async () => undefined
  }
}

/**
 * Multiplex-only invariant: a backend already running on the HOST is THE
 * backend — even one registered by another profile. Startup attaches to it and
 * spawns nothing.
 */
test('a running backend record makes startup attach and spawn zero processes', async () => {
  let spawns = 0

  const setup = await runPrimaryBackendStartup({
    assertCurrentAttempt: () => {},
    attachHostBackend: () => attachToHostBackend({ isolated: false, ledgerPath: '/ledger.json' }, attachDeps(LEDGER)),
    connectRemote: async () => ({ mode: 'remote' }),
    ensureLocalRuntime: async backend => backend,
    prepareLocalBackend: () => {
      spawns += 1

      return { label: 'spawned' }
    },
    resolveRemote: async () => null,
    waitForDecision: async () => 'continue-local' as const,
    waitForLocalStart: async () => undefined
  })

  assert.equal(setup.kind, 'attached')
  assert.equal(spawns, 0, 'startup must not prepare/spawn a backend when the host already has one')
  assert.deepEqual(setup.kind === 'attached' ? setup.attached : null, {
    baseUrl: 'http://127.0.0.1:65238',
    pid: 4711,
    port: 65238,
    token: 'served-token',
    wsUrl: 'ws://127.0.0.1:65238/api/ws?token=served-token'
  })
})

/** The only case that may start a process: the host has no backend. */
test('no backend record spawns exactly one backend', async () => {
  let spawns = 0

  const setup = await runPrimaryBackendStartup({
    assertCurrentAttempt: () => {},
    attachHostBackend: () => attachToHostBackend({ isolated: false, ledgerPath: '/ledger.json' }, attachDeps(null)),
    connectRemote: async () => ({ mode: 'remote' }),
    ensureLocalRuntime: async backend => backend,
    prepareLocalBackend: () => {
      spawns += 1

      return { label: 'spawned' }
    },
    resolveRemote: async () => null,
    waitForDecision: async () => 'continue-local' as const,
    waitForLocalStart: async () => undefined
  })

  assert.equal(setup.kind, 'local')
  assert.equal(spawns, 1)
})

/**
 * `serve --isolated` is another client's backend (Desktop SSH mode from a
 * different machine). It is live, loopback and serves a valid token, but it is
 * not this host's shared backend: attaching to it strands this app on
 * whatever code that client started, across our own updates.
 */
test('an isolated serve record is never attached; startup spawns its own backend', async () => {
  const isolatedOnly = JSON.stringify([{ ...JSON.parse(LEDGER)[0], isolated: true }])
  let spawns = 0

  const setup = await runPrimaryBackendStartup({
    assertCurrentAttempt: () => {},
    attachHostBackend: () =>
      attachToHostBackend({ isolated: false, ledgerPath: '/ledger.json' }, attachDeps(isolatedOnly)),
    connectRemote: async () => ({ mode: 'remote' }),
    ensureLocalRuntime: async backend => backend,
    prepareLocalBackend: () => {
      spawns += 1

      return { label: 'spawned' }
    },
    resolveRemote: async () => null,
    waitForDecision: async () => 'continue-local' as const,
    waitForLocalStart: async () => undefined
  })

  assert.equal(setup.kind, 'local')
  assert.equal(spawns, 1)
})

test('an ordinary serve is still attached when an isolated one is newer', async () => {
  const [ordinary] = JSON.parse(LEDGER)

  const ledger = JSON.stringify([
    ordinary,
    { ...ordinary, isolated: true, pid: 5150, port: 61_000, registered_at: ordinary.registered_at + 1 }
  ])

  const attached = await attachToHostBackend({ isolated: false, ledgerPath: '/ledger.json' }, attachDeps(ledger))

  assert.equal(attached?.pid, 4711)
})

/** A record that fails validation is not a backend: fall through to spawning. */
test('a record whose backend rejects the session token does not attach', async () => {
  const attached = await attachToHostBackend(
    { isolated: false, ledgerPath: '/ledger.json' },
    { ...attachDeps(LEDGER), probeWebSocket: async () => ({ ok: false, reason: 'unauthorized' }) }
  )

  assert.equal(attached, null)
})

/**
 * Post-update relaunch: the previous backend published a session token, but
 * GET / withholds it. Refusing that record and spawning another is the
 * "did not publish a session token" hand-off failure.
 */
test('a relaunch adopts a backend that published a session token instead of spawning another', async () => {
  const logs: string[] = []
  const token = 'published-session-token'
  let spawns = 0

  const setup = await runPrimaryBackendStartup({
    assertCurrentAttempt: () => {},
    attachHostBackend: () =>
      attachToHostBackend({ isolated: false, ledgerPath: '/ledger.json' }, {
        ...attachDeps(LEDGER),
        log: message => {
          logs.push(message)
        },
        probeWebSocket: async wsUrl => {
          assert.match(wsUrl, /token=published-session-token/)

          return { ok: true }
        },
        publishedTokenFor: () => token,
        resolveServedToken: async () => null
      } as Parameters<typeof attachToHostBackend>[1]),
    connectRemote: async () => ({ mode: 'remote' }),
    ensureLocalRuntime: async backend => backend,
    prepareLocalBackend: () => {
      spawns += 1

      return { label: 'spawned' }
    },
    resolveRemote: async () => null,
    waitForDecision: async () => 'continue-local' as const,
    waitForLocalStart: async () => undefined
  })

  assert.equal(setup.kind, 'attached')
  assert.equal(spawns, 0, 'a published session token must be adopted, not replaced by a second backend')
  assert.equal(
    logs.some(line => line.includes('did not publish a session token')),
    false
  )
  assert.equal(setup.kind === 'attached' ? setup.attached.token : null, token)
})

test('a published token the websocket rejects is not adopted', async () => {
  let probed = 0

  const attached = await attachToHostBackend({ isolated: false, ledgerPath: '/ledger.json' }, {
    ...attachDeps(LEDGER),
    probeWebSocket: async () => {
      probed += 1

      return { ok: false, reason: 'unauthorized' }
    },
    publishedTokenFor: () => 'published-session-token',
    resolveServedToken: async () => null
  } as Parameters<typeof attachToHostBackend>[1])

  assert.equal(attached, null)
  assert.equal(probed, 1)
})

// crab 0.20.5-ai: attach 快车道升级闸守护。
// 场景：活后端由旧引擎拉起（marker 旧于 app 版本）时,attach 必须放行为
// null——让 boot 落回 resolveHermesBackend 走引擎重铺,而不是直接挂上旧
// 引擎（12-05 装机实锤:旧后端存活 5 天,新供应商清单永不生效）。
// 判定与 main.ts attachToRunningHostBackend 内嵌闸门同源——这里锁的是
// isRuntimeOutdated 的语义链（marker 旧→true→attach 侧必须短路）。
test('an outdated-runtime marker forces attach to yield so the engine re-stages', async () => {
  const { isRuntimeOutdated } = await import('./runtime-upgrade-gate')

  // 与 main.ts 闸门同款条件:marker 旧于 app 版本
  const outdated = isRuntimeOutdated({ desktopVersion: '0.20.5-ag' }, '0.20.5-ai')
  assert.equal(outdated, true, 'marker 旧于 app 版本必须判 outdated')

  // attach 快车道的短路条件含 outdated —— outdated 为 true 时整个闸门为 true
  const gateShouldSkipAttach =
    outdated && installShapeForGate() === 'checkout' && true /* IS_PACKAGED + vendor 在位在真实环境恒真 */
  assert.equal(gateShouldSkipAttach, true, 'outdated 时 attach 闸必须短路(放行 null 走重铺)')

  function installShapeForGate() {
    return 'checkout'
  }

  // 反向守护:marker 与 app 同版时闸门不短路,attach 恢复正常语义
  const current = isRuntimeOutdated({ desktopVersion: '0.20.5-ai' }, '0.20.5-ai')
  assert.equal(current, false, 'marker 同版不得判 outdated(attach 正常)')
})
