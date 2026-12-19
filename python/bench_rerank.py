"""Small, repeatable ranking check. Uses synthetic text and the installed encoder."""
from pathlib import Path
from unittest.mock import patch
from contextlib import nullcontext
import desktop_media as search

ROOT = Path(__file__).resolve().parents[1] / ".tools/recall"
CASES = [
    ("Atlas projesinin teslim tarihi nedir?", "Atlas projesinin teslim tarihi nedir?",
     "Atlas projesinin teslim tarihi 18 Eylül 2029 olarak kesinleşti."),
    ("When is the design review?", "When is the design review?",
     "The design review is on 24 August 2028."),
    ("How much is the annual subscription?", "Annual subscription. Annual subscription.",
     "The annual subscription costs 250 USD."),
    ("KUZ-18 toplantısı nerede?", "KUZ-180 toplantısı nerede? Ankara.",
     "KUZ-18 toplantısı İzmir'de yapılacak."),
    ("Senede kaç gün tatil yapabilirim?", "Yemek kartı ödemeleri ay sonunda yapılır.",
     "Çalışanların yıllık izin süresi 20 iş günüdür."),
    ("How much vacation time do employees get?", "The office opens at nine.",
     "Çalışanların yıllık izin süresi 20 iş günüdür."),
    ("What is the refund deadline?", "Refund deadline. Refund deadline.",
     "The refund deadline is 14 days after delivery."),
    ("Burs miktarı ne kadar?", "Burs miktarı ne kadar?",
     "Aylık burs miktarı 2500 TL olarak belirlendi."),
]


def run():
    encoder = search.Encoder(ROOT)
    for stage in ["initial", "reranked"]:
        if stage == "reranked" and not hasattr(search, "rerank"):
            continue
        correct = 0
        bypass = (patch.object(search, "rerank", lambda rows, *args: rows)
                  if stage == "initial" and hasattr(search, "rerank") else nullcontext())
        with bypass, patch.object(search, "Encoder", return_value=encoder):
            for i, (query, distractor, answer) in enumerate(CASES):
                texts = [distractor, "Contact the main office.", answer, "Ofis hafta sonu kapalıdır."]
                if i % 2:
                    texts.reverse()
                doc = {"name":"sample.pdf", "parts":list(enumerate(texts, 1))}
                hit = search.passages({"prompt":query, "files":[doc]}, ROOT)[0]
                assert hit["mode"] == "hybrid"
                correct += hit["text"] == answer
                print(stage, i+1, hit["text"])
        print(stage, correct, "/", len(CASES))


if __name__ == "__main__":
    run()
