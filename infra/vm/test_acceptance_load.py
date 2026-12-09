# Modified for the Krypton fork, October 2026: bounded multi-computer load acceptance.
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest


def load_module():
    spec = importlib.util.spec_from_file_location("acceptance_load", Path(__file__).with_name("acceptance-load.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sample(ts, swap_used=0, oom=0, available=8_000_000):
    return {"ts": ts, "cpus": 8, "load1": 2.0, "mem_total_kb": 16_000_000, "mem_available_kb": available,
            "swap_total_kb": 1_000_000, "swap_free_kb": 1_000_000 - swap_used, "oom_kill": oom, "oom_journal": 0}


class AcceptanceLoadTests(unittest.TestCase):
    def setUp(self):
        self.module = load_module()

    def report(self, **changes):
        bots = ["a", "b"]
        events = []
        for bot in bots:
            for index in range(50):
                events.append({"op": "step", "bot": bot, "kind": "browse", "ok": True, "ms": 900})
                events.append({"op": "step", "bot": bot, "kind": "probe", "ok": True, "ms": 1200, "latencyMs": 100 + index})
        guest = [dict(sample(1000 + 10 * index), cpu=[100 * index, 400 * index]) for index in range(20)]
        report = {"computers": 2, "minutes": 30, "load_seconds": 1805, "bots": bots,
                  "cold_start_s": {"a": 21.0, "b": 25.5}, "warm_start_s": {"a": 6.1, "b": 7.9},
                  "events": events, "guest_samples": guest, "guest_oom_journal": 0, "oom_killed": [],
                  "survived": {"a": True, "b": True}, "errors": [], "cleanup_errors": [],
                  "host_samples": [sample(1000 + 10 * index) for index in range(20)]}
        report.update(changes)
        return report

    def test_nearest_rank_percentile(self):
        self.assertEqual(self.module.percentile(range(1, 101), 95), 95)
        self.assertEqual(self.module.percentile([7], 95), 7)
        self.assertEqual(self.module.percentile([400, 100, 300, 200], 50), 200)
        self.assertIsNone(self.module.percentile([], 95))

    def test_parses_meminfo_vmstat_and_cpu(self):
        counters = self.module.parse_counters("MemTotal:       16384 kB\nSwapFree: 0 kB\nHugepagesize: x\noom_kill 3\n")
        self.assertEqual(counters, {"MemTotal": 16384, "SwapFree": 0, "oom_kill": 3})
        before = self.module.cpu_times("cpu  100 0 100 700 100 0 0 0 0 0\ncpu0 1 1 1 1\n")
        after = self.module.cpu_times("cpu  200 0 200 800 100 0 0 0 0 0\n")
        self.assertEqual(before, (200, 1000))
        self.assertEqual(self.module.cpu_percent(before, after), 66.7)

    def test_swap_spike_is_not_persistent_but_growth_is(self):
        self.assertEqual(self.module.swap_growth_kb([0, 0, 500_000, 0, 0, 0, 0, 0]), 0)
        self.assertEqual(self.module.swap_growth_kb([0, 0, 100, 200, 300, 400, 500, 500]), 500)
        self.assertIsNone(self.module.swap_growth_kb([0, 1, 2]))

    def test_host_samples_window_and_partial_line(self):
        lines = [json.dumps(sample(ts)) for ts in (900, 1000, 1100, 1300)] + ['{"ts": 12']
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "host.jsonl"
            path.write_text("\n".join(lines))
            self.assertEqual([s["ts"] for s in self.module.load_host_samples(path, 1000, 1200)], [1000, 1100])

    def test_cap_refusal_explains_fixture_only_change(self):
        self.assertIsNone(self.module.cap_refusal(2, 2))
        self.assertIsNone(self.module.cap_refusal(4, 0))
        message = self.module.cap_refusal(4, 2)
        self.assertIn("SANDBOX_MAX_ACTIVE_COMPUTERS", message)
        self.assertIn("acceptance-compose.json", message)

    def test_complete_run_passes(self):
        criteria, verdict = self.module.evaluate(self.report())
        self.assertEqual(verdict, "PASS", criteria)
        self.assertEqual(criteria["input_to_frame_p95"]["value"], 147)

    def test_missing_host_metrics_is_incomplete_not_pass(self):
        criteria, verdict = self.module.evaluate(self.report(host_samples=[]))
        self.assertEqual(verdict, "INCOMPLETE")
        self.assertIsNone(criteria["host_starvation"]["pass"])

    def test_each_failure_mode_fails_its_criterion(self):
        slow = [dict(event, latencyMs=900) if "latencyMs" in event else event for event in self.report()["events"]]
        starved = [sample(1000 + 10 * index, available=500_000) for index in range(20)]
        host_oom = [sample(1000 + 10 * index, oom=index // 10) for index in range(20)]
        swapping = [sample(1000 + 10 * index, swap_used=100_000 * index) for index in range(20)]
        cases = {
            "duration": {"load_seconds": 600},
            "cold_start": {"cold_start_s": {"a": 31.0, "b": 2.0}},
            "warm_start": {"warm_start_s": {"a": 11.0}},
            "input_to_frame_p95": {"events": slow},
            "workload": {"survived": {"a": True, "b": False}},
            "guest_oom": {"oom_killed": ["krypton-bot-a"]},
            "host_oom": {"host_samples": host_oom},
            "host_swap": {"host_samples": swapping},
            "host_starvation": {"host_samples": starved},
        }
        for name, changes in cases.items():
            with self.subTest(name):
                criteria, verdict = self.module.evaluate(self.report(**changes))
                self.assertEqual(verdict, "FAIL")
                self.assertIs(criteria[name]["pass"], False)

    def test_workload_failure_ratio(self):
        events = self.report()["events"] + [{"op": "step", "bot": "a", "kind": "task", "ok": False, "error": "x"}] * 2
        self.assertTrue(self.module.evaluate(self.report(events=events))[0]["workload"]["pass"])
        events += [{"op": "error", "bot": "b", "error": "helper"}] * 3
        self.assertFalse(self.module.evaluate(self.report(events=events))[0]["workload"]["pass"])


if __name__ == "__main__":
    unittest.main()
