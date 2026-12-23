"""Background digest lifecycle with deterministic local vectors and no GPU."""
from contextlib import closing
import importlib.util
from pathlib import Path
import sqlite3
import unittest

spec = importlib.util.spec_from_file_location(
    "recall_worker", Path(__file__).resolve().parents[1] / "recall_worker.py")
worker = importlib.util.module_from_spec(spec)
try:
    spec.loader.exec_module(worker)
except ModuleNotFoundError as exc:
    raise unittest.SkipTest(f"Optional recall dependency unavailable: {exc}") from exc


class DigestTests(unittest.TestCase):
    def test_migration_compaction_retirement_and_deletion(self):
        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript("""
                PRAGMA foreign_keys=ON;
                CREATE TABLE chats(id INTEGER PRIMARY KEY);
                CREATE TABLE turns(id INTEGER PRIMARY KEY, chat_id INTEGER REFERENCES chats ON DELETE CASCADE,
                    prompt TEXT, answer TEXT);
                CREATE TABLE turn_kinds(turn_id INTEGER PRIMARY KEY REFERENCES turns ON DELETE CASCADE, kind TEXT);
                CREATE TABLE turn_retired(turn_id INTEGER REFERENCES turns ON DELETE CASCADE);
                CREATE TABLE recall_v1(turn_id INTEGER REFERENCES turns ON DELETE CASCADE,
                    role INTEGER, part INTEGER, excerpt TEXT, embedding BLOB);
                CREATE TABLE recall_hidden(turn_id INTEGER PRIMARY KEY REFERENCES turns ON DELETE CASCADE);
                INSERT INTO chats VALUES(1);
            """)
            def insert(i, text, axis):
                vector = worker.np.zeros(384, "<f2")
                vector[axis] = 1
                db.execute("INSERT INTO turns(id,chat_id) VALUES(?,1)", (i,))
                db.execute("INSERT INTO recall_v1 VALUES(?,0,0,?,?)", (i, text, vector.tobytes()))

            insert(1, "We decided to use the blue room.", 0)
            insert(2, "The secret password is example.", 1)
            for i in range(3, 321):
                insert(i, "OK", 2)
            db.commit()
            index = worker.Index(db, None)
            while index.compact():
                pass
            def remembered():
                return [hit["turn"] for hit in index.summary(1, "Bu sohbeti özetle")["hits"]]

            self.assertIn(1, remembered())
            self.assertNotIn(2, remembered())
            self.assertLess(db.execute("SELECT count(*) FROM recall_digest").fetchone()[0], 42)
            db.execute("INSERT INTO recall_hidden VALUES(1)")
            self.assertNotIn(1, remembered())
            insert(321, "Yeni bir hedef belirledik.", 3)
            while index.compact():
                pass
            self.assertIn(321, remembered())
            self.assertNotIn(1, remembered())
            # Actions are recapped without becoming part of the digest.
            insert(322, "Notlar klasörü oluştur", 4)
            db.execute("UPDATE turns SET prompt='Notlar klasörü oluştur',answer='Notlar klasörünü oluşturdum.' WHERE id=322")
            db.execute("INSERT INTO turn_kinds VALUES(322,'action')")
            db.execute("INSERT INTO recall_hidden VALUES(322)")
            while index.compact():
                pass
            hits = index.summary(1, "Bu sohbeti özetle")["hits"]
            self.assertEqual([h["role"] for h in hits if h["turn"] == 322], [2])
            self.assertFalse(db.execute("SELECT 1 FROM recall_digest WHERE turn_id=322").fetchall())
            db.execute("DELETE FROM chats")
            self.assertEqual(db.execute("SELECT count(*) FROM recall_digest").fetchone()[0], 0)
            self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())

class SearchTests(unittest.TestCase):
    def test_web_questions_answer_only_questions_about_earlier_chats(self):
        class Encoder:
            """Texts about the same subject share an axis."""
            def encode(self, texts):
                rows = worker.np.zeros((len(texts), 384), worker.np.float32)
                for row, text in zip(rows, texts):
                    row[0 if "teleskop" in text.lower() else 1] = 1
                return rows

        with closing(sqlite3.connect(":memory:")) as db:
            db.executescript("""
                CREATE TABLE chats(id INTEGER PRIMARY KEY);
                CREATE TABLE turns(id INTEGER PRIMARY KEY, chat_id INTEGER, prompt TEXT, answer TEXT);
                CREATE TABLE turn_kinds(turn_id INTEGER PRIMARY KEY, kind TEXT);
                CREATE TABLE recall_v1(turn_id INTEGER, role INTEGER, part INTEGER, excerpt TEXT, embedding BLOB,
                    PRIMARY KEY(turn_id,role,part));
                CREATE TABLE recall_hidden(turn_id INTEGER PRIMARY KEY);
                INSERT INTO chats VALUES(1),(2);
                INSERT INTO turns VALUES(1,1,'Teleskop nedir?','Uzağı gösteren araç [1].');
                INSERT INTO turns VALUES(2,1,'Teleskop klasörü aç','Klasörü oluşturdum.');
                INSERT INTO turn_kinds VALUES(1,'web'),(2,'action');
                INSERT INTO recall_hidden VALUES(2);
            """)
            index = worker.Index(db, Encoder())
            index.extend()
            ask = dict(query="Geçen teleskop konusu neydi?", archive=True, explicit=True, active=2, recent=0)
            hits = index.search(ask)["hits"]
            self.assertEqual([(h["turn"], h["reply"]) for h in hits], [(1, "Uzağı gösteren araç [1].")])
            self.assertEqual(index.search({**ask, "query": "Bir teleskop almalı mıyım?", "explicit": False})["hits"], [])

