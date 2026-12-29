"""Standalone source release notes. Only reads Git data. No credentials or network needed."""
import argparse
import json
from pathlib import Path
import re
import subprocess

APPS = {
    "kanban": ("kanban-tasker", "windows"),
    "billing": ("billing", "billing-admin"),
    "apple": ("apple",), "admin": ("kanban-admin",),
    "react": ("react",), "android": ("android",),
}
NUMBER = r"(?:0|[1-9]\d{0,9})"
VERSION = rf"{NUMBER}\.{NUMBER}\.{NUMBER}"
SHA = r"[a-f0-9]{40}"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def unique(rows):
    result = dict(rows)
    check(len(rows) == len(result), "Duplicate release component")
    return result


def parse(app, value):
    check(isinstance(value, str) and value.isascii(), "Expected a release identifier")
    if app.endswith("-admin"):
        check(re.fullmatch(SHA, value) and value != "0" * 40, "Expected a full build revision")
        return value, 0
    suffix = {"windows": r"\.0", "android": r"\+[1-9]\d{0,9}", "apple": r"\+[1-9]\d{0,9}"}.get(app, "")
    check(re.fullmatch(VERSION + suffix, value), "Invalid component version for " + app)
    version, _, build = value.partition("+")
    parts = tuple(map(int, version.split(".")))
    if app == "windows":
        check(0 < parts[0] and max(parts) <= 65535, "Invalid Windows identity version")
    if app == "android":
        check(int(build) <= 2100000000, "Invalid Play code")
    return parts, int(build or 0)


def notes(role, previous, current):
    apps = APPS[role]
    check(isinstance(current, dict) and isinstance(previous, dict)
          and set(current) == set(previous) == set(apps), "Review the component list")
    lines = ["## Component versions", "", "| Component | Previous | Current | Change |",
             "| --- | --- | --- | --- |"]
    for app in apps:
        before, after = previous[app], current[app]
        old, old_code = parse(app, before)
        new, new_code = parse(app, after)
        if before != after and not app.endswith("-admin"):
            check(new >= old and (new_code > old_code if new_code else new > old),
                  "Version or build number did not advance for " + app)
        status = "Unchanged" if before == after else "Changed"
        lines.append(f"| {app} | `{before}` | `{after}` | {status} |")
    return "\n".join(lines) + "\n"


def git(repo, *args):
    return subprocess.check_output(["git", "--no-replace-objects", "-C", str(repo), *args],
                                   text=True, encoding="utf-8").strip()


def at(repo, sha):
    check(re.fullmatch(SHA, sha), "Invalid commit")
    path = "release-versions.json"
    check(git(repo, "ls-tree", sha, "--", path).startswith("100644 blob "), "Missing release manifest")
    return json.loads(git(repo, "cat-file", "blob", sha + ":" + path), object_pairs_hook=unique)


def review(repo, role, branch, head, merge, computed):
    match = re.fullmatch(rf"(?:release|hotfix)/({VERSION})", branch, re.ASCII)
    check(match and match[1] == computed, "GitVersion and release branch must agree")
    check(re.fullmatch(SHA, merge) and re.fullmatch(SHA, head), "Expected full commit IDs")
    check(git(repo, "rev-parse", "--is-shallow-repository") == "false", "Use a full clone")
    check(git(repo, "rev-parse", "HEAD") == merge, "Check out the actual release merge")
    parents = git(repo, "rev-list", "--parents", "-n1", merge).split()
    check(len(parents) == 3 and parents[0] == merge and parents[2] == head,
          "Require a merge commit preserving the release head")
    tag = "v" + computed
    if git(repo, "tag", "-l", tag):
        check(git(repo, "rev-parse", "refs/tags/" + tag + "^{commit}") == merge, "Stable tag already belongs to another commit")
    # Prefer the preceding stable release to an incidental change on main.
    stable = [x for x in git(repo, "tag", "--merged", parents[1], "--list", "v*").splitlines()
              if re.fullmatch("v" + VERSION, x, re.ASCII)]
    def order(value):
        return tuple(map(int, value[1:].split(".")))
    base = parents[1]
    if stable:
        latest = max(stable, key=order)
        check(order(tag) > order(latest), "Repository tag did not advance")
        base = git(repo, "rev-parse", "refs/tags/" + latest + "^{commit}")
    return tag, notes(role, at(repo, base), at(repo, merge))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("role", choices=APPS)
    for key in ("branch", "head", "merge", "computed"):
        p.add_argument(key)
    p.add_argument("--repo", type=Path, default=Path.cwd())
    a = p.parse_args()
    _, body = review(a.repo, a.role, a.branch, a.head, a.merge, a.computed)
    print(body, end="")
