/**
 * dsh-pet → dsh-companion 可选桥接的单元测试。
 * 只验证匹配档案、输入透传、失败行为；不联网、不启动 Host。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { generateChatViaCompanion, generateWhisperViaCompanion, resolveCompanionService } from './companion-bridge.ts';

function withService(service: unknown): unknown {
  return {
    get(name: string, required?: boolean): unknown {
      assert.equal(name, 'companion');
      assert.equal(required, false);
      return service;
    },
  };
}

function missing(): Error {
  return Object.assign(new Error('companion not found: main'), { code: 'NOT_FOUND' });
}

describe('dsh-pet companion bridge', () => {
  test('no service or no matching profile leaves the original path untouched', async () => {
    assert.equal(await generateChatViaCompanion({}, { petId: 'main', userText: '在吗' }), undefined);
    assert.equal(await generateWhisperViaCompanion({}, { petId: 'main' }), undefined);
    const missingService = {
      async getCompanion(): Promise<unknown> {
        throw missing();
      },
    };
    assert.equal(
      await generateChatViaCompanion(withService(missingService), { petId: 'main', userText: '在吗' }),
      undefined,
    );
    assert.equal(await generateWhisperViaCompanion(withService(missingService), { petId: 'main' }), undefined);
    const invalid = {
      async getCompanion(): Promise<unknown> {
        throw Object.assign(new Error('bad id'), { code: 'INVALID' });
      },
    };
    assert.equal(
      await generateChatViaCompanion(withService(invalid), { petId: 'Bad Id', userText: '在吗' }),
      undefined,
    );
  });

  test('a matching profile sends text chat through the companion session and returns its reply', async () => {
    const seen: { id?: string; text?: string; options?: { timeoutMs?: number; signal?: AbortSignal } } = {};
    const service = {
      async getCompanion(id: string): Promise<unknown> {
        assert.equal(id, 'main');
        return { ok: true, companion: { id: 'main', name: '大肥鱼' } };
      },
      async chatAndWait(
        id: string,
        text: string,
        options: { timeoutMs?: number; signal?: AbortSignal },
      ): Promise<unknown> {
        seen.id = id;
        seen.text = text;
        seen.options = options;
        return { ok: true, reply: ' 你好呀 ', sessionId: 's1' };
      },
    };
    const result = await generateChatViaCompanion(withService(service), { petId: 'main', userText: '在吗' });
    assert.deepEqual(result, { ok: true, text: '你好呀', companionManagedMemory: true });
    assert.equal(seen.id, 'main');
    assert.equal(seen.text, '在吗');
    assert.equal(seen.options?.timeoutMs, 60_000);
    assert.ok(seen.options?.signal instanceof AbortSignal);
  });

  test('image chats are forwarded to companion, while no-text replies, lookup errors, and generation errors are explicit', async () => {
    let called = 0;
    const sentImages: unknown[] = [];
    const service = {
      async getCompanion(): Promise<unknown> {
        return { companion: { id: 'main' } };
      },
      async chatAndWait(_id: string, _text: string, options: { images?: unknown[] }): Promise<unknown> {
        called += 1;
        if (options.images) { sentImages.push(options.images); return { reply: '看到图了', sessionId: 's-image' }; }
        return { reply: '', timedOut: true };
      },
    };
    const image = { attachmentId: 'sha256:' + 'b'.repeat(64), mediaType: 'image/png', bytes: 2, width: 1, height: 1 };
    const imageResult = await generateChatViaCompanion(withService(service), {
      petId: 'main',
      userText: '看图',
      image,
    });
    assert.deepEqual(imageResult, { ok: true, text: '看到图了', companionManagedMemory: true });
    assert.equal(called, 1);
    assert.deepEqual(sentImages, [[image]]);
    const timeout = await generateChatViaCompanion(withService(service), { petId: 'main', userText: '在吗' });
    assert.equal(timeout?.ok, false);
    assert.match(timeout && timeout.ok === false ? timeout.message || '' : '', /timed out/);

    const corrupt = {
      async getCompanion(): Promise<unknown> {
        throw Object.assign(new Error('store is corrupt'), { code: 'STORE_CORRUPT' });
      },
    };
    const lookupError = await generateChatViaCompanion(withService(corrupt), { petId: 'main', userText: '在吗' });
    assert.equal(lookupError?.ok, false);
    assert.match(
      lookupError && lookupError.ok === false ? lookupError.message || '' : '',
      /lookup failed.*store is corrupt/,
    );

    const throws = {
      async getCompanion(): Promise<unknown> {
        return { companion: { id: 'main' } };
      },
      async chatAndWait(): Promise<unknown> {
        throw new Error('session unavailable');
      },
    };
    const generationError = await generateChatViaCompanion(withService(throws), { petId: 'main', userText: '在吗' });
    assert.equal(generationError?.ok, false);
    assert.match(
      generationError && generationError.ok === false ? generationError.message || '' : '',
      /session unavailable/,
    );
  });

  test('whisper forwards meme context and sleep-talk instruction, preserving the image name', async () => {
    const seen: { id?: string; options?: { context?: string; instruction?: string; kind?: string; signal?: AbortSignal } } = {};
    const service = {
      async getCompanion(id: string): Promise<unknown> {
        assert.equal(id, 'main');
        return { companion: { id: 'main' } };
      },
      async whisper(id: string, options: { context?: string; instruction?: string; kind?: string; signal?: AbortSignal }): Promise<unknown> {
        seen.id = id;
        seen.options = options;
        return { ok: true, text: '梦里也要记得喝水。' };
      },
    };
    const result = await generateWhisperViaCompanion(withService(service), {
      petId: 'main',
      meme: { name: '困困', desc: '趴着打哈欠' },
      instruction: '你正在睡觉，含糊地说一句梦话。',
      kind: 'sleep-talk',
    });
    assert.deepEqual(result, { ok: true, text: '梦里也要记得喝水。', image: '困困' });
    assert.equal(seen.id, 'main');
    assert.match(seen.options?.context || '', /困困/);
    assert.match(seen.options?.context || '', /趴着打哈欠/);
    assert.equal(seen.options?.instruction, '你正在睡觉，含糊地说一句梦话。');
    assert.equal(seen.options?.kind, 'sleep-talk');
    assert.ok(seen.options?.signal instanceof AbortSignal, 'companion whisper inherits a bounded deadline');
  });

  test('whisper reports disabled/throttled skips as a failure instead of a silent native fallback', async () => {
    const throttled = {
      async getCompanion(): Promise<unknown> {
        return { companion: { id: 'main' } };
      },
      async whisper(): Promise<unknown> {
        return { skipped: true, reason: 'throttled', retryInMs: 42_100 };
      },
    };
    const t = await generateWhisperViaCompanion(withService(throttled), { petId: 'main' });
    assert.equal(t?.ok, false);
    assert.match(t && t.ok === false ? t.message || '' : '', /throttled.*43s remaining/);
    const disabled = {
      async getCompanion(): Promise<unknown> {
        return { companion: { id: 'main' } };
      },
      async whisper(): Promise<unknown> {
        return { skipped: true, reason: 'disabled' };
      },
    };
    const d = await generateWhisperViaCompanion(withService(disabled), { petId: 'main' });
    assert.equal(d?.ok, false);
    assert.match(d && d.ok === false ? d.message || '' : '', /disabled/);
  });

  test('resolveCompanionService supports the optional getter and a direct companion property', () => {
    const service = {
      async getCompanion(): Promise<unknown> {
        return { companion: { id: 'main' } };
      },
    };
    assert.equal(resolveCompanionService(withService(service)), service);
    assert.equal(resolveCompanionService({ companion: service }), service);
    assert.equal(resolveCompanionService({ get: () => ({ nope: true }) }), undefined);
    assert.equal(resolveCompanionService(null), undefined);
  });
});
