"""Offline tests that persona mode keeps the persona out of the blind step."""
import json
import unittest
from unittest import mock

import LLM

TELEMETRY = json.loads(LLM.EXAMPLE_TELEMETRY_1)


class PersonaActivity(unittest.TestCase):
    def generate(self, q3):
        with mock.patch.object(LLM, "_call_ollama", return_value=dict(TELEMETRY, q3=q3)):
            return LLM.generate_telemetry_from_persona("A nurse who collects rare orchids.")

    def test_listed_category_is_accepted(self):
        self.assertEqual(self.generate("Gaming")["q3"], "Gaming")

    def test_free_text_from_the_persona_is_rejected(self):
        with self.assertRaises(LLM.InferenceError):
            self.generate("Rare orchids")

    def test_prompt_examples_use_listed_categories(self):
        for example in (LLM.EXAMPLE_TELEMETRY_1, LLM.EXAMPLE_TELEMETRY_2):
            self.assertIn(json.loads(example)["q3"], LLM.PERSONA_ACTIVITIES)


if __name__ == "__main__":
    unittest.main()
