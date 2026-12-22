import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from desktop_media import speech_audio, transcribe_speech, speech_like


class SpeechTests(unittest.TestCase):
    def test_quiet_speech_and_pauses(self):
        import numpy as np
        quiet = np.tile(np.array([32, -32], dtype=np.int16), 5000)
        audio = speech_audio(np.pad(quiet, (48000, 64000)))
        self.assertGreater(abs(audio).max(), .01)
        self.assertLess(len(audio), 32000)

    def test_silence_and_click(self):
        import numpy as np
        data = np.zeros(16000, dtype=np.int16)
        self.assertIsNone(speech_audio(data))
        data[100] = 32000
        self.assertIsNone(speech_audio(data))

    def test_ambiguous_language(self):
        engine = Mock()
        engine.auto_detect_language.return_value = (("zh", .3), {"tr":.155, "en":.009})
        engine.transcribe.side_effect = [[SimpleNamespace(text="Merhaba")], [SimpleNamespace(text="Hello")]]
        result = transcribe_speech(engine, None)
        self.assertEqual(result, {"language":"tr", "text":"Merhaba", "alternative":"Hello","review":True})
        self.assertEqual([c.kwargs["language"] for c in engine.transcribe.call_args_list], ["tr", "en"])

    def test_confident_language_only_decoded_once(self):
        engine = Mock()
        engine.auto_detect_language.return_value = (("en", .98), {"tr":.001, "en":.98})
        engine.transcribe.return_value = [SimpleNamespace(text="Hi there",probability=.88)]
        self.assertEqual(transcribe_speech(engine, None), {"language":"en", "text":"Hi there"})
        engine.transcribe.assert_called_once_with(None, language="en", translate=False, extract_probability=True)

    def test_noise_and_tone(self):
        import numpy as np
        for samples in [np.random.default_rng(12).normal(0,3000,32000), np.sin(np.arange(32000)*.16)*6000]:
            self.assertFalse(speech_like(speech_audio(samples.astype(np.int16))))

    def test_suspect_phrases(self):
        engine=Mock()
        engine.auto_detect_language.return_value=(("tr",.9),{"tr":.9,"en":.02})
        for text,confidence in [("Altyazı M.K.",.95),("İzlediğiniz için teşekkürler.",.9),("hesap makinesini aç",.2)]:
            engine.transcribe.return_value=[SimpleNamespace(text=text,probability=confidence)]
            self.assertTrue(transcribe_speech(engine,None)["review"])
