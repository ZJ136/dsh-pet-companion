/**
 * 工作状态监听的完成态闸门（src/host/plugin/session-watch.ts）的接线测试。
 *
 * 钉住三件事：子代理的普通事件照常写入、完成时不写 success 并清条目；完成态在同步阶段不落库；
 * 还有活时 1.5s 后什么都不写、也不排终态清理。用假 ctx 直接驱动注册进来的 session/event 处理器。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { registerSessionWatch } from './session-watch.ts';

/** 一条「对话完成」收尾事件。 */
const COMPLETED = { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } };

/** 一条工具结果事件：先把档位压到 result，模拟完成前的最后一个真实事件。 */
const TOOL_RESULT = { type: 'tool/result', seq: 2, data: {} };

/** 一条 user/message；kind 即消息来源。 */
const userMessage = (kind: string, seq = 1): Record<string, unknown> => ({
  type: 'user/message',
  seq,
  data: { source: { kind } },
});

/** 等异步那一拍跑完（定时器是假时钟，microtask 仍是真的）。 */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * 造一个最小装配：假 ctx + 假 store，记录写入、发布与清理。
 *
 * @param activity - 活动门返回的活跃族；缺省表示「没有在跑的活」。
 * @param silentEnabled - 自动化任务静默开关的当前值。
 * @returns 记录与驱动入口。
 */
function make(activity: unknown[] = [], silentEnabled = false) {
  const states = new Map<string, string>();
  const cleaned: string[] = [];
  const frames: unknown[] = [];
  const scheduled: Array<{ sessionId: string; event: unknown }> = [];
  let published = 0;
  const handlers: Array<(...args: unknown[]) => void> = [];
  const errorHandlers: Array<(...args: unknown[]) => void> = [];
  const cleanups: Array<() => void> = [];
  const ctx = {
    on: (_name: string, handler: (...args: unknown[]) => void) => {
      if (_name === 'session/event') handlers.push(handler);
      if (_name === 'agent/error') errorHandlers.push(handler);
      return () => {};
    },
    effect: (fn: () => () => void) => {
      cleanups.push(fn());
    },
    waterfall: async () => activity,
  };
  const workStatus = {
    setState: (sessionId: string, state: string) => {
      states.set(sessionId, state);
      return true;
    },
    setTask: () => {},
    has: (sessionId: string) => states.has(sessionId),
    stateOf: (sessionId: string) => states.get(sessionId) ?? null,
    clear: (sessionId: string) => {
      states.delete(sessionId);
    },
  };
  registerSessionWatch({
    ctx,
    isAutomationSilent: () => silentEnabled,
    cancelTerminalCleanup: () => {},
    lastTodoText: new Map(),
    lastReplyText: new Map(),
    notifyActivityTimers: new Map(),
    publishWorkStatus: () => {
      published += 1;
    },
    pushNotifyFrame: (frame: unknown) => {
      frames.push(frame);
    },
    scheduleCompletionNotify: (sessionId: string, event: unknown) => {
      scheduled.push({ sessionId, event });
    },
    scheduleTerminalCleanup: (sessionId: string) => {
      cleaned.push(sessionId);
    },
    terminalTimers: new Map(),
    toolsInFlight: new Map(),
    turnFlags: new Map(),
    workStatus,
  } as never);
  const emit = (session: unknown, event: unknown): void => {
    for (const handler of handlers) handler(session, event);
  };
  const emitAgentError = (payload: unknown): void => {
    for (const handler of errorHandlers) handler(payload);
  };
  return {
    states,
    cleaned,
    frames,
    scheduled,
    emit,
    emitAgentError,
    cleanups,
    published: () => published,
  };
}

describe('工作状态监听的完成态闸门', () => {
  test('面板专用日常对话（origin=side）：整轮事件既不写工作档位也不推通知', () => {
    const h = make();
    const side = { header: { id: 'companion-panel', origin: 'side' } };

    h.emit(side, { type: 'turn/start', seq: 1 });
    h.emit(side, userMessage('user', 2));
    h.emit(side, { type: 'assistant/message', seq: 3, data: { message: { content: [{ type: 'text', text: '面板里的回复' }] } } });
    h.emit(side, TOOL_RESULT);
    h.emit(side, COMPLETED);

    assert.equal(h.states.size, 0, '面板线程不进入桌宠工作状态');
    assert.equal(h.published(), 0, '没有状态变化就不发布到桌宠');
    assert.deepEqual(h.frames, [], '不直接推任何通知帧');
    assert.deepEqual(h.scheduled, [], '不排活动门完成通知');
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('面板专用会话的 agent/error 不弹；普通会话的生成失败仍弹', () => {
    const h = make();

    h.emitAgentError({ agent: { id: 'companion-panel', session: { header: { id: 'companion-panel', origin: 'side' } } }, turn: 1, step: 1, error: new Error('面板线程失败') });
    assert.deepEqual(h.frames, [], '面板线程的失败不进入桌宠通知');

    h.emitAgentError({ agent: { id: 'session-main', session: { header: { id: 'session-main' } } }, turn: 1, step: 1, error: new Error('主会话失败') });
    assert.deepEqual(h.frames, [{ type: 'host/agent-error', message: '主会话失败' }], '普通会话的 agent/error 通知保持不变');
  });

  test('可见工作会话的同类事件仍会跟踪并进入完成通知判定', () => {
    const h = make();
    const work = { header: { id: 'session-work' } };

    h.emit(work, userMessage('user', 1));
    h.emit(work, TOOL_RESULT);
    h.emit(work, COMPLETED);

    assert.equal(h.states.has('session-work'), true, '普通工作会话照常写入工作档位');
    assert.deepEqual(h.scheduled.map((item) => item.sessionId), ['session-work'], '普通工作会话仍会进入完成通知判定');
  });

  test('子代理的普通事件照常写入，完成时不写 success 并清掉条目', () => {
    const h = make();
    const subagent = { header: { id: 'sub1', origin: 'subagent' } };

    h.emit(subagent, TOOL_RESULT);
    assert.equal(h.states.get('sub1'), 'result', '子代理的进行中档位照常显示');

    h.emit(subagent, COMPLETED);
    assert.equal(h.states.has('sub1'), false, '完成不写 success，条目也清掉');
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('子代理的错误照常写入：只拦 success，其余档位不动', () => {
    const h = make();
    const subagent = { header: { id: 'sub1', origin: 'subagent' } };

    h.emit(subagent, { type: 'turn/end', seq: 3, data: { reason: { kind: 'error' } } });

    assert.equal(h.states.get('sub1'), 'error');
  });

  test('主会话完成：同步阶段不写 success，确认空闲后才写', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    assert.equal(h.states.get('s1'), 'result');

    h.emit(session, COMPLETED);
    assert.equal(h.states.get('s1'), 'result', '完成态不能在同步阶段落库');

    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success');
    assert.deepEqual(h.cleaned, ['s1']);
  });

  test('还有活：确认后什么都不写，也不排终态清理', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make([{ kind: 'subagent' }]);
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'result', '有活时保持最后一个真实档位');
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('回合中止：待判定被清掉，不会补写 success', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    h.emit(session, { type: 'turn/end', seq: 4, data: { reason: { kind: 'aborted' } } });
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.size, 0, '中止后条目清掉，也不会补写 success');
    assert.deepEqual(h.cleaned, []);
  });

  test('等待期间来了新回合：旧的完成判定作废', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make();
    const session = { header: { id: 's1' } };

    h.emit(session, TOOL_RESULT);
    h.emit(session, COMPLETED);
    h.emit(session, { type: 'turn/start', seq: 4 });
    h.emit(session, userMessage('user', 4));
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'thinking', '新回合已经接管，旧判定不能补写 success');
    assert.deepEqual(h.cleaned, []);
  });

  test('开关开启：定时投递开启的轮次完全静默', () => {
    const h = make([], true);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'turn/start', seq: 1 });
    assert.equal(h.states.has('s1'), false, 'turn/start 不再写档位');

    h.emit(session, userMessage('schedule'));
    assert.equal(h.states.has('s1'), false, '静默轮不写任何档位');

    h.emit(session, TOOL_RESULT);
    assert.equal(h.states.has('s1'), false, '静默轮内不写任何档位');

    h.emit(session, COMPLETED);
    assert.equal(h.states.has('s1'), false);
    assert.deepEqual(h.cleaned, [], '不排终态清理');
  });

  test('开关关闭：定时投递轮按普通轮处理', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make([], false);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'turn/start', seq: 1 });
    h.emit(session, userMessage('schedule'));
    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success');
  });

  test('手动轮不受影响：轮内后到的定时通知不触发静默', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = make([], true);
    const session = { header: { id: 's1' } };

    h.emit(session, { type: 'turn/start', seq: 1 });
    h.emit(session, userMessage('user'));
    h.emit(session, TOOL_RESULT);
    assert.equal(h.states.get('s1'), 'result');

    h.emit(session, userMessage('schedule'));
    assert.equal(h.states.get('s1'), 'result', '并入已有轮次的通知不应清掉档位');

    h.emit(session, COMPLETED);
    t.mock.timers.tick(1500);
    await settle();

    assert.equal(h.states.get('s1'), 'success');
  });
});
