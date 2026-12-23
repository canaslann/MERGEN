"""Local speech in both directions: turn taking, dictation and the spoken voice.

Runs as one warm helper process. Models live in .tools/speech and nothing here
opens a microphone or a network connection.
"""
import base64
import io
import json
import re
import sys
import threading
import time
import wave
from collections import deque
from pathlib import Path

RATE = 16000
WINDOW = 512                       # Silero looks at 32 ms at a time.
FRAME = WINDOW / RATE
LEAD = 16                          # Half a second kept from before the first sound.
VOICES = {"deep": 6, "clear": 7, "calm": 9}


# --- Words ------------------------------------------------------------------

ENGLISH = set("the is are was were you your what how when where why who can could would please and of to in my me it "
              "this that i i'm do does did open tell show yes no hello thanks thank stop with for on have has will not".split())
TURKISH = set("ve bir bu şu ne nasıl neden nerede kim için ile ben sen bana sana var yok mı mi mu mü mısın misin musun "
              "müsün evet hayır tamam lütfen bugün yarın dün saat çok daha ama gibi kadar olan aç kapat dur anlat söyle "
              "merhaba selam değil şimdi sonra önce hangi kaç benim senin".split())


def lower(text):
    return text.replace("İ", "i").replace("I", "ı" if re.search("[ğşıçöüĞŞİÇÖÜ]", text) else "i").lower()


def language_of(text, fallback="tr"):
    words = re.findall(r"[^\W\d_]+(?:'[^\W\d_]+)?", lower(text))
    turkish = sum((w in TURKISH) + bool(re.search("[ğşıçöü]", w)) for w in words)
    english = sum((w in ENGLISH) + bool(re.search("[wqx]|^th", w)) for w in words)
    return fallback if turkish == english else "tr" if turkish > english else "en"


ONES = {"tr": "sıfır bir iki üç dört beş altı yedi sekiz dokuz".split(),
        "en": ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen "
               "seventeen eighteen nineteen").split()}
TENS = {"tr": " on yirmi otuz kırk elli altmış yetmiş seksen doksan".split(" "),
        "en": "  twenty thirty forty fifty sixty seventy eighty ninety".split(" ")}
MONTHS = "Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık".split()
ORDINALS = {"bir": "birinci", "iki": "ikinci", "üç": "üçüncü", "dört": "dördüncü", "beş": "beşinci", "altı": "altıncı",
            "yedi": "yedinci", "sekiz": "sekizinci", "dokuz": "dokuzuncu", "on": "onuncu", "yirmi": "yirminci",
            "otuz": "otuzuncu", "kırk": "kırkıncı", "elli": "ellinci", "altmış": "altmışıncı", "yetmiş": "yetmişinci",
            "seksen": "sekseninci", "doksan": "doksanıncı", "yüz": "yüzüncü", "bin": "bininci"}


def number(value, lang):
    """Spell an integer below one quadrillion."""
    if value >= 10 ** 15:
        return " ".join(ONES[lang][int(d)] for d in str(value))
    if value == 0:
        return ONES[lang][0]
    names = ["", "bin", "milyon", "milyar", "trilyon"] if lang == "tr" else ["", "thousand", "million", "billion", "trillion"]
    groups = []
    for name in names:
        value, part = divmod(value, 1000)
        if not part:
            continue
        words = []
        if part >= 100:
            words += (["yüz"] if part < 200 else [ONES["tr"][part // 100], "yüz"]) if lang == "tr" else [ONES["en"][part // 100], "hundred"]
        rest = part % 100
        if lang == "tr":
            words += [w for w in (TENS["tr"][rest // 10], ONES["tr"][rest % 10] if rest % 10 else "") if w]
        elif rest >= 20:
            words.append(TENS["en"][rest // 10] + ("-" + ONES["en"][rest % 10] if rest % 10 else ""))
        elif rest:
            words.append(ONES["en"][rest])
        if lang == "tr" and name == "bin" and part == 1:
            words = []
        groups.insert(0, " ".join([*words, name]).strip())
    return " ".join(groups)


def spell(token, lang):
    """Read one written number, with its own decimal and thousands marks."""
    point, comma = (",", ".") if lang == "tr" else (".", ",")
    if re.fullmatch(r"\d{1,3}(?:" + re.escape(comma) + r"\d{3})+(?:" + re.escape(point) + r"\d+)?", token):
        token = token.replace(comma, "")
    parts = re.split(r"[.,]", token)
    if len(parts) == 2 and all(parts):
        whole, rest = parts
        digits = " ".join(ONES[lang][int(d)] for d in rest) if lang == "en" or rest[0] == "0" or len(rest) > 3 else number(int(rest), lang)
        return f"{number(int(whole), lang)} {'virgül' if lang == 'tr' else 'point'} {digits}"
    spoken = " ".join(" ".join(ONES[lang][int(d)] for d in p) if len(p) > 1 and p[0] == "0" else number(int(p), lang) for p in parts if p)
    return spoken


def readable(text, lang):
    """Write out what a voice model misreads: numbers, dates, units and signs."""
    value = r"\d+(?:[.,]\d+)*"
    def say(match, group=1):
        return spell(match.group(group), lang)
    text = text.replace("’", "'").replace("\u00a0", " ")
    text = re.sub(r"(?<![\w.,)])[-−](?=\d)", "eksi " if lang == "tr" else "minus ", text)
    if lang == "tr":
        text = re.sub(r"\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b", lambda m: f"{number(int(m[1]), lang)} {MONTHS[int(m[2]) - 1]} "
                      f"{number(int(m[3]), lang)}" if 1 <= int(m[2]) <= 12 else m[0], text)
        text = re.sub(r"%\s?(" + value + ")", lambda m: "yüzde " + say(m), text)
        text = re.sub("(" + value + r")\s?%", lambda m: "yüzde " + say(m), text)
        text = re.sub(r"\b(\d+)\. (?=[a-zçğıöşü])", lambda m: re.sub(r"\S+$", lambda w: ORDINALS.get(w[0], w[0] + "."), number(int(m[1]), lang)) + " ", text)
        units = {"₺": "lira", "TL": "lira", r"\$": "dolar", "€": "avro", "°C": "derece", "°": "derece", "km/sa": "kilometre bölü saat",
                 "km": "kilometre", "cm": "santimetre", "mm": "milimetre", "kg": "kilogram", "GB": "gigabayt", "MB": "megabayt",
                 "TB": "terabayt", "sn": "saniye", "dk": "dakika", "m": "metre", "g": "gram"}
        for short, long in {"vb.": "ve benzeri", "vs.": "vesaire", "örn.": "örneğin", "Örn.": "Örneğin", "Dr.": "Doktor", "Prof.": "Profesör",
                            "bkz.": "bakınız"}.items():
            text = text.replace(short, long)
    else:
        text = re.sub(r"\$\s?(" + value + ")", lambda m: say(m) + " dollars", text)
        text = re.sub(r"€\s?(" + value + ")", lambda m: say(m) + " euros", text)
        text = re.sub("(" + value + r")\s?%", lambda m: say(m) + " percent", text)
        text = re.sub(r"\b(1[1-9]|20)(\d\d)\b(?![.,:]\d)", lambda m: number(int(m[1]), lang) + " " + (
            "hundred" if m[2] == "00" else "oh " + ONES["en"][int(m[2])] if m[2][0] == "0" else number(int(m[2]), lang)) if not m[0].startswith("200")
            else number(int(m[0]), lang), text)
        text = re.sub(r"\b(\d+)(?:st|nd|rd|th)\b", lambda m: {1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth", 8: "eighth", 9: "ninth",
                      12: "twelfth", 20: "twentieth"}.get(int(m[1]), number(int(m[1]), lang) + "th"), text)
        units = {"°C": "degrees", "°": "degrees", "km/h": "kilometers per hour", "km": "kilometers", "cm": "centimeters", "mm": "millimeters",
                 "kg": "kilograms", "GB": "gigabytes", "MB": "megabytes", "TB": "terabytes", "ms": "milliseconds"}
    for short, long in units.items():
        text = re.sub("(" + value + r")\s?" + short + r"(?!\w)", lambda m: m[1] + " " + long, text)
    text = re.sub(r"\b(\d{1,2}):(\d\d)(?::\d\d)?\b(?:'(?=[a-zçğıöşü]))?", lambda m: number(int(m[1]), lang) + (
        "" if m[2] == "00" else (" sıfır " if lang == "tr" else " oh ") + ONES[lang][int(m[2])] if m[2][0] == "0" else " " + number(int(m[2]), lang)), text)
    text = re.sub(r"(?<=\d)\s?[–-]\s?(?=\d)", " ila " if lang == "tr" else " to ", text)
    # "15'te" is one spoken word.
    text = re.sub("(" + value + r")'(?=[a-zçğıöşü])", lambda m: say(m), text)
    text = re.sub("(" + value + ")", lambda m: f" {say(m)} ", text)
    signs = {"&": " ve ", "+": " artı ", "=": " eşittir ", "@": " et ", "/": " "} if lang == "tr" else {
        "&": " and ", "+": " plus ", "=": " equals ", "@": " at ", "/": " "}
    for sign, word in signs.items():
        text = text.replace(sign, word)
    text = re.sub(r"\bMERGEN\b", "Mergen", text)
    text = re.sub(r"[*_#`~^<>{}\[\]|\\\"“”«»•→]|[\U0001F000-\U0001FFFF\u2600-\u27BF\uFE0F]", " ", text)
    text = re.sub(r"\s*[()]\s*", ", ", text)
    text = re.sub(r"\s+", " ", re.sub(r"\s+([,.!?;:])", r"\1", text))
    text = re.sub(r"[,;:]+(?=[,.!?;:])", "", text).strip(" ,;:-–")
    if text and text[-1] not in ".!?…":
        text += "."
    return text


# --- Listening --------------------------------------------------------------

STOPS = {"dur", "sus", "stop", "bekle", "wait", "tamam", "yeter", "hayır", "enough", "mergen", "iptal", "cancel"}


def content(text):
    return re.findall(r"[^\W_]+", lower(text))


def own_voice(heard, spoken):
    """How many of the heard words are not just our own voice coming back."""
    said = content(spoken)
    known = set(said)
    def near(word):
        return word in known or len(word) > 3 and any(w.startswith(word[:4]) for w in known)
    return [w for w in content(heard) if not near(w)]


class Listener:
    """Follow one microphone. Decide when a person starts and finishes talking.

    `detect(window)` tells whether 32 ms contain speech. `recognize()` returns an
    object with add(samples), text() and finish().
    """

    def __init__(self, detect, recognize, reset=lambda: None):
        self.detect, self.recognize, self.reset_detector = detect, recognize, reset
        self.clear()

    def clear(self):
        self.reset_detector()
        self.peak = getattr(self, "peak", .05)
        self.rest = None
        self.lead = deque(maxlen=LEAD)
        self.stream = None
        self.loud = self.quiet = self.length = 0
        self.barged = self.settled = False
        self.voiced = 0

    def patience(self, text):
        """Silence that ends a turn. A finished sentence needs less of it."""
        if not text:
            return 1.1
        # "Bana şunu ve", "I want to": the person is still thinking.
        last = (content(text) or [""])[-1]
        if last in {"ve", "ama", "için", "ile", "bir", "şey", "yani", "ıı", "and", "but", "to", "the", "a", "or", "um"}:
            return 1.5
        return .65 if re.search(r"[.?!…]$", text.strip()) else .95

    def hear(self, samples, spoken="", hold=False, end=False):
        """Feed audio. `spoken` is what the assistant is saying right now."""
        import numpy as np
        audio = samples if self.rest is None else np.concatenate([self.rest, samples])
        count = len(audio) // WINDOW
        self.rest = audio[count * WINDOW:]
        result = {"speech": False, "partial": ""}
        for index in range(count):
            window = audio[index * WINDOW:(index + 1) * WINDOW]
            # The detector misses quiet microphones. Lift them to normal level.
            self.peak = max(self.peak * .992, float(np.abs(window).max()))
            speech = self.detect(window * min(12., max(1., .6 / max(self.peak, 1e-3))))
            if self.stream is None and not hold:
                self.lead.append(window)
                self.loud = self.loud + 1 if speech else 0
                # Our own voice leaks into the microphone. Ask for a bit more then.
                if self.loud < (6 if spoken else 3):
                    continue
                self.begin(np.concatenate(list(self.lead)))
                continue
            if self.stream is None:
                self.begin(window)
            else:
                self.stream.add(window)
            self.length += 1
            self.voiced += bool(speech)
            self.quiet = 0 if speech else self.quiet + 1
            if speech:
                self.settled = False
            if hold:
                continue
            # Decode while waiting for the pause to be long enough. The reply
            # can then start right away.
            if self.quiet == 9:
                self.stream.settle()
                self.settled = True
            if self.quiet % 5 == 4 or self.length * FRAME > 45:
                text = self.stream.text()
                if self.quiet * FRAME >= self.patience(text) or self.length * FRAME > 45:
                    return self.finish(spoken)
        if hold and end:
            if self.stream is None:
                return {"error": "noSpeech"}
            return self.finish("", True)
        if self.stream is not None:
            text = self.stream.text()
            result.update(speech=True, partial=text)
            if spoken and not self.barged:
                fresh = own_voice(text, spoken)
                self.barged = len(fresh) >= 2 or bool(STOPS & set(fresh))
                result["maybe"] = bool(fresh)
            result["interrupt"] = self.barged
        return result

    def begin(self, audio):
        self.stream = self.recognize()
        self.stream.add(audio)
        self.quiet = self.length = self.voiced = 0
        self.barged = self.settled = False
        self.lead.clear()

    def finish(self, spoken, hold=False):
        text = self.stream.finish(self.settled).strip()
        language = self.stream.language()
        barged = self.barged or not spoken
        fresh = own_voice(text, spoken) if spoken else content(text)
        barged = barged or len(fresh) >= 2 or bool(STOPS & set(fresh))
        voiced = self.voiced * FRAME if not hold else 1
        self.clear()
        words = content(text)
        # Coughs, keys and our own echo end here without a message.
        if not words or not barged or voiced < .06:
            return {"speech": False, "partial": "", "noise": True}
        return {"speech": False, "partial": "", "final": tidy(text, language)}


def tidy(text, language=None):
    language = language or language_of(text)
    text = re.sub(r"<[a-z]{2}(?:-[A-Z]{2})?>", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = text[:1].upper().replace("I", "İ" if language == "tr" and text[:1] == "i" else "I") + text[1:]
    return {"text": text, "language": language}


# --- Models -----------------------------------------------------------------

SURE = -.05        # At least this certain, the Turkish text is taken as it is.


class Ears:
    """One small model for Turkish, a larger one for English.

    The Turkish model answers within a few hundredths of a second and shows in
    its own certainty when a sentence was not Turkish. Only then the English
    model listens to the same audio.
    """

    def __init__(self, root):
        sys.path.insert(0, str(root))
        import numpy as np
        import sherpa_onnx as so
        self.so, self.root = so, root
        folder = root / "ufakzeka-kulak"
        self.turkish = so.OfflineRecognizer.from_transducer(
            encoder=str(folder / "encoder.int8.onnx"), decoder=str(folder / "decoder.int8.onnx"),
            joiner=str(folder / "joiner.int8.onnx"), tokens=str(folder / "tokens.txt"),
            num_threads=2, model_type="nemo_transducer", decoding_method="greedy_search")
        config = so.VadModelConfig()
        config.silero_vad.model = str(root / "silero_vad.onnx")
        config.silero_vad.threshold = .5
        config.silero_vad.min_silence_duration = .1
        config.silero_vad.min_speech_duration = .03
        config.sample_rate = RATE
        self.vad = so.VadModel.create(config)
        # The first call prepares the graphs. Do it before the person speaks.
        self.hear_turkish(np.zeros(RATE, dtype=np.float32))
        # Turkish works at once. English joins a few seconds later.
        self.english = None
        self.loading = threading.Thread(target=self.load_english, daemon=True)
        self.loading.start()
        self.last = "tr"

    def load_english(self):
        import numpy as np
        try:
            folder = next(self.root.glob("sherpa-onnx-nemotron-3.5-*"))
            english = self.so.OnlineRecognizer.from_transducer(
                tokens=str(folder / "tokens.txt"), encoder=str(folder / "encoder.int8.onnx"),
                decoder=str(folder / "decoder.int8.onnx"), joiner=str(folder / "joiner.int8.onnx"), num_threads=4)
            English(english).follow(np.zeros(RATE, dtype=np.float32), True)
            self.english = english
        except Exception as error:
            print("english", repr(error), file=sys.stderr, flush=True)

    def hear_turkish(self, audio):
        import numpy as np
        stream = self.turkish.create_stream()
        stream.accept_waveform(RATE, np.concatenate([np.zeros(RATE // 5, np.float32), audio, np.zeros(RATE * 3 // 10, np.float32)]))
        self.turkish.decode_stream(stream)
        return stream.result.text.strip(), certainty(stream.result.ys_log_probs)

    def recognize(self):
        return Hearing(self)


class English:
    """Follow one turn as it grows. Every sound is processed only once."""

    def __init__(self, engine):
        import numpy as np
        self.engine, self.size = engine, 0
        self.stream = engine.create_stream()
        self.stream.set_option("language", "en")
        self.stream.accept_waveform(RATE, np.zeros(RATE * 3 // 10, np.float32))

    def follow(self, audio, end=False):
        """`audio` is the whole turn so far. The silence at the end of a turn
        brings out the last word and does no harm if the person goes on."""
        import numpy as np
        self.stream.accept_waveform(RATE, audio[self.size:].copy())
        self.size = len(audio)
        if end:
            self.stream.accept_waveform(RATE, np.zeros(RATE * 4 // 5, np.float32))
        while self.engine.is_ready(self.stream):
            self.engine.decode_stream(self.stream)
        return self.engine.get_result(self.stream), certainty(self.engine.ys_probs(self.stream))


def certainty(chances):
    chances = list(chances)
    return sum(chances) / len(chances) if chances else -9.


def choose(text, sure, other, other_sure, last):
    """Pick the language of a sentence the Turkish model was unsure about.

    Told to expect English, the English model returns nothing or fragments for
    Turkish speech. Checked on 104 recordings, see ROADMAP.md.
    """
    if not content(other):
        return "tr"
    if not content(text):
        return "en"
    if re.search("[ğşıçöüĞŞİÇÖÜ]", other):
        return "tr"
    lead = other_sure - sure + (.05 if last == "en" else 0)
    if language_of(other, "") == "en":
        lead += .3
    return "en" if lead > .1 else "tr"


class Hearing:
    """Collect one turn. Long dictation is closed piece by piece at pauses."""

    PIECE = 14                     # Seconds after which a pause closes a piece.

    def __init__(self, ears):
        self.ears = ears
        self.done, self.parts, self.size = [], [], 0
        self.draft, self.drafted, self.english = "", 0, None
        self.still, self.loudest = 0, 0.
        self.rest_until = 0.

    def add(self, samples):
        import numpy as np
        self.parts.append(samples)
        self.size += len(samples)
        for start in range(0, len(samples), WINDOW):
            level = float(np.sqrt(np.mean(samples[start:start + WINDOW] ** 2))) if len(samples) else 0
            self.loudest = max(self.loudest * .9995, level)
            self.still = self.still + 1 if level < self.loudest * .12 else 0
        if self.size > RATE * self.PIECE and self.still >= 8 or self.size > RATE * 28:
            self.settle()
            if self.draft:
                self.done.append(self.draft)
            self.parts, self.size, self.draft, self.drafted, self.english = [], 0, "", 0, None

    def text(self):
        """A draft for the caption. Long pieces are refreshed less often."""
        due = self.size - self.drafted >= RATE * max(.6, self.size / RATE * .15)
        # On a busy or hot computer, drafts must not delay the final text.
        if due and time.monotonic() >= self.rest_until:
            begin = time.monotonic()
            self.settle(draft=True)
            self.rest_until = time.monotonic() + 2 * (time.monotonic() - begin)
        return " ".join([*self.done, self.draft]).strip()

    def settle(self, draft=False):
        import numpy as np
        if not self.parts:
            return
        ears, audio = self.ears, np.concatenate(self.parts)
        self.parts, self.drafted = [audio], self.size
        peak = float(np.abs(audio).max())
        text, sure = ears.hear_turkish(audio * min(20., .7 / peak) if peak > 1e-4 else audio)
        lang = "tr"
        # Captions tolerate more doubt. A second pass each time would be slow.
        if not text or sure < (-.25 if draft else SURE):
            if ears.english is None and not draft:
                ears.loading.join(20)
            if ears.english is not None:
                self.english = self.english or English(ears.english)
                other, other_sure = self.english.follow(audio, not draft)
                lang = choose(text, sure, other, other_sure, ears.last)
                text = text if lang == "tr" else other
        self.draft = text
        if not draft and text:
            ears.last = lang

    def language(self):
        return self.ears.last

    def finish(self, settled=False):
        """`settled` means that nothing was said since the last full pass."""
        if not settled:
            self.settle()
        return " ".join([*self.done, self.draft]).strip()


def full_speed():
    """Windows 11 slows down programs without a visible window. Speech has to
    keep up with real time, so opt out for this process only."""
    if sys.platform != "win32":
        return
    import ctypes

    class State(ctypes.Structure):
        _fields_ = [("version", ctypes.c_ulong), ("control", ctypes.c_ulong), ("state", ctypes.c_ulong)]

    kernel = ctypes.WinDLL("kernel32")
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    kernel.SetProcessInformation.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong]
    state = State(1, 1, 0)
    kernel.SetProcessInformation(kernel.GetCurrentProcess(), 4, ctypes.byref(state), ctypes.sizeof(state))


class Mouth:
    def __init__(self, root):
        sys.path.insert(0, str(root))
        import sherpa_onnx as so
        folder = next(root.glob("sherpa-onnx-supertonic-3-*"))
        names = {"duration_predictor": "duration_predictor.int8.onnx", "text_encoder": "text_encoder.int8.onnx",
                 "vector_estimator": "vector_estimator.int8.onnx", "vocoder": "vocoder.int8.onnx",
                 "tts_json": "tts.json", "unicode_indexer": "unicode_indexer.bin", "voice_style": "voice.bin"}
        self.so = so
        self.engine = so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(
            supertonic=so.OfflineTtsSupertonicModelConfig(**{k: str(folder / v) for k, v in names.items()}),
            num_threads=2, provider="cpu")))
        self.steps = 8
        self.speak("Hazır.", "tr")

    def speak(self, text, lang, voice="deep"):
        import numpy as np
        setting = self.so.GenerationConfig()
        setting.sid, setting.num_steps, setting.speed = VOICES.get(voice, VOICES["deep"]), self.steps, .95
        # Assign the whole map. Item assignment changes a copy and is lost.
        setting.extra = {"lang": lang}
        begin = time.monotonic()
        sound = self.engine.generate(text, setting)
        audio = np.array(sound.samples, dtype=np.float32)
        # A gap between sentences is worse than slightly rougher sound.
        share = (time.monotonic() - begin) / max(.1, len(audio) / sound.sample_rate)
        self.steps = 4 if share > .6 else 6 if share > .4 else 8
        return audio, sound.sample_rate


def sound_file(audio, rate):
    """Even loudness, short margins and no clicks at the edges."""
    import numpy as np
    if not len(audio):
        raise ValueError("audio")
    loud = np.flatnonzero(np.abs(audio) > .01)
    if len(loud):
        audio = audio[max(0, loud[0] - rate // 50):loud[-1] + rate // 14].copy()
    level = float(np.sqrt(np.mean(audio ** 2)))
    audio = audio * min(.1 / max(level, 1e-4), .94 / max(float(np.abs(audio).max()), 1e-4))
    edge = min(rate // 100, len(audio) // 2)
    audio[:edge] *= np.linspace(0, 1, edge)
    audio[-edge:] *= np.linspace(1, 0, edge)
    data = io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes((audio * 32767).astype("<i2").tobytes())
    return base64.b64encode(data.getvalue()).decode()


class Server:
    def __init__(self, root):
        self.root = root / "speech"
        self.parts, self.failed = {}, {}
        self.listener = None
        self.jobs = {name: threading.Thread(target=self.load, args=(name, kind), daemon=True)
                     for name, kind in (("ears", Ears), ("mouth", Mouth))}
        for job in self.jobs.values():
            job.start()

    def load(self, name, kind):
        try:
            self.parts[name] = kind(self.root)
        except Exception as error:
            self.failed[name] = repr(error)
            print(name, repr(error), file=sys.stderr, flush=True)

    def part(self, name):
        self.jobs[name].join()
        return self.parts.get(name)

    def handle(self, req):
        import numpy as np
        if req["op"] == "speak":
            mouth = self.part("mouth")
            if mouth is None:
                return {"error": "voiceMissing"}
            lang = req.get("lang") if req.get("lang") in ("tr", "en") else "tr"
            text = readable(str(req.get("text") or "")[:1500], lang)
            if not re.search(r"\w", text):
                return {"error": "noSpeech"}
            audio, rate = mouth.speak(text, lang, req.get("voice"))
            return {"audio": sound_file(audio, rate), "voice": "Supertonic", "seconds": round(len(audio) / rate, 2)}
        if req["op"] not in ("hear", "dictate"):
            return {"error": "voiceMissing"}
        data = np.frombuffer(base64.b64decode(req.get("data") or "", validate=True), dtype="<i2")
        samples = data.astype(np.float32) / 32768
        ears = self.part("ears")
        if ears is None:
            return {"error": "voiceMissing"}
        if self.listener is None:
            self.listener = Listener(ears.vad.is_speech, ears.recognize, ears.vad.reset)
        if req.get("start") or req["op"] == "dictate":
            self.listener.clear()
        whole = req["op"] == "dictate"
        result = self.listener.hear(samples, str(req.get("spoken") or ""), whole or bool(req.get("hold")), whole or bool(req.get("end")))
        if whole or req.get("hold") and req.get("end"):
            return result.get("final") or {"error": "noSpeech"}
        return result


def speech_server(root):
    full_speed()
    server = Server(Path(root))
    for line in sys.stdin.buffer:
        try:
            result = server.handle(json.loads(line))
        except Exception as error:
            print(repr(error), file=sys.stderr, flush=True)
            result = {"error": "noSpeech"}
        print(json.dumps(result), flush=True)
        del line, result
