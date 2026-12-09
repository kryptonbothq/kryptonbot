# Modified for the Krypton fork, October 2026: supervised private deployment.
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


class CandidateTests(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).with_name("candidate.py")
        self.assertTrue(path.exists(), "Private candidate initialization is required")
        spec = importlib.util.spec_from_file_location("candidate", path)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.directory = Path(self.temporary.name) / "candidate"
        self.settings = {"owner_email": "owner@example.test", "port": 8180, "app_image": "sha256:" + "a" * 64, "computer_image": "sha256:" + "b" * 64, "postgres_image": "sha256:" + "c" * 64, "caddy_image": "sha256:" + "d" * 64, "supermemory_image": "sha256:" + "e" * 64}

    def test_independent_credentials_and_repeat_refusal(self):
        self.module.initialize(self.directory, self.settings)
        files = list((self.directory / "secrets").glob("*.secret"))
        self.assertEqual(len(files), 7)
        self.assertEqual(len({path.read_text() for path in files}), 7)
        self.assertTrue(all(len(path.read_text().strip()) >= 48 for path in files))
        before = (self.directory / "candidate.env").read_bytes()
        with self.assertRaises(FileExistsError):
            self.module.initialize(self.directory, self.settings)
        self.assertEqual(before, (self.directory / "candidate.env").read_bytes())

    def test_ingress_port_refused_before_creating_files(self):
        self.settings["port"] = 8080
        with self.assertRaises(ValueError):
            self.module.initialize(self.directory, self.settings)
        self.assertFalse(self.directory.exists())

    def test_mutable_tag_refused_before_creating_files(self):
        self.settings["app_image"] = "krypton/app:latest"
        with self.assertRaises(ValueError):
            self.module.initialize(self.directory, self.settings)
        self.assertFalse(self.directory.exists())

    def test_every_install_ships_pinned_built_in_memory(self):
        self.module.initialize(self.directory, self.settings)
        config = json.loads((self.directory / "launcher.json").read_text())
        self.assertEqual(config["memory"], "supermemory")
        self.assertEqual(config["images"]["supermemory"], self.settings["supermemory_image"])
        self.assertIn(f"KRYPTON_SUPERMEMORY_IMAGE={self.settings['supermemory_image']}\n", (self.directory / "candidate.env").read_text())

    def test_missing_supermemory_image_refused_before_creating_files(self):
        del self.settings["supermemory_image"]
        with self.assertRaises(KeyError):
            self.module.initialize(self.directory, self.settings)
        self.assertFalse(self.directory.exists())

    def test_mutable_supermemory_tag_refused_before_creating_files(self):
        self.settings["supermemory_image"] = "krypton/supermemory:latest"
        with self.assertRaises(ValueError):
            self.module.initialize(self.directory, self.settings)
        self.assertFalse(self.directory.exists())

    def test_environment_injection_refused(self):
        self.settings["owner_email"] = "owner@example.test\nKRYPTON_ALLOW_DEV_SECRETS=1"
        with self.assertRaises(ValueError):
            self.module.initialize(self.directory, self.settings)
        self.assertFalse(self.directory.exists())


if __name__ == "__main__":
    unittest.main()
