"""用 Gemini API 的語音合成產生電腦垃圾話(檔名與 gen-voices.py 相同,可直接取代)。

免費額度是「每個模型每天 10 次請求」,所以一次請求唸同一個角色的多句台詞、句間停頓,
再依靜音切開,用語音辨識把每段對回台詞並檢查有沒有唸錯。唸錯的句子不會存檔,再跑一次會重做。

用法:
  pnpm exec tsx tools/dump-banter.ts > /tmp/banter.json
  python3 tools/gen-voices-gemini.py /tmp/banter.json <輸出目錄> --asr <SenseVoice 模型目錄> [--model …] [--batch 13] [--max-requests 12]

金鑰:讀環境變數 GEMINI_API_KEY;沒有設定就不帶(由網路代理補上)。金鑰不要寫進檔案或提交。
需要 ffmpeg,以及 pip install numpy soxr sherpa-onnx pypinyin。辨識模型(sherpa-onnx-sense-voice-zh-en-ja-ko-yue):
  https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models
"""
import argparse
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

import numpy as np
import sherpa_onnx
import soxr
from pypinyin import lazy_pinyin

API = "https://generativelanguage.googleapis.com/v1beta/models"
# 個性 → (Gemini 聲音, 演出指示)
VOICES = {
    "boss": ("Algenib", "a loud, smug Taiwanese business owner in his fifties, trash-talking friends at the mahjong table, cocky and laughing"),
    "auntie": ("Gacrux", "a chatty, nagging middle-aged Taiwanese auntie, warm, dramatic and funny"),
    "scholar": ("Charon", "a know-it-all Taiwanese guy, calm, deadpan and annoyingly condescending"),
    "rookie": ("Leda", "a nervous young Taiwanese woman who just learned mahjong, flustered and excitable"),
}
MAX_ERR = 0.25  # 拼音錯誤率超過就不採用


class QuotaExceeded(Exception):
    pass


class NoAudio(Exception):
    pass


def synth(model: str, persona: str, texts: list[str]) -> tuple[np.ndarray, int]:
    voice, style = VOICES[persona]
    script = "\n\n[long pause]\n\n".join(texts)
    prompt = (
        f"Say the following lines in Taiwanese-accented Mandarin, as {style}. Casual and expressive, not like an announcer. "
        f"Each line is a separate remark; leave two full seconds of silence between lines:\n\n{script}"
    )
    body = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            # 一定要指定語言,否則會把演出指示也唸出來
            "speechConfig": {"languageCode": "cmn-TW", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
        },
    }
    headers = {"Content-Type": "application/json"}
    if os.environ.get("GEMINI_API_KEY"):
        headers["x-goog-api-key"] = os.environ["GEMINI_API_KEY"]
    req = urllib.request.Request(f"{API}/{model}:generateContent", json.dumps(body).encode(), headers)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                data = json.load(r)
            break
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            if e.code == 429 and "PerDay" in msg:
                raise QuotaExceeded from None
            if e.code not in (429, 500, 503) or attempt == 3:
                raise SystemExit(f"HTTP {e.code}: {msg[:600]}")
            m = re.search(r'"retryDelay": "(\d+)', msg)
            time.sleep(int(m[1]) + 1 if m else 10 * 2**attempt)
    try:
        part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
    except (KeyError, IndexError):
        raise NoAudio(json.dumps(data, ensure_ascii=False)[:300]) from None
    raw = base64.b64decode(part["data"])
    rate = int((re.search(r"rate=(\d+)", part["mimeType"]) or [0, "24000"])[1])
    if raw[:4] == b"RIFF":
        rate = int.from_bytes(raw[24:28], "little")
        raw = raw[raw.index(b"data") + 8 :]
    return np.frombuffer(raw[: len(raw) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768, rate


def split(x: np.ndarray, rate: int, min_gap: float = 0.22) -> list[tuple[int, int]]:
    """依靜音切成有聲片段(取樣點區間)。"""
    hop = rate // 100
    n = len(x) // hop
    level = np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(1) + 1e-12)
    loud = level > max(np.percentile(level, 95) * 0.03, 0.002)
    out: list[list[int]] = []
    for i in np.flatnonzero(loud):
        if out and i - out[-1][1] <= min_gap * 100:
            out[-1][1] = i
        else:
            out.append([i, i])
    return [(a * hop, (b + 1) * hop) for a, b in out if b - a >= 4]


def pinyin(s: str) -> list[str]:
    """中文轉拼音;英文字也保留(代表演出指示被唸出來了),才會算成錯誤。"""
    return [w for t in re.findall(r"[\u4e00-\u9fff]+|[A-Za-z]{2,}", s) for w in lazy_pinyin(t)]


def distance(a: list[str], b: list[str]) -> int:
    p = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        q = [i]
        for j, y in enumerate(b, 1):
            q.append(min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (x != y)))
        p = q
    return p[-1]


class Asr:
    def __init__(self, d: str):
        self.r = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=f"{d}/model.int8.onnx", tokens=f"{d}/tokens.txt", language="zh", use_itn=False, num_threads=4)

    def __call__(self, x: np.ndarray, rate: int) -> str:
        s = self.r.create_stream()
        pad = np.zeros(4000, dtype=np.float32)
        s.accept_waveform(16000, np.concatenate([pad, soxr.resample(x, rate, 16000), pad]))
        self.r.decode_stream(s)
        return s.result.text


def align(texts: list[str], heard: list[list[str]]) -> list[tuple[int, int] | None]:
    """把連續的片段分給每句台詞(一句可以跨多段;片段可以丟掉、台詞可以缺),總編輯距離最小。"""
    want = [pinyin(t) for t in texts]
    T, S = len(want), len(heard)
    inf = 10**9
    best = [[inf] * (S + 1) for _ in range(T + 1)]
    back: dict[tuple[int, int], tuple[int, int, bool]] = {}
    best[0][0] = 0
    for t in range(T + 1):
        for s in range(S + 1):
            c = best[t][s]
            if c == inf:
                continue
            if s < S and c + len(heard[s]) + 0.5 < best[t][s + 1]:
                best[t][s + 1], back[t, s + 1] = c + len(heard[s]) + 0.5, (t, s, False)
            if t < T:
                if c + len(want[t]) + 0.5 < best[t + 1][s]:
                    best[t + 1][s], back[t + 1, s] = c + len(want[t]) + 0.5, (t, s, False)
                acc: list[str] = []
                for e in range(s + 1, min(S, s + 6) + 1):
                    acc = acc + heard[e - 1]
                    d = c + distance(want[t], acc)
                    if d < best[t + 1][e]:
                        best[t + 1][e], back[t + 1, e] = d, (t, s, True)
    res: list[tuple[int, int] | None] = [None] * T
    t, s = T, S
    while (t, s) != (0, 0):
        pt, ps, used = back[t, s]
        if used:
            res[pt] = (ps, s)
        t, s = pt, ps
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("lines")
    ap.add_argument("out")
    ap.add_argument("--asr", required=True)
    ap.add_argument("--model", default="gemini-3.8-flash-tts")
    ap.add_argument("--batch", type=int, default=13)
    ap.add_argument("--max-requests", type=int, default=12)
    ap.add_argument("--persona", default="")
    a = ap.parse_args()
    mpath = os.path.join(a.out, "manifest.json")
    os.makedirs(a.out, exist_ok=True)
    manifest = json.load(open(mpath, encoding="utf-8")) if os.path.exists(mpath) else {}
    todo: dict[str, list[dict]] = {}
    for ln in json.load(open(a.lines, encoding="utf-8")):
        ln["rel"] = f'{ln["persona"]}/{ln["event"]}-{ln["i"]}.mp3'
        ln["digest"] = hashlib.sha1(json.dumps(["gemini", VOICES[ln["persona"]], ln["text"]]).encode()).hexdigest()[:12]
        if manifest.get(ln["rel"]) == ln["digest"] and os.path.exists(os.path.join(a.out, ln["rel"])):
            continue
        if not a.persona or ln["persona"] == a.persona:
            todo.setdefault(ln["persona"], []).append(ln)
    asr = Asr(a.asr)
    batches = [(p, ls[i : i + a.batch]) for p, ls in todo.items() for i in range(0, len(ls), a.batch)]
    print(f"{sum(map(len, todo.values()))} lines to do in {len(batches)} requests")
    for persona, ls in batches[: a.max_requests]:
        try:
            x, rate = synth(a.model, persona, [ln["text"] for ln in ls])
        except QuotaExceeded:
            print(f"daily quota used up for {a.model}")
            break
        except NoAudio as e:
            print(f"{persona}: no audio, run again to retry: {e}", flush=True)
            continue
        seg = split(x, rate)
        heard = [asr(x[s:e], rate) for s, e in seg]
        ok = 0
        for ln, span in zip(ls, align([ln["text"] for ln in ls], [pinyin(h) for h in heard])):
            want = pinyin(ln["text"])
            clip = x[max(0, seg[span[0]][0] - rate // 50) : seg[span[1] - 1][1] + rate // 12] if span else x[:0]
            got = asr(clip, rate) if span else ""
            err = distance(want, pinyin(got)) / len(want)
            if err > MAX_ERR or len(clip) / rate > 1.5 + 0.35 * len(want):
                print(f"  retry {ln['rel']} err={err:.2f} {ln['text']} => {got}")
                continue
            dst = os.path.join(a.out, ln["rel"])
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-",
                 "-af", "loudnorm=I=-16:TP=-1.5", "-ar", "24000", "-b:a", "48k", dst],
                input=clip.astype(np.float32).tobytes(), check=True)
            manifest[ln["rel"]] = ln["digest"]
            ok += 1
        json.dump(manifest, open(mpath, "w", encoding="utf-8"), indent=0, sort_keys=True)
        print(f"{persona}: {ok}/{len(ls)} lines from {len(x) / rate:.0f}s of audio", flush=True)
    print(f"{len(manifest)} lines ready")


if __name__ == "__main__":
    sys.exit(main())
