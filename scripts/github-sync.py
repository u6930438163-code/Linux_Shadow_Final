#!/usr/bin/env python3
"""Fast-forward-only bidirectional GitHub sync for a trusted local clone."""
import argparse
import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

REPO = "u6930438163-code/Linux_Shadow_Final"
ALLOWED_URLS = {f"https://github.com/{REPO}", f"https://github.com/{REPO}.git",
                f"git@github.com:{REPO}.git", f"ssh://git@github.com/{REPO}.git"}
SECRET = re.compile(rb"(?:gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[A-Za-z0-9_-]{35}|sk-[A-Za-z0-9_-]{24,}|AKIA[A-Z0-9]{16}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----)", re.ASCII)


class SyncError(Exception):
    pass


def git(root, *args, allowed=(0,)):
    # No shell, no interactive credential prompts, no inherited Git tracing.
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("GIT_TRACE", "GIT_CONFIG", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"))}
    env.update(GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never",
               GIT_NO_REPLACE_OBJECTS="1")
    try:
        result = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-C", str(root), *args],
                                env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                timeout=120, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SyncError("Git unavailable or timed out") from exc
    if result.returncode not in allowed:
        # Never put remote URLs, credentials or arbitrary stderr into public logs/status.
        raise SyncError(f"Git {args[0]} failed (exit {result.returncode})")
    return result.stdout, result.returncode


def out(root, *args):
    return git(root, *args)[0].decode("utf-8").strip()


def clean(root):
    return not git(root, "status", "--porcelain=v1", "--untracked-files=all")[0]


def sensitive_path(name):
    parts = name.lower().split("/")
    return any(p in {"data", ".git", "node_modules", ".ssh", ".npmrc", ".netrc",
                     "credentials.json", "secrets.json"} or
               (p.startswith(".env") and p != ".env.example") or
               p.endswith((".pem", ".key", ".p12", ".pfx", ".sqlite", ".sqlite3", ".db"))
               for p in parts)


def check_outgoing(root, local, remote):
    # Inspect each outgoing commit including intermediate commits, not just HEAD.
    for commit in out(root, "rev-list", f"{remote}..{local}").splitlines():
        if SECRET.search(git(root, "show", "-s", "--format=%B", commit)[0]):
            raise SyncError("Potential secret in outgoing commit message; review manually")
        changed = git(root, "diff-tree", "--root", "-m", "--no-commit-id", "--name-only",
                      "--no-renames", "-r", "-z", commit)[0]
        for raw in set(changed.split(b"\0")) - {b""}:
            name = raw.decode("utf-8", errors="strict")
            if sensitive_path(name):
                raise SyncError("Sensitive path in outgoing history; review manually")
            entry = git(root, "ls-tree", "-z", commit, "--", name)[0]
            if not entry:  # removed file
                continue
            mode, kind, sha = entry.split(b"\t", 1)[0].split()
            if mode not in {b"100644", b"100755"} or kind != b"blob":
                raise SyncError("Symlink/submodule in outgoing history; review manually")
            if int(out(root, "cat-file", "-s", sha.decode())) > 10 * 1024 * 1024:
                raise SyncError("Large outgoing file; review manually")
            if SECRET.search(git(root, "cat-file", "blob", sha.decode())[0]):
                raise SyncError("Potential secret in outgoing file; review manually")


def sync(root, *, allowed_urls=ALLOWED_URLS):
    root = Path(root).resolve()
    if Path(out(root, "rev-parse", "--show-toplevel")).resolve() != root:
        raise SyncError("Run from the root of the intended clone")
    if out(root, "symbolic-ref", "--short", "HEAD") != "main":
        raise SyncError("Sync operates only on the main branch")
    for args in (("remote", "get-url", "--all", "origin"),
                 ("remote", "get-url", "--push", "--all", "origin")):
        if out(root, *args) not in allowed_urls:
            raise SyncError("Unexpected origin fetch/push URL")
    gitdir = Path(out(root, "rev-parse", "--absolute-git-dir"))
    if any((gitdir / name).exists() for name in
           ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply")):
        raise SyncError("Another Git operation is in progress")
    with (gitdir / "shadow-github-sync.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {"status": "BUSY"}
        if not clean(root):
            return {"status": "DIRTY", "message": "Review and commit local edits first; nothing overwritten"}
        git(root, "fetch", "--no-tags", "--no-recurse-submodules", "origin",
            "refs/heads/main:refs/remotes/origin/main")
        local = out(root, "rev-parse", "HEAD")
        remote = out(root, "rev-parse", "refs/remotes/origin/main")
        if local == remote:
            return {"status": "IN_SYNC", "local": local, "remote": remote}
        if git(root, "merge-base", "--is-ancestor", local, remote, allowed=(0, 1))[1] == 0:
            if not clean(root):
                return {"status": "DIRTY"}
            git(root, "merge", "--ff-only", "--no-overwrite-ignore", remote)
            return {"status": "PULLED", "local": remote, "remote": remote}
        if git(root, "merge-base", "--is-ancestor", remote, local, allowed=(0, 1))[1] == 0:
            check_outgoing(root, local, remote)
            # Push the exact audited commit, never a later HEAD; Git rejects non-fast-forward races.
            git(root, "push", "--no-follow-tags", "origin", f"{local}:refs/heads/main")
            return {"status": "PUSHED", "local": local, "remote": local}
        return {"status": "DIVERGED", "local": local, "remote": remote,
                "message": "Manual merge/rebase required; no force push or reset"}


def write_status(root, result):
    target = Path(root) / "data"
    target.mkdir(mode=0o700, exist_ok=True)
    if target.is_symlink() or not target.is_dir():
        raise SyncError("Invalid status directory")
    temp = target / f".github-sync-{os.getpid()}-{time.time_ns()}.tmp"
    try:
        fd = os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w") as file:
            json.dump(result, file)
        os.replace(temp, target / "github-sync-status.json")
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--interval", type=int, default=60)
    args = parser.parse_args()
    if args.interval < 30:
        parser.error("minimum interval is 30 seconds")
    while True:
        try:
            result = sync(args.root)
        except (SyncError, OSError, UnicodeError) as exc:
            result = {"status": "BLOCKED", "message": str(exc) if isinstance(exc, SyncError) else "Local filesystem or encoding error"}
        result["timestamp"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        try:
            write_status(args.root, result)
        except (OSError, SyncError):
            print("Status persistence failed", file=sys.stderr)
        print(json.dumps(result), flush=True)
        if not args.watch:
            return 0 if result["status"] in {"IN_SYNC", "PULLED", "PUSHED", "BUSY"} else 1
        time.sleep(args.interval)


if __name__ == "__main__":
    sys.exit(main())
