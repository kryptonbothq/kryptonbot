"""Offline checks for destructive target, network and rendering mistakes."""
import importlib.util
import json
import pathlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).parent


class ProvisionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("provision", HERE / "provision.py")
        cls.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.module)

    def config(self):
        return dict(target="/mnt/example/krypton-kvm", dashboard_bind="10.70.0.1",
                    ingress_ipv4="10.70.0.2", ingress_interface="br-example",
                    dashboard_port=18080, ssh_port=19022,
                    denied_public_cidrs=["203.0.113.0/24"])

    def test_rejects_unsafe_target_or_network_values(self):
        for key, value in [("target", "/"), ("target", "/mnt"),
                           ("target", "/mnt/../krypton-kvm"),
                           ("dashboard_bind", "0.0.0.0"),
                           ("ingress_ipv4", "8.8.8.8"),
                           ("ssh_port", 22), ("ingress_interface", "br-x;id"),
                           ("denied_public_cidrs", [])]:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                self.module.validate({**self.config(), key: value})

    def test_dry_run_never_creates_target_or_keys(self):
        with tempfile.TemporaryDirectory() as directory:
            target = pathlib.Path(directory) / "krypton-kvm"
            config = pathlib.Path(directory) / "config.json"
            config.write_text(json.dumps({**self.config(), "target": str(target)}))
            result = subprocess.run(["python3", str(HERE / "provision.py"),
                                     "--config", str(config), "--dry-run"],
                                    capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(target.exists())
            self.assertIn("160 GiB", result.stdout)

    def test_ambiguous_existing_target_is_never_adopted(self):
        with tempfile.TemporaryDirectory() as directory:
            target = pathlib.Path(directory) / "krypton-kvm"
            target.mkdir()
            with self.assertRaises(ValueError):
                self.module.check_target(target, self.config())
            self.assertTrue(target.is_dir())

    def test_reused_cloud_image_is_verified_and_corruption_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            target = pathlib.Path(directory)
            image = target / self.module.IMAGE
            image.write_bytes(b"")
            # Literal SHA256 of the empty fixture: no expectation computed by production code.
            (target / "SHA256SUMS").write_text(
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 "
                + self.module.IMAGE + "\n")
            self.module.verify_image(target)
            image.write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                self.module.verify_image(target)

    def test_fresh_preflight_refuses_loaded_unit_without_local_unit_file(self):
        # Mutating the guard back to an /etc-only existence check must fail this test.
        original_exists = pathlib.Path.exists

        def exists(path):
            if str(path).startswith("/etc/systemd/system/krypton-kvm"):
                return False
            if str(path) == "/dev/kvm":
                return True
            return original_exists(path)

        addresses = json.dumps([dict(ifname="br-example", addr_info=[dict(local="10.70.0.1")])])
        for fixture in ("LoadState=loaded\nFragmentPath=/usr/lib/systemd/system/krypton-kvm.service\nTransient=no\n",
                        "LoadState=loaded\nFragmentPath=/run/systemd/system/krypton-kvm.service\nTransient=no\n",
                        "LoadState=loaded\nFragmentPath=\nTransient=yes\n"):
            with self.subTest(fixture=fixture), tempfile.TemporaryDirectory() as directory:
                config = {**self.config(), "target": str(pathlib.Path(directory) / "krypton-kvm")}

                def command(*args, **kwargs):
                    if args[0] == "ip":
                        return subprocess.CompletedProcess(args, 0, stdout=addresses)
                    if args[0] == "ss":
                        return subprocess.CompletedProcess(args, 0, stdout="")
                    raise AssertionError(f"Unexpected checked host command: {args}")

                def unchecked(args, **kwargs):
                    if args[0] in ("iptables", "ip6tables"):
                        return subprocess.CompletedProcess(args, 1, stdout="", stderr="chain absent")
                    if args[0] == "systemctl" and args[1] == "show":
                        return subprocess.CompletedProcess(args, 0, stdout=fixture, stderr="")
                    raise AssertionError(f"Unexpected host command: {args}")

                with patch.object(self.module.shutil, "which", return_value="/fixture/binary"), \
                     patch.object(pathlib.Path, "exists", exists), \
                     patch.object(self.module, "run", side_effect=command), \
                     patch.object(self.module.subprocess, "run", side_effect=unchecked), \
                     patch.object(self.module.pwd, "getpwnam", side_effect=KeyError), \
                     patch.object(pathlib.Path, "read_text", return_value="MemAvailable: 41943040 kB\n"), \
                     patch.object(self.module.shutil, "disk_usage", return_value=type("Disk", (), {"free": 200 * 1024**3})()):
                    with self.assertRaisesRegex(ValueError, "Existing unit cannot be adopted"):
                        self.module.check_host(config)

    def test_generated_shell_and_systemd_security_contract(self):
        config = self.module.validate(self.config())
        rendered = self.module.render(config, 991, "ssh-ed25519 AAAATEST fixture")
        for name in ["run.sh", "firewall.sh", "guest-setup.sh"]:
            result = subprocess.run(["bash", "-n"], input=rendered[name],
                                    text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, f"{name}: {result.stderr}")
        # These are emitted arguments at the QEMU/systemd boundary, not source scans.
        self.assertIn("hostfwd=tcp:127.0.0.1:19022-:22", rendered["run.sh"])
        self.assertIn("hostfwd=tcp:10.70.0.1:18080-:8080", rendered["run.sh"])
        self.assertIn("cache=none,aio=threads,discard=unmap", rendered["run.sh"])
        self.assertIn("MemorySwapMax=0", rendered["krypton-kvm.service"])
        self.assertNotIn("-F OUTPUT", rendered["firewall.sh"])
        self.assertNotIn("docker.sock", rendered["run.sh"])


if __name__ == "__main__":
    unittest.main()
