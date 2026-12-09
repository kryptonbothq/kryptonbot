# Modified for the Krypton fork, October 2026: supervised private deployment.
import importlib.util
from pathlib import Path
import tempfile
import unittest


class LauncherTests(unittest.TestCase):
    def setUp(self):
        path = Path(__file__).with_name("launcher.py")
        self.assertTrue(path.exists(), "Supervisor starts require a verified policy gate")
        spec = importlib.util.spec_from_file_location("launcher", path)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.events = []
        self.rules = {
            ("iptables", "INPUT"): "-A INPUT -i krypt-c+ -j DROP\n",
            ("ip6tables", "FORWARD"): "-A FORWARD -i krypt-c+ -j DROP\n",
        }

    def command(self, args):
        self.events.append(args)
        if args[-1] == "--print":
            return "iptables -I INPUT 1 -i krypt-c+ -j DROP\nip6tables -I FORWARD 1 -i krypt-c+ -j DROP\n"
        if "-S" in args:
            return self.rules[(args[0], args[-1])]
        if args[0] == "sysctl":
            return "1\n"
        return ""

    def test_success_applies_policy_before_verification(self):
        self.module.apply_and_verify("/rules", self.command)
        self.assertEqual(self.events[0], ["bash", "/rules", "--apply"])
        self.assertTrue(any("-S" in event for event in self.events))

    def test_shadowing_accept_refuses_gate(self):
        self.rules[("iptables", "INPUT")] = "-A INPUT -j ACCEPT\n" + self.rules[("iptables", "INPUT")]
        with self.assertRaisesRegex(ValueError, "prefix"):
            self.module.apply_and_verify("/rules", self.command)

    def test_missing_ipv6_rule_refuses_gate(self):
        self.rules[("ip6tables", "FORWARD")] = ""
        with self.assertRaisesRegex(ValueError, "prefix"):
            self.module.apply_and_verify("/rules", self.command)

    def test_daemon_recovery_rejects_stale_policy_invocation(self):
        with self.assertRaisesRegex(ValueError, "fresh"):
            self.module.verify_epoch({"daemon": "new", "policy": "old"}, {"daemon": "before", "policy": "old"})

    def test_new_policy_invocation_allows_recovery(self):
        self.module.verify_epoch({"daemon": "new", "policy": "new-policy"}, {"daemon": "before", "policy": "old"})

    def public_config(self, origin, signups="false"):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        env_file = Path(temporary.name) / "candidate.env"
        env_file.write_text(f"KRYPTON_ORIGIN=https://localhost:8180\nKRYPTON_BOOTSTRAP_SIGNUPS={signups}\n")
        return {"env_file": str(env_file), "compose_file": "/opt/krypton-candidate/compose/docker-compose.krypton.yml", "public_origin": origin}

    def test_private_candidate_unchanged_without_public_origin(self):
        self.assertEqual(self.module.public_mode({"env_file": "/missing", "compose_file": "/c.yml"}), ([], {}))

    def test_public_origin_adds_ingress_override(self):
        files, environment = self.module.public_mode(self.public_config("https://app.example.com"))
        self.assertEqual(files, ["-f", str(Path("/opt/krypton-candidate/compose/docker-compose.krypton-public.yml"))])
        self.assertEqual(environment, {"KRYPTON_ORIGIN": "https://app.example.com", "KRYPTON_PUBLIC_HOST": "app.example.com"})

    def test_non_origin_public_values_refused(self):
        for origin in ("http://app.example.com", "https://app.example.com/", "https://app.example.com/app?x=1",
                       "https://app.example.com:443", "https://user@app.example.com", "https://APP.example.com",
                       "https://localhost", "https://10.0.2.2", "https://app.example.com\nKRYPTON_HOST=x", "", 1):
            with self.subTest(origin=origin), self.assertRaisesRegex(ValueError, "public_origin"):
                self.module.public_mode(self.public_config(origin))

    def test_public_ingress_refused_for_synthetic_acceptance_state(self):
        config = self.public_config("https://app.example.com")
        config["compose_file"] = "/opt/krypton-candidate/acceptance-compose.json"
        with self.assertRaisesRegex(ValueError, "owner candidate"):
            self.module.public_mode(config)

    def test_public_ingress_refused_while_bootstrap_signup_open(self):
        with self.assertRaisesRegex(ValueError, "Bootstrap"):
            self.module.public_mode(self.public_config("https://app.example.com", signups="true"))

    def memory_config(self, **extra):
        return {"compose_file": "/opt/krypton-candidate/compose/docker-compose.krypton.yml",
                "images": {"supermemory": "sha256:" + "e" * 64}, **extra}

    def test_built_in_memory_off_by_default(self):
        self.assertEqual(self.module.memory_mode(self.memory_config()), [])

    def test_built_in_memory_adds_overlay(self):
        files = self.module.memory_mode(self.memory_config(memory="supermemory"))
        self.assertEqual(files, ["-f", str(Path("/opt/krypton-candidate/compose/docker-compose.krypton-memory.yml"))])

    def test_built_in_memory_requires_pinned_image_and_known_provider(self):
        for config in (self.memory_config(memory="other"),
                       {**self.memory_config(memory="supermemory"), "images": {}},
                       {**self.memory_config(memory="supermemory"), "images": {"supermemory": "krypton/supermemory:latest"}}):
            with self.subTest(config=config), self.assertRaisesRegex(ValueError, "memory"):
                self.module.memory_mode(config)

    def test_built_in_memory_skipped_for_synthetic_acceptance_state(self):
        config = self.memory_config(memory="supermemory", compose_file="/opt/krypton-candidate/acceptance-compose.json")
        self.assertEqual(self.module.memory_mode(config), [])

    def ops_config(self, files=("ssh_config", "token"), audit=True):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        ops_dir = Path(temporary.name)
        for name in files:
            (ops_dir / name).write_text("x\n")
        if audit:
            (ops_dir / "audit").mkdir()
        return {"compose_file": "/opt/krypton-candidate/compose/docker-compose.krypton.yml", "ops_dir": str(ops_dir)}

    def test_ops_gate_off_by_default(self):
        self.assertEqual(self.module.ops_mode({"compose_file": "/opt/krypton-candidate/compose/docker-compose.krypton.yml"}), ([], {}))

    def test_ops_gate_adds_overlay_and_directory(self):
        config = self.ops_config()
        files, environment = self.module.ops_mode(config)
        self.assertEqual(files, ["-f", str(Path("/opt/krypton-candidate/compose/docker-compose.krypton-ops.yml"))])
        self.assertEqual(environment, {"KRYPTON_OPS_DIR": config["ops_dir"]})

    def test_ops_gate_requires_complete_absolute_directory(self):
        for config in (self.ops_config(files=("ssh_config",)), self.ops_config(audit=False),
                       {**self.ops_config(), "ops_dir": "relative/ops"}, {**self.ops_config(), "ops_dir": 1}):
            with self.subTest(config=config), self.assertRaisesRegex(ValueError, "ops_dir"):
                self.module.ops_mode(config)

    def test_ops_gate_skipped_for_synthetic_acceptance_state(self):
        config = {**self.ops_config(), "compose_file": "/opt/krypton-candidate/acceptance-compose.json"}
        self.assertEqual(self.module.ops_mode(config), ([], {}))

    def test_watch_returns_the_crashed_core_service_and_survives_failed_checks(self):
        answers = [OSError("compose busy"), "supervisor\napi\nworker\nweb\ncaddy\n", "supervisor\nworker\nweb\ncaddy\n"]

        def run(_args):
            answer = answers.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer

        sleeps = []
        core = ["supervisor", "api", "worker", "web", "caddy"]
        down = self.module.watch(["docker", "compose"], core, lambda: False, run=run, sleep=sleeps.append)
        self.assertEqual(down, ["api"])
        self.assertEqual(len(sleeps), 2)

    def test_watch_ignores_a_service_that_never_started(self):
        answers = ["api\n", "api\n", ""]
        down = self.module.watch(["docker", "compose"], ["api", "ops-gate"], lambda: False, run=lambda _a: answers.pop(0), sleep=lambda _s: None)
        self.assertEqual(down, ["api"])

    def test_watch_stops_on_signal_without_restarting(self):
        self.assertEqual(self.module.watch(["docker", "compose"], ["api"], lambda: True, run=lambda _args: ""), [])

    def test_restart_policy_stays_banned(self):
        # Docker restart policies would bypass the policy gate; the launcher loop restarts instead.
        source = Path(self.module.__file__).read_text()
        self.assertIn('service.get("restart") != "no"', source)


if __name__ == "__main__":
    unittest.main()
