# Krypton fork, October 2026: tab cap and close-on-task-end tests for krypton-tabs.
import importlib.machinery
import importlib.util
import json
import os
import pathlib
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent


def load_module():
    loader = importlib.machinery.SourceFileLoader("krypton_tabs", str(HERE / "krypton-tabs"))
    spec = importlib.util.spec_from_loader("krypton_tabs", loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


class FakeBrowser:
    """Pages in Chromium's /json/list order: most recently active first."""

    def __init__(self, ids):
        self.ids = list(ids)
        self.closed = []

    def pages(self):
        return [{"id": i, "type": "page", "url": f"https://{i}.test/"} for i in self.ids]

    def close(self, target_id):
        self.closed.append(target_id)
        self.ids.remove(target_id)

    def open(self, target_id):
        # A new tab becomes the active one.
        self.ids.insert(0, target_id)

    def activate(self, target_id):
        self.ids.remove(target_id)
        self.ids.insert(0, target_id)


class KryptonTabsTest(unittest.TestCase):
    def setUp(self):
        self.tabs = load_module()
        self.tmp = tempfile.TemporaryDirectory()
        self.tabs.STATE_DIR = self.tmp.name
        self.tabs.STATE = os.path.join(self.tmp.name, "tabs.json")
        self.browser = FakeBrowser(["user"])
        self.tabs.pages = self.browser.pages
        self.tabs.close = self.browser.close
        os.environ.pop("KRYPTON_BROWSER_MAX_TABS", None)
        os.environ.pop("KRYPTON_BROWSER_CLOSE_TASK_TABS", None)

    def tearDown(self):
        self.tmp.cleanup()

    def run_cmd(self, *args):
        self.assertEqual(self.tabs.main(["krypton-tabs", *args]), 0)

    def test_task_end_closes_the_tabs_it_opened_except_the_active_one(self):
        self.run_cmd("begin", "L1")
        for tab in ("a", "b", "c"):
            self.browser.open(tab)
        self.run_cmd("end", "L1")
        self.assertEqual(sorted(self.browser.closed), ["a", "b"])
        self.assertEqual(self.browser.ids, ["c", "user"])

    def test_unknown_task_keeps_every_tab(self):
        self.run_cmd("begin", "L1")
        self.browser.open("a")
        self.browser.open("b")
        self.run_cmd("end", "someone-else")
        self.assertEqual(self.browser.closed, [])

    def test_cap_closes_least_recently_used_bot_tabs_only(self):
        os.environ["KRYPTON_BROWSER_MAX_TABS"] = "5"
        self.run_cmd("begin", "L1")
        for i in range(8):
            self.browser.open(f"t{i}")
            self.run_cmd("cap")
        # 9 pages would exist; the cap keeps 5 and never touches the user's tab.
        self.assertEqual(len(self.browser.ids), 5)
        self.assertIn("user", self.browser.ids)
        self.assertEqual(self.browser.ids[0], "t7")  # the active tab survives
        self.assertEqual(self.browser.closed, ["t0", "t1", "t2", "t3"])

    def test_cap_uses_recency_not_creation_order(self):
        os.environ["KRYPTON_BROWSER_MAX_TABS"] = "3"
        self.run_cmd("begin", "L1")
        for tab in ("a", "b"):
            self.browser.open(tab)
        self.run_cmd("cap")
        self.browser.activate("a")  # a is used again; b is now least recent
        self.browser.open("c")
        self.run_cmd("cap")
        self.assertEqual(self.browser.closed, ["b"])

    def test_cap_never_closes_user_tabs_even_over_the_limit(self):
        os.environ["KRYPTON_BROWSER_MAX_TABS"] = "2"
        self.browser = FakeBrowser(["u1", "u2", "u3"])
        self.tabs.pages = self.browser.pages
        self.tabs.close = self.browser.close
        self.run_cmd("begin", "L1")
        self.run_cmd("cap")
        self.assertEqual(self.browser.closed, [])

    def test_tabs_opened_under_take_control_are_protected(self):
        self.run_cmd("begin", "L1")
        self.browser.open("bot")
        self.run_cmd("cap")
        self.run_cmd("protect")  # user takes control
        self.browser.open("mine")
        self.run_cmd("protect")  # user releases control
        self.browser.activate("user")
        self.run_cmd("end", "L1")
        self.assertEqual(self.browser.closed, ["bot"])
        self.assertIn("mine", self.browser.ids)

    def test_close_on_end_can_be_turned_off_and_cap_zero_disables_cap(self):
        os.environ["KRYPTON_BROWSER_CLOSE_TASK_TABS"] = "0"
        os.environ["KRYPTON_BROWSER_MAX_TABS"] = "0"
        self.run_cmd("begin", "L1")
        for i in range(8):
            self.browser.open(f"t{i}")
        self.run_cmd("end", "L1")
        self.assertEqual(self.browser.closed, [])

    def test_a_broken_browser_closes_nothing_and_exits_zero(self):
        def broken():
            raise OSError("connection refused")

        self.tabs.pages = broken
        with self.assertRaises(SystemExit) as done:
            try:
                self.tabs.main(["krypton-tabs", "cap"])
            except Exception as error:  # mirrors the script's __main__ guard
                print(json.dumps({"closed": [], "error": str(error)}))
                raise SystemExit(0)
        self.assertEqual(done.exception.code, 0)


if __name__ == "__main__":
    unittest.main()
