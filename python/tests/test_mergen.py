"""Offline workspace checks and end-to-end tests for the local Rust binary."""

import os
import subprocess
import tempfile
import tomllib
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / os.environ.get("CARGO_TARGET_DIR", "target")
BINARY = TARGET / "debug" / ("mergen.exe" if os.name == "nt" else "mergen")


def manifest(directory):
    with (directory / "Cargo.toml").open("rb") as file:
        return tomllib.load(file)


class WorkspaceTests(unittest.TestCase):
    def test_workspace_entry_points(self):
        members = manifest(ROOT)["workspace"]["members"]
        self.assertIn("crates/mergen-core", members)
        self.assertIn("crates/mergen-cli", members)
        core = ROOT / "crates/mergen-core"
        cli = ROOT / "crates/mergen-cli"
        self.assertTrue((core / "src/lib.rs").is_file())
        binary = next(item for item in manifest(cli)["bin"] if item["name"] == "mergen")
        self.assertTrue((cli / binary["path"]).is_file())

    def test_cli_uses_local_core(self):
        cli = ROOT / "crates/mergen-cli"
        dependency = manifest(cli)["dependencies"]["mergen-core"]
        core = (cli / dependency["path"]).resolve()
        self.assertEqual(core, ROOT / "crates/mergen-core")
        self.assertEqual(manifest(core)["package"]["name"], "mergen-core")


@unittest.skipUnless(BINARY.is_file(), "Build the Rust CLI with cargo build --offline first")
class CliTests(unittest.TestCase):
    def setUp(self):
        self.workspace = tempfile.TemporaryDirectory(prefix="mergen-cli-")
        self.addCleanup(self.workspace.cleanup)
        self.root = Path(self.workspace.name)
        self.home = self.root / "registry"
        self.env = dict(os.environ, MERGEN_HOME=str(self.home))

    def invoke(self, *args, cwd=None, env=None):
        return subprocess.run(
            [str(BINARY), *map(str, args)], capture_output=True, encoding="utf-8",
            timeout=5, cwd=cwd, env=self.env if env is None else env,
        )

    def model_file(self, name="Türkçe model.gguf"):
        path = self.root / name
        path.write_bytes(b"Fixture for registry tests, not actual model weights")
        return path

    def success(self, *args, **kwargs):
        result = self.invoke(*args, **kwargs)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        return result.stdout

    def test_chat_validation_before_engine_start(self):
        for args in [("sohbet",), ("chat", " "), ("sohbet", "a", "b", "c")]:
            self.assertEqual(self.invoke(*args).returncode, 2)
        for args in [("sohbet", "Merhaba"), ("chat", "Hello", "unknown")]:
            result = self.invoke(*args)
            self.assertEqual(result.returncode, 1)
            self.assertIn("model list", result.stderr)

    def test_session_checks_arguments_before_starting_ollama(self):
        self.assertIn("oturum", self.success("help"))
        self.assertEqual(self.invoke("oturum", "a", "b").returncode, 2)
        for args in [("oturum",), ("session", "missing")]:
            result = self.invoke(*args)
            self.assertEqual(result.returncode, 1)
            self.assertIn("model list", result.stderr)
        self.assertFalse(self.home.exists())

    def test_gpu_test_checks_arguments_before_starting_ollama(self):
        for args in [(), ("one", "two")]:
            self.assertEqual(self.invoke("model", "gpu-test", *args).returncode, 2)
        missing = self.invoke("model", "gpu-test", "absent")
        self.assertEqual(missing.returncode, 1)
        self.assertIn("registered model", missing.stderr)
        self.assertFalse(self.home.exists())

    def test_default_help(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("yardım", result.stdout)

    def test_status(self):
        for command in ("durum", "status"):
            with self.subTest(command=command):
                result = self.invoke(command)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("model bağlı değil", result.stdout)
                self.assertIn("Runtime: not loaded", result.stdout)

    def test_version(self):
        version = manifest(ROOT)["workspace"]["package"]["version"]
        result = self.invoke("sürüm")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), f"MERGEN {version}")

    def test_invalid_input(self):
        for args in [("bilinmeyen",), ("durum", "ek")]:
            with self.subTest(args=args):
                result = self.invoke(*args)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertIn("Geçersiz komut", result.stderr)

    def test_model_help_and_empty_reads_do_not_create_registry(self):
        self.assertIn("model add", self.success("model"))
        self.assertIn("No registered models", self.success("model", "list"))
        self.assertIn("Active model: none", self.success("model", "status"))
        self.assertIn("Registered models: 0", self.success("status"))
        self.assertFalse(self.home.exists())

    def test_engine_test_requires_selection_without_starting_a_service(self):
        result = self.invoke("model", "test")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Select a registered model", result.stderr)
        self.assertFalse(self.home.exists())

    def test_engine_test_rejects_missing_installation_without_registry_changes(self):
        self.success("model", "add", "demo", self.model_file())
        before = (self.home / "models.registry").read_bytes()
        env = dict(self.env, MERGEN_ENGINE_HOME=str(self.root / "missing-engine"))
        result = self.invoke("model", "test", "demo", env=env)
        self.assertEqual(result.returncode, 1)
        self.assertEqual((self.home / "models.registry").read_bytes(), before)
        self.assertFalse((self.root / "missing-engine").exists())

    def test_engine_test_argument_errors(self):
        self.assertEqual(self.invoke("model", "test", "id", "extra").returncode, 2)
        self.assertFalse(self.home.exists())

    def test_model_selection_persists_across_processes_and_working_directories(self):
        model = self.model_file()
        self.success("model", "add", "MyModel", model.name, cwd=self.root)
        self.assertIn("Active model: none", self.success("model", "status"))
        elsewhere = self.root / "elsewhere"
        elsewhere.mkdir()
        self.success("model", "use", "MyModel", cwd=elsewhere)
        listing = self.success("model", "list", cwd=elsewhere)
        self.assertIn("*\tMyModel\tavailable", listing)
        details = self.success("model", "status", "MyModel")
        self.assertIn(model.name, details)
        self.assertIn("Active: true", details)
        self.assertIn("Execution: not connected", details)
        self.assertIn("Runtime: not loaded", details)
        self.assertIn("Active model: MyModel", self.success("durum"))

    def test_switch_clear_and_remove_keep_model_files(self):
        first = self.model_file("first.gguf")
        second = self.model_file("second.gguf")
        self.success("model", "add", "first", first)
        self.success("model", "add", "second", second)
        self.success("model", "use", "first")
        self.success("model", "use", "second")
        self.assertIn("Active: false", self.success("model", "status", "first"))
        self.success("model", "remove", "first")
        self.assertIn("Active model: second", self.success("status"))
        self.success("model", "clear")
        self.assertIn("Active model: none", self.success("status"))
        self.assertIn("second", self.success("model", "list"))
        self.success("model", "use", "second")
        self.success("model", "remove", "second")
        self.assertIn("Active model: none", self.success("status"))
        self.assertIn("No registered models", self.success("model", "list"))
        self.assertTrue(first.is_file())
        self.assertTrue(second.is_file())

    def test_failed_model_operations_preserve_selection_and_registry(self):
        model = self.model_file()
        self.success("model", "add", "demo", model)
        self.success("model", "use", "demo")
        registry = self.home / "models.registry"
        before = registry.read_bytes()
        empty = self.root / "empty.gguf"
        empty.touch()
        cases = [
            ("add", "demo", model), ("add", "bad id", model),
            ("add", "directory", self.root), ("add", "empty", empty),
            ("add", "missing", self.root / "missing.gguf"),
            ("use", "unknown"), ("remove", "unknown"), ("status", "unknown"),
        ]
        for args in cases:
            with self.subTest(args=args):
                result = self.invoke("model", *args)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, "")
                self.assertIn("Model Manager error", result.stderr)
                self.assertEqual(registry.read_bytes(), before)

    def test_file_status_is_refreshed_without_loading_weights(self):
        model = self.model_file()
        self.success("model", "add", "demo", model)
        self.success("model", "use", "demo")
        model.write_bytes(b"")
        self.assertIn("File: empty", self.success("model", "status"))
        self.assertEqual(self.invoke("model", "use", "demo").returncode, 1)
        model.unlink()
        self.assertIn("File: missing", self.success("model", "status"))
        self.assertIn("demo (missing)", self.success("status"))
        self.assertEqual(self.invoke("model", "use", "demo").returncode, 1)
        model.mkdir()
        self.assertIn("File: not a file", self.success("model", "status"))
        model.rmdir()
        model.write_bytes(b"restored fixture")
        self.assertIn("File: available", self.success("model", "status"))
        self.success("model", "use", "demo")

    def test_corrupt_registry_is_preserved_and_help_remains_available(self):
        model = self.model_file()
        self.home.mkdir()
        registry = self.home / "models.registry"
        corrupt = b"MERGEN_MODELS_V99\nactive\tdemo\n"
        registry.write_bytes(corrupt)
        for args in [("model", "list"), ("status",), ("model", "clear"),
                     ("model", "add", "demo", model)]:
            with self.subTest(args=args):
                self.assertEqual(self.invoke(*args).returncode, 1)
                self.assertEqual(registry.read_bytes(), corrupt)
        self.assertIn("model add", self.success("model", "help"))
        self.assertIn("MERGEN", self.success("--version"))

    def test_model_argument_errors_do_not_write_registry(self):
        for args in [("add",), ("add", "demo"), ("use",), ("remove",),
                     ("list", "extra"), ("clear", "extra"),
                     ("status", "demo", "extra"), ("unknown",)]:
            with self.subTest(args=args):
                result = self.invoke("model", *args)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")
                self.assertIn("model help", result.stderr)
        self.assertFalse(self.home.exists())

    def test_turkish_model_aliases(self):
        self.success("model", "ekle", "demo", self.model_file())
        self.success("model", "seç", "demo")
        self.assertIn("demo", self.success("model", "liste"))
        self.assertIn("Active: true", self.success("model", "durum"))
        self.success("model", "temizle")
        self.success("model", "sil", "demo")

    def test_empty_home_reports_error_without_affecting_help(self):
        env = dict(self.env, MERGEN_HOME="")
        result = self.invoke("model", "list", env=env)
        self.assertEqual(result.returncode, 1)
        self.assertIn("MERGEN_HOME", result.stderr)
        self.assertIn("model add", self.success("model", "help", env=env))
        self.assertFalse(self.home.exists())
