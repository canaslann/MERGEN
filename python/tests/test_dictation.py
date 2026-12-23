import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import speech
from speech import RATE, Listener, language_of, own_voice, readable


class Words:
    """Stands in for the recognizer. Each second of speech reveals more words."""

    def __init__(self, script):
        self.script, self.length = script, 0

    def add(self, samples):
        self.length += np.count_nonzero(samples)

    def text(self):
        return " ".join(self.script.split()[:int(self.length / RATE * 4)])

    def settle(self):
        pass

    def language(self):
        return None

    def finish(self, settled=False):
        return self.script


class Model:
    english, last = None, "tr"

    def __init__(self, decode):
        self.hear_turkish = decode


def talk(seconds):
    return np.full(int(RATE * seconds), .2, dtype=np.float32)


def silence(seconds):
    return np.zeros(int(RATE * seconds), dtype=np.float32)


def run(script, audio, **options):
    ears = Listener(lambda w: bool(w[0]), lambda: Words(script))
    results = []
    for start in range(0, len(audio), 2560):
        results.append(ears.hear(audio[start:start + 2560], **options))
    return results


class Turns(unittest.TestCase):
    def finals(self, results):
        return [r["final"]["text"] for r in results if "final" in r]

    def test_one_sentence_is_one_message(self):
        results = run("Bugün hava nasıl olacak?", np.concatenate([silence(1), talk(1.5), silence(1.5)]))
        self.assertEqual(self.finals(results), ["Bugün hava nasıl olacak?"])
        self.assertTrue(any(r.get("partial") for r in results))

    def test_a_pause_after_and_does_not_end_the_turn(self):
        audio = np.concatenate([talk(1), silence(1.2), talk(1), silence(2)])
        self.assertEqual(len(self.finals(run("Bana bir hikaye ve", audio))), 1)

    def test_a_cough_sends_nothing(self):
        results = run("", np.concatenate([silence(.5), talk(.3), silence(2)]))
        self.assertEqual(self.finals(results), [])
        self.assertTrue(any(r.get("noise") for r in results))

    def test_echo_never_interrupts_but_words_do(self):
        spoken = "Bugün hava on sekiz derece ve açık."
        audio = np.concatenate([talk(2), silence(2)])
        echo = run("hava on sekiz derece", audio, spoken=spoken)
        self.assertFalse(any(r.get("interrupt") for r in echo))
        self.assertEqual(self.finals(echo), [])
        real = run("peki yarın nasıl olacak", audio, spoken=spoken)
        self.assertTrue(any(r.get("interrupt") for r in real))
        self.assertEqual(len(self.finals(real)), 1)
        self.assertTrue(any(r.get("interrupt") for r in run("dur dur dur dur", audio, spoken=spoken)))

    def test_dictation_keeps_going_through_pauses(self):
        ears = Listener(lambda w: bool(w[0]), lambda: Words("Birinci cümle. İkinci cümle."))
        self.assertNotIn("final", ears.hear(np.concatenate([talk(1), silence(5), talk(1)]), hold=True))
        self.assertEqual(ears.hear(silence(.1), hold=True, end=True)["final"]["text"], "Birinci cümle. İkinci cümle.")

    def test_a_finished_draft_is_not_decoded_twice(self):
        calls = []
        def decode(audio):
            calls.append(len(audio))
            return "Bugün hava nasıl?", 0
        ears = Listener(lambda w: bool(w[0]), lambda: speech.Hearing(Model(decode)))
        audio = np.concatenate([talk(1.5), silence(1.5)])
        results = [ears.hear(audio[i:i + 2560]) for i in range(0, len(audio), 2560)]
        self.assertEqual(self.finals(results), ["Bugün hava nasıl?"])
        self.assertLessEqual(len(calls), 4)

    def test_long_dictation_is_decoded_in_pieces(self):
        longest = []
        def decode(audio):
            longest.append(len(audio) / RATE)
            return "parça", 0
        hearing = speech.Hearing(Model(decode))
        for _ in range(12):
            for part in (talk(4), silence(.6)):
                for start in range(0, len(part), WINDOW := 512):
                    hearing.add(part[start:start + WINDOW])
                hearing.text()
        self.assertGreaterEqual(len(hearing.finish().split()), 3)
        self.assertLess(max(longest), 20)

    def test_quiet_microphone_reaches_the_detector_louder(self):
        seen = []
        def detect(window):
            seen.append(float(np.abs(window).max()))
            return seen[-1] > .2
        ears = Listener(detect, lambda: Words("Beni duyabiliyor musun?"))
        audio = np.concatenate([talk(1.5) * .15, silence(1.5)])
        results = [ears.hear(audio[i:i + 2560]) for i in range(0, len(audio), 2560)]
        self.assertEqual(self.finals(results), ["Beni duyabiliyor musun?"])

    def test_dictation_does_not_depend_on_the_detector(self):
        ears = Listener(lambda w: False, lambda: Words("Kısık sesle not."))
        ears.hear(talk(1), hold=True)
        self.assertEqual(ears.hear(silence(.1), hold=True, end=True)["final"]["text"], "Kısık sesle not.")

    def test_quiet_start_is_kept(self):
        heard = []
        class Keep(Words):
            def add(self, samples):
                heard.append(len(samples))
        ears = Listener(lambda w: bool(w[0]), lambda: Keep(""))
        ears.hear(np.concatenate([silence(1), talk(.2)]))
        self.assertGreaterEqual(heard[0], RATE * .4)


class Languages(unittest.TestCase):
    def test_measured_examples(self):
        # Text and certainty as both models returned them for real recordings.
        for lang, text, sure, other, other_sure in [
            ("tr", "Yaşlılara kim bakacak?", -.09, "Y bacak", -.6),
            ("tr", "Hayır.", -.19, "", -9),
            ("tr", "Makedonya'daki her ev ankete katılacak.", -.1, "Makedonyadaki her ev ankete katalacak", -.3),
            ("en", "Sağ ol.", -.17, "Stop", -.05),
            ("en", "Ben ki.", -.29, "Thank you", -.02),
            ("en", "Seni yıkılamayın.", -.36, "Can you hear me", -.03),
            ("en", "", -9, "What's the weather like today", -.02),
        ]:
            for last in ("tr", "en"):
                self.assertEqual(speech.choose(text, sure, other, other_sure, last), lang, other)


class Reading(unittest.TestCase):
    def test_turkish(self):
        for text, spoken in {
            "Saat 15:30'da": "Saat on beş otuzda.",
            "Saat 09:05": "Saat dokuz sıfır beş.",
            "23.12.2026 tarihinde": "yirmi üç Aralık iki bin yirmi altı tarihinde.",
            "%25 indirim": "yüzde yirmi beş indirim.",
            "Fiyatı 1.250 TL.": "Fiyatı bin iki yüz elli lira.",
            "3,5 km": "üç virgül beş kilometre.",
            "18°C ve açık": "on sekiz derece ve açık.",
            "3. sınıf": "üçüncü sınıf.",
            "2-3 gün": "iki ila üç gün.",
            "Merhaba (nasılsın)?": "Merhaba, nasılsın?",
            "**Önemli:** Dikkat et!": "Önemli: Dikkat et!",
            "1000000 kişi": "bir milyon kişi.",
        }.items():
            self.assertEqual(readable(text, "tr"), spoken, text)

    def test_english(self):
        for text, spoken in {
            "It costs $25.": "It costs twenty-five dollars.",
            "In 1969 and 2026": "In nineteen sixty-nine and twenty twenty-six.",
            "At 3:05": "At three oh five.",
            "3.14": "three point one four.",
            "1,250 people": "one thousand two hundred fifty people.",
            "50% off": "fifty percent off.",
            "the 3rd one": "the third one.",
        }.items():
            self.assertEqual(readable(text, "en"), spoken, text)

    def test_language(self):
        for text, lang in {"Bugün hava nasıl?": "tr", "What is the weather like?": "en", "Open the notepad": "en",
                           "Not defterini aç": "tr", "Python": "tr", "Tell me a story": "en"}.items():
            self.assertEqual(language_of(text), lang, text)

    def test_own_voice(self):
        self.assertEqual(own_voice("hava on sekiz", "Bugün hava on sekiz derece"), [])
        self.assertEqual(own_voice("yarın nasıl", "Bugün hava on sekiz derece"), ["yarın", "nasıl"])


if __name__ == "__main__":
    unittest.main()
