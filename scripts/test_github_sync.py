import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("sync", Path(__file__).with_name("github-sync.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], stderr=subprocess.DEVNULL, text=True).strip()


class SyncTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.remote = self.base / "remote.git"
        self.remote.mkdir()
        git(self.remote, "init", "--bare", "--initial-branch=main")
        self.a = self.base / "a"
        self.a.mkdir()
        git(self.a, "init", "--initial-branch=main")
        git(self.a, "config", "user.name", "Test")
        git(self.a, "config", "user.email", "test@example.invalid")
        git(self.a, "remote", "add", "origin", str(self.remote))
        self.commit(self.a, "README.md", "initial")
        git(self.a, "push", "origin", "main")
        git(self.base, "clone", str(self.remote), "b")
        self.b = self.base / "b"
        git(self.b, "config", "user.name", "Test")
        git(self.b, "config", "user.email", "test@example.invalid")

    def tearDown(self):
        self.temp.cleanup()

    def commit(self, root, name, content):
        (root / name).write_text(content)
        git(root, "add", "--", name)
        git(root, "commit", "-m", "test commit")

    def sync(self, root):
        return mod.sync(root, allowed_urls={str(self.remote)})["status"]

    def test_roundtrip(self):
        self.assertEqual(self.sync(self.a), "IN_SYNC")
        self.commit(self.a, "one.md", "a")
        self.assertEqual(self.sync(self.a), "PUSHED")
        self.assertEqual(self.sync(self.b), "PULLED")
        self.commit(self.b, "two.md", "b")
        self.assertEqual(self.sync(self.b), "PUSHED")
        self.assertEqual(self.sync(self.a), "PULLED")
        self.assertEqual((self.a / "two.md").read_text(), "b")

    def test_dirty_and_divergence(self):
        self.commit(self.a, "a.md", "local")
        self.commit(self.b, "b.md", "remote")
        self.assertEqual(self.sync(self.b), "PUSHED")
        (self.a / "dirty.md").write_text("preserve")
        self.assertEqual(self.sync(self.a), "DIRTY")
        (self.a / "dirty.md").unlink()
        old = git(self.a, "rev-parse", "HEAD")
        self.assertEqual(self.sync(self.a), "DIVERGED")
        self.assertEqual(git(self.a, "rev-parse", "HEAD"), old)

    def test_sensitive_intermediate_commit(self):
        self.commit(self.a, ".env", "private")
        git(self.a, "rm", ".env")
        git(self.a, "commit", "-m", "remove file")
        with self.assertRaises(mod.SyncError):
            self.sync(self.a)

    def test_token_in_commit(self):
        self.commit(self.a, "demo.md", "ghp_" + "Z" * 36)
        with self.assertRaises(mod.SyncError):
            self.sync(self.a)

    def test_wrong_remote(self):
        with self.assertRaises(mod.SyncError):
            mod.sync(self.a)

if __name__ == "__main__":
    unittest.main()
