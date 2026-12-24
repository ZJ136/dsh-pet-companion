/**
 * Optional dsh-companion bridge for dsh-pet's Host-side generation paths.
 *
 * A pet id is also the companion profile id. When dsh-companion is loaded and
 * has a matching profile, a real pet chat is generated through the companion's
 * own DSH session (persona, memory, affect and task tools stay in dsh-companion).
 * Without a matching profile the caller keeps dsh-pet's existing native path.
 *
 * The bridge deliberately treats a present profile's generation failure as a
 * failure: it never silently falls back to the old persona after the user has
 * opted into a companion profile.
 *
 * @module dsh-pet/src/host/companion-bridge
 */

/** The small subset of \`ctx.companion\` that dsh-pet needs. */
export interface CompanionService {
  getCompanion(id: string): Promise<unknown>;
  chatAndWait?(
    companionId: string,
    text: string,
    options?: { timeoutMs?: number; signal?: AbortSignal; images?: readonly unknown[]; replyToWhisperId?: string | null },
  ): Promise<unknown>;
  whisper?(
    companionId: string,
    options?: { context?: string; instruction?: string; signal?: AbortSignal; kind?: "whisper" | "manual" | "sleep-talk" },
  ): Promise<unknown>;
}

/** Input needed for the optional chat bridge. */
export interface CompanionChatRequest {
  readonly petId?: string;
  readonly userText: string;
  /** Already persisted DSH attachment reference; forwarded unchanged in an image content block. */
  readonly image?: unknown;
}

/** Compatible subset of dsh-pet's ChatGenerateResult. */
export type CompanionChatResult =
  | { ok: true; text: string; companionManagedMemory: true }
  | { ok: false; reason: 'generate-error'; message?: string };

/** Input needed for the optional whisper bridge. */
export interface CompanionWhisperRequest {
  readonly petId?: string;
  readonly meme?: { readonly name: string; readonly desc: string };
  readonly instruction?: string;
  /** Reason the line was produced. Dream talk is recorded but never promoted to a memory. */
  readonly kind?: "whisper" | "manual" | "sleep-talk";
}

/** Compatible subset of dsh-pet's WhisperGenerateResult. */
export type CompanionWhisperResult =
  { ok: true; text: string; image?: string } | { ok: false; reason: 'generate-error'; message?: string };

/** Keep the same complete-bubble budget as dsh-pet's chat path. */
const COMPANION_CHAT_TIMEOUT_MS = 60_000;
/** Native pet whispers used a 30s deadline; keep the same bound across the bridge. */
const COMPANION_WHISPER_TIMEOUT_MS = 30_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

/**
 * Softly look up the optional companion host service without extending
 * dsh-pet's mandatory inject list. DSH's ctx throws on direct reads of
 * non-injected services, so prefer ctx.get(name, false).
 */
export function resolveCompanionService(ctx: unknown): CompanionService | undefined {
  if (!ctx || typeof ctx !== 'object') return undefined;
  const holder = ctx as { get?: (name: string, required?: boolean) => unknown; companion?: unknown };
  let candidate: unknown;
  if (typeof holder.get === 'function') {
    try {
      candidate = holder.get.call(ctx, 'companion', false);
    } catch {
      candidate = undefined;
    }
  }
  if (!candidate) {
    try {
      candidate = holder.companion;
    } catch {
      candidate = undefined;
    }
  }
  if (!candidate || typeof candidate !== 'object') return undefined;
  const service = candidate as Partial<CompanionService>;
  if (typeof service.getCompanion !== 'function') return undefined;
  return service as CompanionService;
}

type LookupResult = { readonly exists: boolean; readonly error?: string };

/** Look for a matching profile. Only missing/invalid ids mean “no bridge”. */
async function lookupCompanion(service: CompanionService, petId: string): Promise<LookupResult> {
  try {
    const value = await service.getCompanion(petId);
    const exists = !!(
      value &&
      typeof value === 'object' &&
      (value as { companion?: unknown }).companion &&
      typeof (value as { companion?: unknown }).companion === 'object'
    );
    return { exists };
  } catch (error) {
    const code = errorCode(error);
    if (code === 'NOT_FOUND' || code === 'INVALID') return { exists: false };
    return { exists: false, error: errorMessage(error) };
  }
}

/**
 * Generate a pet chat reply through dsh-companion when a matching profile
 * exists. Returns undefined when no companion is configured for this pet.
 */
export async function generateChatViaCompanion(
  ctx: unknown,
  input: CompanionChatRequest,
): Promise<CompanionChatResult | undefined> {
  const petId = typeof input.petId === 'string' ? input.petId.trim() : '';
  if (petId === '') return undefined;
  const service = resolveCompanionService(ctx);
  if (!service) return undefined;
  const lookup = await lookupCompanion(service, petId);
  if (lookup.error) return { ok: false, reason: 'generate-error', message: 'companion lookup failed: ' + lookup.error };
  if (!lookup.exists) return undefined;
  if (typeof service.chatAndWait !== 'function') {
    return { ok: false, reason: 'generate-error', message: 'dsh-companion service does not expose chatAndWait' };
  }
  try {
    const raw = await service.chatAndWait(petId, input.userText, {
      timeoutMs: COMPANION_CHAT_TIMEOUT_MS,
      signal: AbortSignal.timeout(COMPANION_CHAT_TIMEOUT_MS),
      ...(input.image === undefined ? {} : { images: [input.image] }),
    });
    const value = raw as { reply?: unknown; timedOut?: unknown } | null;
    const reply = value && typeof value.reply === 'string' ? value.reply.trim() : '';
    if (reply === '') {
      return {
        ok: false,
        reason: 'generate-error',
        message: value && value.timedOut === true ? 'companion chat timed out' : 'companion chat returned no text',
      };
    }
    // The companion owns its semantic memory (tools during chat and whisper
    // reply capture). Mark every successful takeover so optional pet memory
    // providers can record the transcript without extracting the same words a
    // second time. This is an internal host hint, not part of the public chat payload.
    return { ok: true, text: reply, companionManagedMemory: true };
  } catch (error) {
    return { ok: false, reason: 'generate-error', message: 'companion chat failed: ' + errorMessage(error) };
  }
}

/**
 * Generate a whisper/sleep-talk line through dsh-companion when a matching
 * profile exists. Returns undefined when no companion is configured for this pet.
 * The companion's whisper settings (enabled/cooldown/model) are authoritative.
 */
export async function generateWhisperViaCompanion(
  ctx: unknown,
  request: CompanionWhisperRequest,
): Promise<CompanionWhisperResult | undefined> {
  const petId = typeof request.petId === 'string' ? request.petId.trim() : '';
  if (petId === '') return undefined;
  const service = resolveCompanionService(ctx);
  if (!service) return undefined;
  const lookup = await lookupCompanion(service, petId);
  if (lookup.error) return { ok: false, reason: 'generate-error', message: 'companion lookup failed: ' + lookup.error };
  if (!lookup.exists) return undefined;
  if (typeof service.whisper !== 'function') {
    return { ok: false, reason: 'generate-error', message: 'dsh-companion service does not expose whisper' };
  }
  const context = request.meme
    ? '这次会配一张表情包一起显示，图的内容是：' +
      request.meme.name +
      '（' +
      request.meme.desc +
      '）。请让这句话和这张图的情绪自然契合，不要描述画面本身。'
    : undefined;
  try {
    const raw = await service.whisper(petId, {
      ...(context === undefined ? {} : { context }),
      ...(request.instruction === undefined ? {} : { instruction: request.instruction }),
      kind: request.kind || "manual",
      signal: AbortSignal.timeout(COMPANION_WHISPER_TIMEOUT_MS),
    });
    const value = raw as { skipped?: unknown; reason?: unknown; retryInMs?: unknown; text?: unknown } | null;
    if (!value) return { ok: false, reason: 'generate-error', message: 'companion whisper returned an empty result' };
    if (value.skipped === true) {
      let message = 'companion whisper skipped: ' + String(value.reason ?? 'unknown');
      if (value.reason === 'throttled' && Number.isFinite(value.retryInMs)) {
        message += ' (about ' + Math.max(1, Math.ceil(Number(value.retryInMs) / 1000)) + 's remaining)';
      }
      return { ok: false, reason: 'generate-error', message };
    }
    const text = typeof value.text === 'string' ? value.text.trim() : '';
    if (text === '') return { ok: false, reason: 'generate-error', message: 'companion whisper returned no text' };
    return request.meme ? { ok: true, text, image: request.meme.name } : { ok: true, text };
  } catch (error) {
    return { ok: false, reason: 'generate-error', message: 'companion whisper failed: ' + errorMessage(error) };
  }
}
