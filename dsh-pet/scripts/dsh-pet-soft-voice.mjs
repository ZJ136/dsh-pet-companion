#!/usr/bin/env node
/**
 * dsh-pet 软糯童声（小女孩音色）一键重打脚本
 *
 * dsh-pet 升级会整体覆盖 lib/index.js，把自定义音色提供者冲掉。
 * 升级后运行：node dsh-pet-soft-voice.mjs
 * 只检查不写盘：node dsh-pet-soft-voice.mjs --check
 * 自定义路径：--dir <dsh-pet 目录> --config <main-config.jsonc>
 * 给分支补打时只改 --dir 指向的编译产物；已有的 soft/* 音色选择会保留。
 * 依赖：Node 18+（只用内置模块）。
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const checkOnly = flag("--check");
const home = process.env.DSH_HOME || join(homedir(), ".dsh");
const pluginRoot = opt("--dir", join(home, "profiles", "desktop", "node_modules", "dsh-pet"));
const configPath = opt("--config", join(home, "dsh-pet", "main-config.jsonc"));
const indexFile = join(pluginRoot, "lib", "index.js");

const LF = String.fromCharCode(10);
const CACHE_ANCHOR = "//#region src/host/voice/cache.ts";
const EDGE_CALL = "ensureEdgeProvider();";
const SOFT_CALL = "ensureSoftProvider();";
const MARK = "SOFT_PROVIDER_ID";
const VOICE_ID = "soft/xiaonvhai";
const SOFT_VOICE_IDS = new Set(["xiaonvhai", "ruannuo", "naiyin"]);

const REGION_LINES = [
  "//#region src/host/voice/builtin-soft.ts",
  "const SOFT_PROVIDER_ID = \"soft\";",
  "/** 软糯童声：用晓伊做底，靠 pitch/rate 调出偏软、偏高、偏慢的小女孩感觉。 */",
  "const SOFT_VOICES = [",
	"{ id: \"xiaonvhai\", name: \"小女孩\", tag: \"女 · 软糯童声\", voice: \"zh-CN-XiaoyiNeural\", pitch: \"+55Hz\", rate: \"-8%\" },",
	"{ id: \"ruannuo\", name: \"软糯女孩\", tag: \"女 · 软糯\", voice: \"zh-CN-XiaoyiNeural\", pitch: \"+25Hz\", rate: \"-12%\" },",
	"{ id: \"naiyin\", name: \"奶音女孩\", tag: \"女 · 奶音\", voice: \"zh-CN-XiaoyiNeural\", pitch: \"+70Hz\", rate: \"-6%\" }",
  "];",
  "const SOFT_TIMEOUT_MS = 12e3;",
  "/** Edge 偶发 WebSocket 超时：多试几次，仍失败回退百度朗读（放慢），保证一定出声。 */",
  "async function synthesizeSoftFallback(text) {",
	"const url = \"https://fanyi.baidu.com/gettts?lan=zh&spd=4&source=web&text=\" + encodeURIComponent(text);",
	"const res = await fetch(url, {",
		"headers: {",
			"\"User-Agent\": \"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36\",",
			"\"Referer\": \"https://fanyi.baidu.com/\",",
			"\"Accept\": \"*/*\"",
		"}",
	"});",
	"if (!res.ok) throw new Error(\"soft tts fallback HTTP \" + res.status);",
	"const type = res.headers.get(\"content-type\") ?? \"\";",
	"if (!type.includes(\"audio\")) throw new Error(\"soft tts fallback unexpected content-type \" + type);",
	"return new Uint8Array(await res.arrayBuffer());",
  "}",
  "async function synthesizeSoft({ text, voice, signal }) {",
	"const preset = SOFT_VOICES.find((item) => item.id === voice) ?? SOFT_VOICES[0];",
	"let lastError;",
	"for (let attempt = 0; attempt < 3; attempt++) {",
		"try {",
			"const mod = await import(\"@andresaya/edge-tts\");",
			"const EdgeTTS = mod.EdgeTTS ?? mod.default?.EdgeTTS;",
			"if (!EdgeTTS) throw new Error(\"依赖未导出 EdgeTTS\");",
			"const result = await new EdgeTTS().generate(text, preset.voice, {",
				"pitch: preset.pitch,",
				"rate: preset.rate,",
				"signal,",
				"timeout: SOFT_TIMEOUT_MS",
			"});",
			"return result.audio;",
		"} catch (error) {",
			"lastError = error;",
		"}",
	"}",
	"try {",
		"return await synthesizeSoftFallback(text);",
	"} catch {",
		"throw lastError instanceof Error ? lastError : new Error(String(lastError));",
	"}",
  "}",
  "const SOFT_PROVIDER = {",
	"id: SOFT_PROVIDER_ID,",
	"name: \"软糯童声\",",
	"voices: SOFT_VOICES.map(({ id, name, tag }) => ({ id, name, tag })),",
	"format: \"mp3\",",
	"timeoutMs: 45e3,",
	"synthesize: synthesizeSoft",
  "};",
  "function ensureSoftProvider() {",
	"if (resolveVoice(limitedVoiceId(SOFT_PROVIDER_ID, SOFT_VOICES[0].id))) return;",
	"registerVoiceProvider(SOFT_PROVIDER);",
  "}",
  "//#endregion",
];
const REGION = REGION_LINES.join(LF);

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function patchIndex(src) {
  const steps = [];
  let out = src;
  if (!out.includes(MARK)) {
    const at = out.indexOf(CACHE_ANCHOR);
    if (at < 0) throw new Error("找不到插入锚点：" + CACHE_ANCHOR + "（插件结构可能变了）");
    out = out.slice(0, at) + REGION + LF + LF + out.slice(at);
    steps.push("插入软糯童声提供者");
  } else {
    steps.push("提供者已在，跳过插入");
  }
  if (!out.includes(SOFT_CALL)) {
    const at = out.indexOf(EDGE_CALL);
    if (at < 0) throw new Error("找不到注册点：" + EDGE_CALL + "（插件结构可能变了）");
    const pos = at + EDGE_CALL.length;
    out = out.slice(0, pos) + LF + "\t" + SOFT_CALL + out.slice(pos);
    steps.push("注册软糯童声提供者");
  } else {
    steps.push("注册调用已在，跳过");
  }
  return { text: out, steps };
}

function patchConfig(text) {
  const marker = String.fromCharCode(34) + "voiceName" + String.fromCharCode(34);
  const at = text.indexOf(marker);
  if (at < 0) throw new Error("配置里找不到 voiceName");
  const colon = text.indexOf(":", at + marker.length);
  const open = text.indexOf(String.fromCharCode(34), colon + 1);
  const close = text.indexOf(String.fromCharCode(34), open + 1);
  if (colon < 0 || open < 0 || close < 0) throw new Error("无法解析 voiceName");
  const current = text.slice(open + 1, close);
  // 用户可能已在设置里选了另一个软糯音色（例如 soft/ruannuo）；保留它，
  // 只有当前不是本提供者的音色时才回到默认的 soft/xiaonvhai。
  const target = current.startsWith("soft/") && SOFT_VOICE_IDS.has(current.slice(5)) ? current : VOICE_ID;
  if (current === target) return { text, changed: false, current, target };
  return { text: text.slice(0, open + 1) + target + text.slice(close), changed: true, current, target };
}

function main() {
  if (!existsSync(indexFile)) throw new Error("找不到插件文件：" + indexFile + "（可用 --dir 指定）");
  const src = readFileSync(indexFile, "utf8");
  const patched = patchIndex(src);
  let cfgText = "";
  let cfg = null;
  if (existsSync(configPath)) {
    cfgText = readFileSync(configPath, "utf8");
    cfg = patchConfig(cfgText);
  }
  console.log("[1/4] 插件：" + indexFile);
  console.log("       版本 " + ((src.match(/"version"/) && "见 package.json") || "未知"));
  console.log("[2/4] 代码：" + patched.steps.join("；"));
  console.log("[3/4] 配置：" + (cfg ? (cfg.changed ? "voiceName " + cfg.current + " -> " + cfg.target : "保持 " + cfg.current) : "未找到 " + configPath));
  if (checkOnly) {
    console.log("[4/4] --check：只检查，未写盘。");
    return;
  }
  const needWrite = patched.text !== src || (cfg && cfg.changed);
  if (!needWrite) {
    console.log("[4/4] 已经打过补丁，无需改动。");
    return;
  }
  const tag = stamp();
  if (patched.text !== src) {
    const bak = indexFile + ".bak-" + tag;
    copyFileSync(indexFile, bak);
    writeFileSync(indexFile, patched.text, "utf8");
    console.log("       备份：" + bak);
    const chk = spawnSync(process.execPath, ["--check", indexFile], { encoding: "utf8" });
    if (chk.status === null) {
      console.log("       提示：本机不允许脚本自检语法（" + (chk.error && chk.error.message ? chk.error.message : "spawn failed") + "），已跳过校验，已保留备份");
    } else if (chk.status !== 0) {
      copyFileSync(bak, indexFile);
      throw new Error("语法校验失败，已回滚：" + ((chk.stderr || "") + (chk.stdout || "")).trim());
    } else {
      console.log("       语法校验通过");
    }
  }
  if (cfg && cfg.changed) {
    const bak = configPath + ".bak-" + tag;
    copyFileSync(configPath, bak);
    writeFileSync(configPath, cfg.text, "utf8");
    console.log("       配置备份：" + bak);
  }
  console.log("[4/4] 完成：完全退出 DSH 再打开，设置 → 语音里选「软糯童声 / 小女孩」。");
}

try {
  main();
} catch (error) {
  console.error("失败：" + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
