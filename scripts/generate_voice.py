import os
import time
from concurrent.futures import ThreadPoolExecutor
from gtts import gTTS

OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "packages", "web", "public", "voice")

RANK_NAMES = {
    3: "三",
    4: "四",
    5: "五",
    6: "六",
    7: "七",
    8: "八",
    9: "九",
    10: "十",
    11: "勾",
    12: "圈",
    13: "老K",
    14: "尖",
    15: "二",
    16: "小王",
    17: "大王",
}

CLIPS: dict[str, str] = {}

for r, name in RANK_NAMES.items():
    CLIPS[f"single_{r}"] = name
    if r <= 15:
        CLIPS[f"pair_{r}"] = f"对{name}"
        CLIPS[f"triple_{r}"] = f"三个{name}"

CLIPS.update(
    {
        "straight": "顺子",
        "double_straight": "连对",
        "bomb": "炸弹",
        "joker_bomb": "王炸",
        "414": "四幺四",
        "33568": "三三五六八",
        "cha": "岔",
        "dian": "点",
        "pass": "不出",
        "gouhuilai": "勾回来啦",
    }
)


def gen_one(item: tuple[str, str]) -> None:
    key, text = item
    path = os.path.join(OUT_DIR, f"{key}.mp3")
    if os.path.exists(path) and os.path.getsize(path) > 500:
        return
    for attempt in range(4):
        try:
            gTTS(text=text, lang="zh-CN").save(path)
            return
        except Exception:
            if attempt == 3:
                raise
            time.sleep(0.6 * (attempt + 1))


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    test_file = os.path.join(OUT_DIR, "test_gtts.mp3")
    if os.path.exists(test_file):
        os.remove(test_file)

    with ThreadPoolExecutor(max_workers=4) as ex:
        list(ex.map(gen_one, CLIPS.items()))

    files = [f for f in os.listdir(OUT_DIR) if f.endswith(".mp3")]
    total_kb = sum(os.path.getsize(os.path.join(OUT_DIR, f)) for f in files) / 1024
    print(f"Generated {len(files)} Mandarin female voice clips ({total_kb:.1f} KB total) in {OUT_DIR}")


if __name__ == "__main__":
    main()
