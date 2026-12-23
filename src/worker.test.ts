import { afterEach, assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import {
  admitOrchestraCall,
  ANSWER_BUDGET_BYTES,
  byteSize,
  CONTRACT_VERSION,
  shapeOrchestraResult
} from '../worker/orchestra-gateway.mjs'
import { createRemoteTargets } from '../worker/remote-targets.mjs'
import {
  computeNotificationDiff,
  NOTIFIED_STORAGE_KEY
} from './model/notifications.ts'
import {
  DEFAULT_LEFT_WIDTH,
  DEFAULT_RIGHT_WIDTH,
  hideRunForHost,
  PREFERENCES_STORAGE_KEY,
  restoreRunForHost
} from './model/preferences.ts'
import {
  collectAttentionQueue,
  resolveCrossHostWorkspaceId,
  resolveWorkspaceAnchor
} from './model/workspace.ts'
import * as workerModule from './worker.ts'

afterEach(() => {
  workerModule.__setWorkerDepsForTest(null)
})

function makeSampleFixture() {
  const runs = [
    {
      id: 'run_billing',
      objective: 'Ship billing v2',
      coordinator_handle: 'term_coord_1',
      legacy: 0,
      created_at: '2026-12-23T10:00:00Z',
      updated_at: '2026-12-23T12:00:00Z'
    },
    {
      id: 'run_auth',
      objective: 'Migrate auth tokens',
      coordinator_handle: 'term_coord_2',
      legacy: 0,
      created_at: '2026-12-23T09:00:00Z',
      updated_at: '2026-12-23T11:55:00Z'
    }
  ]

  const tasksByRun: Record<string, unknown[]> = {
    run_billing: [
      {
        id: 't_done',
        run_id: 'run_billing',
        task_title: 'Design invoice schema v2',
        display_name: null,
        spec: 'Lock migration SQL',
        status: 'completed',
        deps: [],
        result: 'Locked',
        assignee_handle: null,
        dispatch_id: null
      },
      {
        id: 't_work',
        run_id: 'run_billing',
        task_title: 'Implement proration engine',
        display_name: null,
        spec: 'Fix leap year boundary',
        status: 'dispatched',
        deps: ['t_done'],
        result: null,
        assignee_handle: 'term_8e96a0',
        dispatch_id: 'ctx_work_1'
      },
      {
        id: 't_gate',
        run_id: 'run_billing',
        task_title: 'Migrate invoice records',
        display_name: null,
        spec: 'Backfill legacy rows',
        status: 'blocked',
        deps: ['t_done'],
        result: null,
        assignee_handle: 'term_gate_1',
        dispatch_id: 'ctx_gate_1'
      },
      {
        id: 't_ready',
        run_id: 'run_billing',
        task_title: 'Write rollout runbook',
        display_name: null,
        spec: 'Document cutover steps',
        status: 'ready',
        deps: ['t_done'],
        result: null,
        assignee_handle: null,
        dispatch_id: null
      }
    ],
    run_auth: [
      {
        id: 't_fail',
        run_id: 'run_auth',
        task_title: 'Rotate mobile SDK keys',
        display_name: null,
        spec: 'Verify iOS keychain migration',
        status: 'failed',
        deps: [],
        result: 'errSecInteractionNotAllowed on iOS 16',
        assignee_handle: 'term_fail_1',
        dispatch_id: 'ctx_fail_1'
      }
    ]
  }

  const gatesByRun: Record<string, unknown[]> = {
    run_billing: [
      {
        id: 'gate_01',
        run_id: 'run_billing',
        task_id: 't_gate',
        question: 'Backfill legacy 2024 invoices in-place or via shadow table?',
        options: ['Shadow table + cutover', 'In-place batched backfill'],
        status: 'pending',
        resolution: null
      }
    ],
    run_auth: []
  }

  const workersByRun: Record<string, unknown[]> = {
    run_billing: [
      {
        dispatchId: 'ctx_work_1',
        taskId: 't_work',
        runId: 'run_billing',
        workerState: 'running',
        dispatchStatus: 'dispatched',
        agentTerminalHandle: 'term_8e96a0',
        terminalState: 'running',
        workspaceId: 'ws_billing',
        workspacePath: '/repos/billing-service',
        projection: {
          provider: { id: 'worker', model: 'sonnet-4' },
          host: { kind: 'local', id: 'local' },
          stage: { activity: 'working', detail: '21/24 specs passing' },
          liveness: { verdict: 'live' },
          outcome: 'running'
        }
      }
    ],
    run_auth: [
      {
        dispatchId: 'ctx_fail_1',
        taskId: 't_fail',
        runId: 'run_auth',
        workerState: 'failed',
        dispatchStatus: 'failed',
        agentTerminalHandle: 'term_fail_1',
        terminalState: 'exited',
        workspaceId: 'runtime:dev::/repos/auth-sdk',
        workspacePath: '/repos/auth-sdk',
        projection: {
          provider: { id: 'worker', model: 'sonnet-4' },
          host: { kind: 'remote', id: 'dev' },
          stage: { activity: 'failed', detail: 'iOS keychain error' },
          liveness: { verdict: 'exited' },
          outcome: 'failure'
        }
      }
    ]
  }

  return { runs, tasksByRun, gatesByRun, workersByRun }
}

function hasErrorCode(code: string) {
  return (err: unknown): boolean =>
    typeof err === 'object' && err !== null && (err as { code?: string }).code === code
}

describe('gateway security, preflight & IPC budget', () => {
  test('admitOrchestraCall enforces method allowlist, target pinning, and durable requestId', () => {
    assert.throws(
      () => admitOrchestraCall({ method: 'terminal.sendText', params: { text: 'rm -rf' } }),
      hasErrorCode('not_permitted')
    )
    assert.throws(
      () =>
        admitOrchestraCall({
          method: 'orchestration.runList',
          target: { kind: 'environment', id: 'https://evil.example/rpc' }
        }),
      hasErrorCode('invalid_params')
    )
    assert.throws(
      () =>
        admitOrchestraCall({
          method: 'orchestration.runList',
          target: { kind: 'local', id: 'local' }
        }),
      hasErrorCode('invalid_params')
    )
    assert.throws(
      () =>
        admitOrchestraCall({
          method: 'orchestration.gateResolve',
          params: { id: 'g1', resolution: 'ok' }
        }),
      hasErrorCode('invalid_params')
    )

    // Dry-run dispatch is treated as a read
    const dry = admitOrchestraCall({
      method: 'orchestration.dispatch',
      params: { task: 't1', dryRun: true }
    })
    assert.equal(dry.write, false)

    // Confirmed write carries rebuilt envelope
    const write = admitOrchestraCall({
      method: 'orchestration.gateResolve',
      params: { id: 'g1', resolution: 'ok' },
      orchestration: { contractVersion: CONTRACT_VERSION, requestId: 'req_12345678' }
    })
    assert.equal(write.write, true)
    assert.equal(write.envelope.orchestrationRequestId, 'req_12345678')
  })

  test('shapeOrchestraResult keeps huge multi-run, task, gate, worker, and output payloads strictly under 240 KiB', () => {
    const hugeRuns = Array.from({ length: 450 }, (_, i) => ({
      id: `run_${i}`,
      objective: `Objective ${i} ${'x'.repeat(2500)}`,
      coordinator_handle: 'term_1',
      legacy: 0,
      created_at: '2026-12-23T00:00:00Z',
      updated_at: '2026-12-23T00:00:00Z'
    }))
    const shapedRuns = shapeOrchestraResult('orchestration.runList', { runs: hugeRuns }) as {
      runs: unknown[]
    }
    assert.ok(byteSize({ ok: true, result: shapedRuns }) < ANSWER_BUDGET_BYTES)
    assert.ok(shapedRuns.runs.length > 0)

    const hugeTasks = Array.from({ length: 400 }, (_, i) => ({
      id: `task_${i}`,
      run_id: 'run_1',
      task_title: `Task ${i}`,
      spec: 'S'.repeat(3500),
      status: 'pending',
      deps: [],
      result: 'R'.repeat(3500)
    }))
    const shapedTasks = shapeOrchestraResult('orchestration.taskList', {
      runId: 'run_1',
      tasks: hugeTasks,
      count: 400
    }) as { tasks: unknown[]; count: number }
    assert.ok(byteSize({ ok: true, result: shapedTasks }) < ANSWER_BUDGET_BYTES)
    assert.equal(shapedTasks.count, 400)

    const hugeOutput = {
      dispatchId: 'ctx_1',
      source: 'terminal',
      terminal: {
        tail: Array.from({ length: 3000 }, (_, i) => `[line ${i}] ${'A'.repeat(200)}`),
        truncated: false
      }
    }
    const shapedOut = shapeOrchestraResult('orchestration.workerRead', hugeOutput)
    assert.ok(byteSize({ ok: true, result: shapedOut }) < ANSWER_BUDGET_BYTES)
  })

  test('preflight is strictly scoped per panel and host, one-shot, and never leaks remote credentials', async () => {
    let runtimeId = 'rt_local_1'
    const sentCalls: string[] = []
    const fakeRemote = createRemoteTargets({
      load: () => ({
        listEnvironments: () => [
          {
            id: 'prod-gpu-01',
            name: 'Prod GPU 01',
            lastUsedAt: 1700000000000,
            connectionDependency: 'ssh-tunnel',
            endpoints: [
              {
                id: 'ep_1',
                endpoint: 'wss://secret.internal:9443',
                deviceToken: 'secret-device-token',
                publicKeyB64: 'secret-host-key-b64'
              }
            ]
          }
        ],
        pairedRuntimeConnectionFromOffer: (offer: Record<string, unknown>) => ({
          offerEndpoint: offer.endpoint
        }),
        sendRemoteRuntimeRequest: async (_conn: unknown, method: string) => {
          sentCalls.push(`remote:${method}`)
          if (method === 'status.get') {
            return {
              ok: true,
              result: { capabilities: ['orchestration'] },
              _meta: { runtimeId: 'rt_remote_1' }
            }
          }
          return {
            ok: true,
            result: { resolved: true },
            _meta: { runtimeId: 'rt_remote_1' }
          }
        }
      })
    })

    workerModule.__setWorkerDepsForTest({
      locate: async () => ({
        userDataPath: '/tmp/fake-orca-profile',
        metadata: { runtimeId, pid: 100, endpoint: '/tmp/orca.sock', authToken: 'tok_secret' }
      }),
      request: async (_meta, { method }) => {
        sentCalls.push(`local:${method}`)
        if (method === 'status.get') {
          return { ok: true, result: { capabilities: ['orchestration'] } }
        }
        return { ok: true, result: { applied: true } }
      },
      remote: fakeRemote,
      disablePolling: true
    })

    const worker = await mountWorker(workerModule)

    // Targets listing strips all endpoints, device tokens, and public keys
    const targetsRes = (await worker.request('orchestra.targets')) as {
      targets: Record<string, unknown>[]
    }
    assert.equal(targetsRes.targets.length, 2)
    assert.equal(targetsRes.targets[1].id, 'prod-gpu-01')
    assert.equal(targetsRes.targets[1].name, 'Prod GPU 01')
    assert.equal(targetsRes.targets[1].requiresTunnel, true)
    assert.equal('deviceToken' in targetsRes.targets[1], false)
    assert.equal('endpoint' in targetsRes.targets[1], false)
    assert.equal('publicKeyB64' in targetsRes.targets[1], false)
    assert.equal(JSON.stringify(targetsRes).includes('secret-device-token'), false)

    // Write without prior status.get preflight is refused before touching runtime
    await assert.rejects(
      () =>
        worker.request(
          'orchestra.call',
          {
            method: 'orchestration.gateResolve',
            params: { id: 'gate_01', resolution: 'shadow' },
            orchestration: { contractVersion: 1, requestId: 'req_preflight_1' }
          },
          { panel: 'orchestra' }
        ),
      (err: unknown) => hasErrorCode('unavailable')(err)
    )

    // Local preflight authorizes local write once, NOT remote write
    await worker.request(
      'orchestra.call',
      { method: 'status.get', target: { kind: 'local' } },
      { panel: 'orchestra' }
    )
    await assert.rejects(
      () =>
        worker.request(
          'orchestra.call',
          {
            method: 'orchestration.gateResolve',
            params: { id: 'gate_01', resolution: 'shadow' },
            target: { kind: 'environment', id: 'prod-gpu-01' },
            orchestration: { contractVersion: 1, requestId: 'req_cross_host_1' }
          },
          { panel: 'orchestra' }
        ),
      (err: unknown) => hasErrorCode('unavailable')(err)
    )

    // Local write succeeds after local preflight, then second write without fresh preflight fails
    const okWrite = (await worker.request(
      'orchestra.call',
      {
        method: 'orchestration.gateResolve',
        params: { id: 'gate_01', resolution: 'shadow' },
        target: { kind: 'local' },
        orchestration: { contractVersion: 1, requestId: 'req_local_ok_1' }
      },
      { panel: 'orchestra' }
    )) as { ok: boolean }
    assert.equal(okWrite.ok, true)

    await assert.rejects(
      () =>
        worker.request(
          'orchestra.call',
          {
            method: 'orchestration.gateResolve',
            params: { id: 'gate_01', resolution: 'shadow' },
            target: { kind: 'local' },
            orchestration: { contractVersion: 1, requestId: 'req_reuse_denied' }
          },
          { panel: 'orchestra' }
        ),
      (err: unknown) => hasErrorCode('unavailable')(err)
    )

    // Remote preflight + remote write succeeds via E2EE client
    await worker.request(
      'orchestra.call',
      { method: 'status.get', target: { kind: 'environment', id: 'prod-gpu-01' } },
      { panel: 'orchestra' }
    )
    const remoteWrite = (await worker.request(
      'orchestra.call',
      {
        method: 'orchestration.gateResolve',
        params: { id: 'gate_01', resolution: 'shadow' },
        target: { kind: 'environment', id: 'prod-gpu-01' },
        orchestration: { contractVersion: 1, requestId: 'req_remote_ok_1' }
      },
      { panel: 'orchestra' }
    )) as { ok: boolean }
    assert.equal(remoteWrite.ok, true)
    assert.ok(sentCalls.includes('remote:orchestration.gateResolve'))
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })
})

describe('per-host hidden runs, preferences, anchoring, notifications & nextAttention', () => {
  test('persists per-host hidden runs and UI layout preferences in storage:own', async () => {
    workerModule.__setWorkerDepsForTest({
      locate: async () => null,
      remote: null,
      disablePolling: true
    })
    const host = mockHost({
      settings: { defaultOrientation: 'horizontal', pollIntervalSec: 5, notifyOnAttention: true }
    })
    const worker = await mountWorker(workerModule, { host })

    const init = (await worker.request('orchestra.preferences.get')) as {
      preferences: { orientation: string; leftWidth: number; rightWidth: number }
    }
    assert.equal(init.preferences.orientation, 'horizontal')
    assert.equal(init.preferences.leftWidth, DEFAULT_LEFT_WIDTH)
    assert.equal(init.preferences.rightWidth, DEFAULT_RIGHT_WIDTH)

    await worker.request('orchestra.runs.hide', { hostKey: 'local', runId: 'run_1' })
    await worker.request('orchestra.runs.hide', {
      hostKey: 'environment:prod-gpu-01',
      runId: 'run_99'
    })
    await worker.request('orchestra.preferences.set', {
      leftWidth: 240,
      rightWidth: 420,
      leftHidden: true,
      orientation: 'vertical'
    })

    const stored = host.data().storage[PREFERENCES_STORAGE_KEY] as {
      hiddenRunsByHost: Record<string, string[]>
      leftWidth: number
      rightWidth: number
      leftHidden: boolean
      orientation: string
    }
    assert.deepEqual(stored.hiddenRunsByHost.local, ['run_1'])
    assert.deepEqual(stored.hiddenRunsByHost['environment:prod-gpu-01'], ['run_99'])
    assert.equal(stored.leftWidth, 240)
    assert.equal(stored.rightWidth, 420)
    assert.equal(stored.leftHidden, true)
    assert.equal(stored.orientation, 'vertical')

    await worker.request('orchestra.runs.restore', { hostKey: 'local', runId: 'run_1' })
    const afterRestore = host.data().storage[PREFERENCES_STORAGE_KEY] as {
      hiddenRunsByHost: Record<string, string[]>
    }
    assert.equal(afterRestore.hiddenRunsByHost.local, undefined)
    assert.deepEqual(afterRestore.hiddenRunsByHost['environment:prod-gpu-01'], ['run_99'])

    // Pure helpers also preserve immutability
    const p1 = hideRunForHost(
      {
        hiddenRunsByHost: {},
        leftWidth: 204,
        rightWidth: 348,
        leftHidden: false,
        rightHidden: false,
        orientation: 'vertical',
        minimapVisible: true,
        coordinatorOverrides: {}
      },
      'local',
      'run_x'
    )
    const p2 = restoreRunForHost(p1, 'local', 'run_x')
    assert.deepEqual(p2.hiddenRunsByHost, {})
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('resolves cross-host workspaces, auto-anchors current workspace, focuses target, and cycles nextAttention', async () => {
    const fixture = makeSampleFixture()
    const workspaces = [
      { id: 'ws_billing', kind: 'worktree', name: 'billing-service', path: '/repos/billing-service', branch: 'feat/v2', hostId: 'local' },
      { id: 'runtime:dev::/repos/auth-sdk', kind: 'worktree', name: 'auth-sdk', path: '/repos/auth-sdk', branch: 'main', hostId: 'runtime:dev' }
    ]

    assert.equal(
      resolveCrossHostWorkspaceId({ workspacePath: '/repos/auth-sdk/packages/ios' }, workspaces),
      'runtime:dev::/repos/auth-sdk'
    )
    assert.equal(
      resolveCrossHostWorkspaceId({ workspaceId: 'ssh:box::/repos/billing-service' }, workspaces),
      'ws_billing'
    )

    workerModule.__setWorkerDepsForTest({
      locate: async () => ({
        userDataPath: '/tmp/fake-profile',
        metadata: { runtimeId: 'rt_1', pid: 42, endpoint: '/tmp/orca.sock', authToken: 'tok' }
      }),
      request: async (_meta, { method, params }) => {
        const p = (params ?? {}) as { run?: string }
        if (method === 'orchestration.runList') return { ok: true, result: { runs: fixture.runs } }
        if (method === 'orchestration.taskList') {
          return { ok: true, result: { runId: p.run, tasks: fixture.tasksByRun[p.run ?? ''] ?? [] } }
        }
        if (method === 'orchestration.gateList') {
          return { ok: true, result: { runId: p.run, gates: fixture.gatesByRun[p.run ?? ''] ?? [] } }
        }
        if (method === 'orchestration.workerList') {
          return { ok: true, result: { workers: fixture.workersByRun[p.run ?? ''] ?? [] } }
        }
        return { ok: true, result: {} }
      },
      remote: null,
      disablePolling: true
    })

    const host = mockHost({
      results: {
        'workspace.readContext': {
          workspaceId: 'ws_billing',
          branch: 'feat/v2',
          displayName: 'billing-service',
          terminals: [{ id: 'term_8e96a0', title: 'sonnet-4' }]
        },
        'workspace.list': { workspaces, truncated: false },
        'terminal.focus': { focused: true },
        'workspace.open': { opened: true }
      }
    })
    const worker = await mountWorker(workerModule, { host })

    // Trigger refresh -> populates anchor, status bar, attention queue, and primes notifications (0 emitted on prime!)
    await worker.command('orchestra.refresh')
    assert.equal(host.callsOf('notifications.show').length, 0)
    assert.ok(host.callsOf('statusBar.update').length >= 1)

    const anchorRes = (await worker.request('orchestra.anchor.get')) as {
      anchor: { runId: string; taskId: string; terminalId?: string } | null
    }
    assert.ok(anchorRes.anchor)
    assert.equal(anchorRes.anchor?.runId, 'run_billing')
    assert.equal(anchorRes.anchor?.taskId, 't_work')
    assert.equal(anchorRes.anchor?.terminalId, 'term_8e96a0')

    // Focus target uses terminal.focus first, then workspace.open fallback
    const focusRes = (await worker.request('orchestra.focusTarget', {
      workspacePath: '/repos/billing-service',
      terminalId: 'term_8e96a0'
    })) as { focused: boolean; method: string }
    assert.equal(focusRes.focused, true)
    assert.equal(focusRes.method, 'terminal.focus')

    const focusWsRes = (await worker.request('orchestra.focusTarget', {
      workspacePath: '/repos/auth-sdk/sub'
    })) as { focused: boolean; method: string; workspaceId: string }
    assert.equal(focusWsRes.focused, true)
    assert.equal(focusWsRes.method, 'workspace.open')
    assert.equal(focusWsRes.workspaceId, 'runtime:dev::/repos/auth-sdk')

    // Global Next Attention cycles priority: Tier 0 (Pending Gate) -> Tier 1 (Failed Task) -> Tier 2 (Ready)
    const msg1 = (await worker.command('orchestra.nextAttention')) as string
    assert.match(msg1, /Migrate invoice records/)
    const msg2 = (await worker.command('orchestra.nextAttention')) as string
    assert.match(msg2, /Rotate mobile SDK keys/)
    const msg3 = (await worker.command('orchestra.nextAttention')) as string
    assert.match(msg3, /Write rollout runbook/)

    const locatePosts = worker.posts.filter((p) => p.event === 'orchestra.locate')
    assert.equal(locatePosts.length, 3)

    // Newly appearing decision gate on subsequent poll triggers exactly ONE deduplicated notification
    fixture.gatesByRun.run_auth.push({
      id: 'gate_new_99',
      run_id: 'run_auth',
      task_id: 't_fail',
      question: 'Roll back mobile SDK release?',
      options: ['Rollback', 'Patch forward'],
      status: 'pending',
      resolution: null
    })
    await worker.command('orchestra.refresh')
    assert.equal(host.callsOf('notifications.show').length, 1)
    assert.match(String((host.callsOf('notifications.show')[0] as { body: string }).body), /Roll back/)
    // Repeating refresh does NOT duplicate the notification
    await worker.command('orchestra.refresh')
    assert.equal(host.callsOf('notifications.show').length, 1)
    assert.ok(
      Array.isArray(host.data().storage[NOTIFIED_STORAGE_KEY]) &&
        (host.data().storage[NOTIFIED_STORAGE_KEY] as string[]).includes('local::gate:gate_new_99')
    )

    // When all actionable items settle, nextAttention reports cleanly without throwing
    fixture.runs.length = 0
    const emptyMsg = (await worker.command('orchestra.nextAttention')) as string
    assert.equal(emptyMsg, 'No decisions or failures right now')

    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  })

  test('notification dedup state machine never replays historical items on startup or host switch', () => {
    const queue = collectAttentionQueue({
      hostKey: 'environment:prod',
      runsData: [
        {
          run: {
            id: 'r1',
            objective: 'Prod deploy',
            coordinator_handle: null,
            legacy: 0,
            created_at: '',
            updated_at: ''
          },
          tasks: [
            {
              id: 't1',
              run_id: 'r1',
              task_title: 'Verify canary',
              display_name: null,
              spec: '',
              status: 'failed',
              deps: [],
              result: '502 spike',
              assignee_handle: null,
              dispatch_id: null
            }
          ],
          gates: [],
          workers: []
        }
      ]
    })

    // First observation on host: unprimed -> 0 notifications, absorbs key
    const first = computeNotificationDiff({
      hostKey: 'environment:prod',
      isHostPrimed: false,
      notifyEnabled: true,
      seenKeys: [],
      queue
    })
    assert.equal(first.toNotify.length, 0)
    assert.equal(first.primedNow, true)
    assert.deepEqual(first.nextSeenKeys, ['environment:prod::fail:r1:t1'])

    // Second observation with same failure -> 0 notifications
    const second = computeNotificationDiff({
      hostKey: 'environment:prod',
      isHostPrimed: true,
      notifyEnabled: true,
      seenKeys: first.nextSeenKeys,
      queue
    })
    assert.equal(second.toNotify.length, 0)

    // New gate appears -> emits 1 notification
    const third = computeNotificationDiff({
      hostKey: 'environment:prod',
      isHostPrimed: true,
      notifyEnabled: true,
      seenKeys: second.nextSeenKeys,
      queue: [
        ...queue,
        {
          id: 'gate:g_new',
          tier: 0,
          kind: 'decision_gate',
          hostKey: 'environment:prod',
          runId: 'r1',
          runObjective: 'Prod deploy',
          taskId: 't2',
          taskTitle: 'Promote traffic',
          detail: 'Promote to 100%?',
          gateId: 'g_new'
        }
      ]
    })
    assert.equal(third.toNotify.length, 1)
    assert.equal(third.toNotify[0].key, 'environment:prod::gate:g_new')

    // Anchor helper smoke check
    const anc = resolveWorkspaceAnchor({
      hostKey: 'local',
      runsData: [],
      workspaces: [],
      context: null
    })
    assert.equal(anc, null)
  })
})
