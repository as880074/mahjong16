"""用 Gemini API 的語音合成產生電腦垃圾話(檔名與 gen-voices.py 相同,可直接取代)。

用法:
  pnpm exec tsx tools/dump-banter.ts > /tmp/banter.json
  python3 tools/gen-voices-gemini.py /tmp/banter.json <輸出目錄> --model <TTS 模型名稱> [--only boss/win-0,rookie/hurry-1]

金鑰:讀環境變數 GEMINI_API_KEY;沒有設定就不帶(由網路代理補上)。金鑰不要寫進檔案或提交。
做到一半中斷(例如碰到用量上限)再跑一次會接著做。需要 ffmpeg。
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

API = "https://generativelanguage.googleapis.com/v1beta/models"
COMMON = "用自然的台灣口音國語,像朋友在牌桌上隨口講話,不要像播報。只唸出引號後的台詞,一字不差,不要加字。"
# 個性 → (Gemini 聲音, 演出指示)
VOICES = {
    "boss": ("Algenib", "你是五十多歲、嗓門大、愛嗆人的台灣老闆,語氣得意又挑釁,帶笑。"),
    "auntie": ("Gacrux", "你是愛碎念的台灣中年阿姨,語氣熱絡、誇張、有點三八。"),
    "scholar": ("Charon", "你是自以為聰明的理論派,語氣冷靜、慢條斯理、有點欠揍。"),
    "rookie": ("Leda", "你是剛學會打麻將的年輕女生,語氣緊張、慌張、又有點興奮。"),
}


def synth(model: str, persona: str, text: str) -> tuple[bytes, int]:
    voice, style = VOICES[persona]
    body = {
        "contents": [{"parts": [{"text": f"{style}{COMMON}\n台詞:「{text}」"}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
        },
    }
    headers = {"Content-Type": "application/json"}
    if os.environ.get("GEMINI_API_KEY"):
        headers["x-goog-api-key"] = os.environ["GEMINI_API_KEY"]
    req = urllib.request.Request(f"{API}/{model}:generateContent", json.dumps(body).encode(), headers)
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                data = json.load(r)
            part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
            rate = int((re.search(r"rate=(\d+)", part["mimeType"]) or [0, "24000"])[1])
            return base64.b64decode(part["data"]), rate
        except urllib.error.HTTPError as e:
            msg = e.read().decode(errors="replace")
            if e.code == 429 and re.search(r"PerDay", msg):
                raise SystemExit(f"今日用量已滿,明天再跑會接著做。\n{msg[:600]}")
            if e.code not in (429, 500, 503) or attempt == 5:
                raise SystemExit(f"HTTP {e.code}: {msg[:600]}")
            m = re.search(r'"retryDelay": "(\d+)', msg)
            time.sleep(int(m[1]) + 1 if m else 5 * 2**attempt)
        except (KeyError, IndexError):  # 偶爾會回空的音訊
            if attempt == 5:
                raise SystemExit(f"no audio for: {text}")
            time.sleep(2)
    raise AssertionError


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("lines")
    ap.add_argument("out")
    ap.add_argument("--model", required=True)
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    lines = json.load(open(a.lines, encoding="utf-8"))
    only = {x for x in a.only.split(",") if x}
    mpath = os.path.join(a.out, "manifest.json")
    os.makedirs(a.out, exist_ok=True)
    manifest = json.load(open(mpath, encoding="utf-8")) if os.path.exists(mpath) else {}
    made = 0
    for ln in lines:
        key = f'{ln["persona"]}/{ln["event"]}-{ln["i"]}'
        if only and key not in only:
            continue
        rel = key + ".mp3"
        digest = hashlib.sha1(json.dumps([a.model, VOICES[ln["persona"]], COMMON, ln["text"]]).encode()).hexdigest()[:12]
        dst = os.path.join(a.out, rel)
        if manifest.get(rel) == digest and os.path.exists(dst):
            continue
        pcm, rate = synth(a.model, ln["persona"], ln["text"])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        trim = "silenceremove=start_periods=1:start_threshold=-45dB"
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "-",
             "-af", f"{trim},areverse,{trim},areverse,loudnorm=I=-16:TP=-1.5", "-ar", "24000", "-b:a", "48k", dst],
            input=pcm, check=True)
        manifest[rel] = digest
        json.dump(manifest, open(mpath, "w", encoding="utf-8"), indent=0, sort_keys=True)
        made += 1
        print(f"{made} {key} {ln['text']}", flush=True)
    print(f"done: {made} generated, {len(manifest)} total")


if __name__ == "__main__":
    sys.exit(main())
