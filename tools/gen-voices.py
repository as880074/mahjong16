"""產生電腦垃圾話的語音檔(apps/web/public/voice/<個性>/<事件>-<編號>.mp3)。

用法:
  pnpm exec tsx tools/dump-banter.ts > /tmp/banter.json
  python3 tools/gen-voices.py /tmp/banter.json <kokoro-multi-lang-v1_0 模型目錄> apps/web/public/voice

模型:sherpa-onnx 的 kokoro-multi-lang-v1_0(Kokoro-82M,Apache-2.0),
  https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models
需要:pip install sherpa-onnx soundfile numpy,以及 ffmpeg。
台詞改過之後重跑一次即可(已存在且台詞沒變的檔案會跳過)。
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile

import numpy as np
import sherpa_onnx
import soundfile as sf

# 個性 → (模型的說話者編號, 語速)。45–48 女聲、49–52 男聲。
# 46 號用語音辨識回測的錯誤率明顯偏高(約 40%,其餘 9–16%),不要用。
VOICES = {
    "boss": (49, 1.08),
    "auntie": (48, 1.12),
    "scholar": (50, 1.0),
    "rookie": (45, 1.12),
}
PUNCT = str.maketrans({",": ",", "?": "?", "!": "!", "…": ","})


def main() -> None:
    lines_path, model_dir, out_dir = sys.argv[1:4]
    lines = json.load(open(lines_path, encoding="utf-8"))
    cfg = sherpa_onnx.OfflineTtsConfig(
        model=sherpa_onnx.OfflineTtsModelConfig(
            kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
                model=f"{model_dir}/model.onnx",
                voices=f"{model_dir}/voices.bin",
                tokens=f"{model_dir}/tokens.txt",
                data_dir=f"{model_dir}/espeak-ng-data",
                dict_dir=f"{model_dir}/dict",
                lexicon=f"{model_dir}/lexicon-us-en.txt,{model_dir}/lexicon-zh.txt",
            ),
            num_threads=4,
        ),
        rule_fsts=f"{model_dir}/date-zh.fst,{model_dir}/phone-zh.fst,{model_dir}/number-zh.fst",
    )
    tts = sherpa_onnx.OfflineTts(cfg)
    manifest_path = os.path.join(out_dir, "manifest.json")
    old = json.load(open(manifest_path, encoding="utf-8")) if os.path.exists(manifest_path) else {}
    manifest = {}
    made = 0
    for ln in lines:
        sid, speed = VOICES[ln["persona"]]
        rel = f'{ln["persona"]}/{ln["event"]}-{ln["i"]}.mp3'
        digest = hashlib.sha1(f'{sid}|{speed}|{ln["text"]}'.encode()).hexdigest()[:12]
        manifest[rel] = digest
        dst = os.path.join(out_dir, rel)
        if old.get(rel) == digest and os.path.exists(dst):
            continue
        audio = tts.generate(ln["text"].translate(PUNCT), sid=sid, speed=speed)
        samples = np.asarray(audio.samples, dtype=np.float32)
        if samples.size == 0:
            raise SystemExit(f"empty audio for {rel}: {ln['text']}")
        peak = float(np.max(np.abs(samples)))
        samples = samples / peak * 0.89 if peak > 0 else samples
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
            sf.write(tmp.name, samples, audio.sample_rate)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", tmp.name,
                 "-af", "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse",
                 "-ac", "1", "-ar", "24000", "-b:a", "40k", dst],
                check=True,
            )
        made += 1
    for rel in set(old) - set(manifest):
        p = os.path.join(out_dir, rel)
        if os.path.exists(p):
            os.remove(p)
    json.dump(manifest, open(manifest_path, "w", encoding="utf-8"), indent=0, sort_keys=True)
    print(f"{made} generated, {len(manifest) - made} kept, {len(manifest)} total")


if __name__ == "__main__":
    main()
