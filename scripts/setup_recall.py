"""Install the pinned multilingual CPU encoder. Never run during chat."""
from pathlib import Path
from setup_engine import download

DEST = Path(__file__).resolve().parents[1] / ".tools" / "recall"
REPO = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
REVISION = "e8f8c211226b894fcb81acc59f3b34ba3efd5f42"
FILES = {
    "tokenizer.json": ("2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8", 9081518),
    "onnx/model_quint8_avx2.onnx": ("98a01d88b7de996cdea58c32ca71208c09968d143798814b2ea09d3439dc334f", 118453870),
}

if __name__ == "__main__":
    for name, (checksum, size) in FILES.items():
        download(f"https://huggingface.co/{REPO}/resolve/{REVISION}/{name}",
                 DEST / Path(name).name, checksum, size)
    print("CPU encoder installed.")
