"""Opt-in desktop bridge integration test. Never write to personal chat or memory databases."""
import base64
import json
import os
import sqlite3
from contextlib import closing
import subprocess
import tempfile
from pathlib import Path

from check_chat_history import ROOT, chat_env


def check(home):
    path = home / "örnek metin.md"
    path.write_text("Deneme projesinin teslim tarihi 15 Temmuz 2031. Kod KAVUN-78.", encoding="utf8")
    with subprocess.Popen([ROOT / "target/release/examples/desktop_worker.exe"],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                          encoding="utf8", cwd=ROOT, env=chat_env(home)) as worker:
        def send(op, **args):
            print(op, flush=True)
            print(json.dumps(dict(op=op, **args),ensure_ascii=False),file=worker.stdin,flush=True)
            while True:
                line=worker.stdout.readline()
                assert line, "worker exited"
                data=json.loads(line)
                assert "error" not in data, data
                if data.get("done"):
                    return data["result"]
        try:
            for prompt,action in [("Gizli moda geç","private"),("Exit private mode","leave"),
                                  ("Hakkımda ne biliyorsun?","memory"),("Show my chats","search")]:
                assert send("chat",prompt=prompt)=={"action":action}
            assert not (home / "history.sqlite3").exists()
            if os.getenv("MERGEN_TEST_SEMANTIC"):
                policy = {"key":"rules", "name":"policy.pdf", "size":500, "parts":[
                    [1,"Ofis her sabah saat dokuzda açılır."],
                    [2,"Yemek kartı ödemeleri ay sonunda yapılır."],
                    [3,"Çalışanların yıllık izin süresi 20 iş günüdür."],
                    [4,"Toplantılar cuma günü yapılır."]]}
                hit = send("chat",private=True,files=[policy],
                           prompt="Senede kaç gün tatil yapabilirim?")["sources"][0]
                assert hit["mode"] == "hybrid" and hit["page"] == 3, hit
                print("Private hybrid search OK", hit)
            attachment = send("extract",name=path.name,key="sample",data=base64.b64encode(path.read_bytes()).decode())
            assert attachment["parts"][0][0]==1 and "KAVUN-78" in attachment["parts"][0][1]
            detail = send("chat",private=True,files=[attachment],prompt="Deneme kodu nedir?")
            assert detail["sources"][0]["name"]==path.name
            private_result = send("chat", private=True, analysis=True, files=[attachment],
                                  prompt="Özetle.")
            assert private_result["analysisVersion"] == 1 and not private_result.get("cached")
            offers = [dict(key=str(i),name=f"offer-{i}.md",size=32,
                           parts=[[1,f"Price: {price} EUR. Warranty: 12 months."]])
                      for i,price in enumerate([50,60,70,80])]
            compared = send("chat", private=True, compare=True,files=offers,
                            prompt="Compare the prices briefly. Which offer costs the least?")
            prices = compared["comparison"]["rows"][0]
            assert prices["kind"] == "different"
            assert [c["value"] for c in prices["cells"]] == ["50 EUR","60 EUR","70 EUR","80 EUR"]
            assert compared["tokens"] > 0 and not compared.get("cached")
            assert not (home / "history.sqlite3").exists()
            assert not (home / "documents.sqlite3").exists()
            assert not send("history")
            detail = send("chat",files=[attachment],prompt="Deneme kodunu yaz.")
            stored = send("open",id=detail["id"])[0]["meta"]
            assert stored["files"][0]["key"]=="sample" and stored["sources"]==detail["sources"]
            assert stored["files"][0]["indexed"] and "index" not in stored["files"][0]
            with closing(sqlite3.connect(home/"history.sqlite3")) as db:
                snapshot = json.loads(db.execute("SELECT snapshot FROM chat_files").fetchone()[0])
                assert snapshot["index"]["fts"]
            follow = send("chat",files=detail["files"],id=detail["id"],prompt="What is the deadline?")
            assert "2031" in follow["sources"][0]["text"]
            assert not send("delete",id=detail["id"])
            with closing(sqlite3.connect(home/"history.sqlite3")) as db:
                for table in ("chat_files","chat_sources"):
                    assert db.execute("SELECT count(*) FROM "+table).fetchone()==(0,)
            assert send("models")["rows"]
            assert send("auto",enabled=False)["enabled"] is False
            item=send("remember",label="Renk",value="Lacivert")["items"][0]
            assert send("remember",id=item["id"],label="Renk",value="Yeşil")["items"][0]["value"]=="Yeşil"
            assert not send("forget",id=item["id"])["items"]
            assert send("auto",enabled=True)["enabled"]
            doc=send("addFile",arg=str(path))["files"][0]
            assert "2031" in send("searchFile",arg="KAVUN-78")["hits"][0]["text"]
            assert send("askFile",arg="Teslim tarihi nedir?")["answer"]
            assert send("dropFile",arg=doc["id"])["challenge"]["action"]=="dropFile"
            assert not send("decision",approve=True)["files"] and path.exists()
            assert not send("history")
            text="Projemin adı Kuzey."
            chat=send("chat",prompt=text)
            assert chat["changed"] and send("memory")["items"]
            assert send("open",id=chat["id"])[0]["question"]==text
            assert send("search",arg="KUZEY")==[chat["id"]]
            assert send("chat",prompt="Bunu kaydetme. Sadece tamam yaz.",id=chat["id"])["unsaved"]
            send("private")
            send("chat",private=True,prompt="Gizli kod A-33. Sadece tamam yaz.")
            assert [row["count"] for row in send("history")]==[1]
            assert send("models")["loaded"]=="qwen-fast"
            assert not send("unload")["loaded"]
            assert not send("delete",id=chat["id"])
            print("Desktop bridge OK")
        finally:
            worker.stdin.close()
            worker.wait(timeout=15)


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        check(Path(tmp))
