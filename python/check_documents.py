"""Live GPU, PDF and multilingual retrieval checks with isolated temporary data."""
import sqlite3
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from check_chat_history import ROOT, run

sys.path.insert(0, str(ROOT / ".tools" / "documents"))
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject


def create_pdf(path):
    writer = PdfWriter()
    writer.add_blank_page(width=600, height=800)
    page = writer.add_blank_page(width=600, height=800)
    font = DictionaryObject({NameObject(k): NameObject(v) for k, v in [
        ("/Type", "/Font"), ("/Subtype", "/Type1"), ("/BaseFont", "/Helvetica")]})
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 12 Tf 40 600 Td (The vehicle has a fuel tank capacity of 55 liters.) Tj ET")
    page.replace_contents(content)
    writer.write(path)


with TemporaryDirectory() as tmp:
    home = Path(tmp) / "history"
    doc = Path(tmp) / "deneme dosyası.md"
    doc.write_text("Yer istasyonunun teslim tarihi 17 Mart 2027. Proje kodu KAVUN-482.", encoding="utf8")
    pdf = Path(tmp) / "vehicle.pdf"
    create_pdf(pdf)
    out = run(home, f'/belge ekle "{doc}"', f'/belge ekle "{pdf}"', "/belge liste",
              "/belge ara Otomobile ne kadar benzin sığar?",
              "/belge sor Yer istasyonunun teslim tarihi nedir?", "/belge sor zürafa",
              "/belge sil 2", "/belge ara fuel", "/gizli", "/belge liste")
    assert "vehicle.pdf (s. 2," in out and "55 liters" in out
    assert "17 Mart 2027" in out.split("MERGEN  > ")[-1]
    assert out.count("eşleşme yok") == 2 and "dizini kapalı" in out
    assert "Yalnızca kelime" not in out
    with sqlite3.connect(home / "history.sqlite3") as db:
        assert not db.execute("SELECT COUNT(*) FROM turns").fetchone()[0]
    db.close()
    with sqlite3.connect(home / "documents.sqlite3") as db:
        assert db.execute("SELECT doc, length(embedding) FROM vectors_v1").fetchall() == [(1, 1536)]
    db.close()
    assert pdf.exists()
