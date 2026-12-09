# Modified for the Krypton fork, October 2026: supervised private deployment.
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


class RecoveryTests(unittest.TestCase):
    def setUp(self):
        module_path = Path(__file__).with_name("recovery.py")
        self.assertTrue(module_path.exists(), "Docker recovery must have a fail-closed gate")
        spec = importlib.util.spec_from_file_location("recovery", module_path)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.events = []
        self.tasks = {}
        self.config = {"project": "krypton-candidate", "images": {"supervisor": "sha256:" + "a" * 64}, "computer_image": "sha256:" + "b" * 64}
        self.add_task("1" * 64, 101, "supervisor")
        self.add_task("2" * 64, 102, "computer")

    def write(self, path, value):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(value)

    def add_task(self, identity, pid, service):
        labels = {"com.docker.compose.project": "krypton-candidate", "com.docker.compose.service": service}
        image = self.config["images"]["supervisor"]
        name = "/krypton-candidate-supervisor-1"
        if service == "computer":
            labels = {"krypton.managed": "true", "krypton.botId": "fixture", "krypton.spaceId": "fixture-space"}
            image = self.config["computer_image"]
            name = "/krypton-bot-fixture"
        self.write(f"var/lib/docker/containers/{identity}/config.v2.json", json.dumps({"ID": identity, "Name": name, "Image": image, "Config": {"Labels": labels}}))
        self.write(f"var/lib/docker/containers/{identity}/hostconfig.json", json.dumps({"RestartPolicy": {"Name": "no"}}))
        self.write(f"proc/{pid}/cgroup", f"0::/system.slice/docker-{identity}.scope\n")
        self.tasks[identity] = pid

    def command(self, args):
        self.events.append(args)
        if args[0] == "sysctl" and args[1] == "-n":
            return "1\n"
        if args[0] in ("iptables", "ip6tables") and "-S" in args:
            return f"-A {args[-1]} -i krypt-c+ -m comment --comment krypton-recovery -j DROP\n"
        if args[:4] == ["ctr", "--namespace", "moby", "tasks"]:
            if args[4] == "list":
                return "TASK PID STATUS\n" + "".join(f"{key} {pid} RUNNING\n" for key, pid in self.tasks.items())
            if args[4] == "kill":
                del self.tasks[args[-1]]
                return ""
        if args[:5] == ["ctr", "--namespace", "moby", "containers", "info"]:
            identity = args[-1]
            return json.dumps({"ID": identity, "Runtime": {"Name": "io.containerd.runc.v2"}, "Spec": {"linux": {"cgroupsPath": f"system.slice:docker:{identity}"}}})
        return ""

    def recover(self):
        self.module.recover(self.config, run=self.command, root=self.root)

    def test_current_survivors_are_quarantined_then_supervisor_killed_first(self):
        self.recover()
        self.assertFalse(self.tasks)
        kills = [event[-1] for event in self.events if "kill" in event]
        self.assertEqual(kills, ["1" * 64, "2" * 64])
        first_kill = next(i for i, event in enumerate(self.events) if "kill" in event)
        self.assertTrue(any(event[0] == "ip6tables" for event in self.events[:first_kill]))
        self.assertTrue(any(event[0] == "iptables" for event in self.events[:first_kill]))

    def test_unknown_survivor_blocks_without_killing_any_task(self):
        self.write(f"var/lib/docker/containers/{'2' * 64}/config.v2.json", json.dumps({"ID": "2" * 64, "Name": "/unrelated", "Image": self.config["computer_image"], "Config": {"Labels": {}}}))
        with self.assertRaisesRegex(ValueError, "Unowned"):
            self.recover()
        self.assertEqual(len(self.tasks), 2)

    def test_missing_durable_metadata_blocks(self):
        (self.root / f"var/lib/docker/containers/{'2' * 64}/config.v2.json").unlink()
        with self.assertRaises((ValueError, FileNotFoundError)):
            self.recover()
        self.assertEqual(len(self.tasks), 2)

    def test_reused_pid_or_wrong_cgroup_blocks(self):
        self.write("proc/102/cgroup", "0::/system.slice/unrelated.service\n")
        with self.assertRaisesRegex(ValueError, "identity"):
            self.recover()
        self.assertEqual(len(self.tasks), 2)

    def test_unsafe_restart_policy_blocks(self):
        self.write(f"var/lib/docker/containers/{'2' * 64}/hostconfig.json", json.dumps({"RestartPolicy": {"Name": "always"}}))
        with self.assertRaisesRegex(ValueError, "restart"):
            self.recover()
        self.assertEqual(len(self.tasks), 2)

    def test_new_task_during_quiesce_blocks_daemon(self):
        original = self.command
        def raced(args):
            result = original(args)
            if "kill" in args and not self.tasks:
                self.add_task("3" * 64, 103, "computer")
            return result
        with self.assertRaisesRegex(ValueError, "survivors"):
            self.module.recover(self.config, run=raced, root=self.root)

    def test_unverified_quarantine_blocks_before_task_actions(self):
        original = self.command
        def missing(args):
            result = original(args)
            return "-A INPUT -j ACCEPT\n" if "-S" in args else result
        with self.assertRaisesRegex(ValueError, "quarantine"):
            self.module.recover(self.config, run=missing, root=self.root)
        self.assertEqual(len(self.tasks), 2)

    def test_stopped_reservation_cannot_autostart_during_daemon_recovery(self):
        identity = "3" * 64
        self.write(f"var/lib/docker/containers/{identity}/config.v2.json", json.dumps({"ID": identity, "Config": {"Labels": {"krypton.admission": "reserved"}}}))
        self.write(f"var/lib/docker/containers/{identity}/hostconfig.json", json.dumps({"RestartPolicy": {"Name": "always"}}))
        with self.assertRaisesRegex(ValueError, "restart"):
            self.recover()
        self.assertEqual(len(self.tasks), 2)


if __name__ == "__main__":
    unittest.main()
