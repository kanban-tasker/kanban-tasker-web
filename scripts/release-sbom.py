"""Produce dependency inventories from this checkout's independent release inputs."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import quote
import uuid

REPOSITORY = "kanban-tasker/kanban-tasker-web"
TARGETS = {
    'kanban-tasker-web': ('react', 'yarn-info.ndjson'),
}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def component(kind, group, name, version, *, license_name=None):
    for field in [name, version] + ([group] if group else []):
        check(re.fullmatch(r"[\w@+./~-]+", field) and ".." not in field,
              "Invalid dependency coordinate")
    path = (quote(group) + "/" if group else "") + quote(name, safe="")
    purl = f"pkg:{kind}/{path}@{quote(version, safe='')}"
    result = {"type": "library", "bom-ref": purl, "name": name, "version": version, "purl": purl}
    if group:
        result["group"] = group
    if license_name:
        check(re.fullmatch(r"[A-Za-z0-9 .+()/,:_-]{1,160}", license_name), "Review license label")
        result["licenses"] = [{"license": {"name": license_name}}]
    return result


def read(path):
    # Yarn info includes both patched and original locators, sometimes also virtual peers.
    lock = Path("yarn.lock").read_text(encoding="utf-8")
    expected = set(re.findall(r'^  resolution: "([^"]+@npm:[^"]+)"$', lock, re.M))
    expected_patches = set(re.findall(r'^  resolution: "([^"]+@patch:[^"]+)"$', lock, re.M))
    check(expected, "Empty Yarn lock")
    packages = {}
    patches = {}
    seen_patches = set()
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        row = json.loads(line)
        locator = row["value"]
        if "@workspace:" in locator:
            continue
        item = row["children"]
        match = re.fullmatch(r"((?:@[\w.-]+/)?[\w.-]+)@(npm|patch):(.+)", locator)
        check(match, "Unknown Yarn locator")
        package, source, ref = match.groups()
        version = item["Version"]
        upstream = package + "@npm:" + version
        if source == "patch":
            # Check the full locator before reading a patch file or merging its label upstream.
            check(locator in expected_patches, "Unexpected or stale Yarn patch")
            seen_patches.add(locator)
            if "#optional!builtin<compat/" in ref:
                label = "builtin-compat"
            else:
                local = re.search(r"#~/(\.yarn/patches/[\w.-]+\.patch)::", ref)
                check(local, "Review nonstandard Yarn patch")
                content = subprocess.check_output(["git", "show", "HEAD:" + local[1]])
                label = "sha256:" + hashlib.sha256(content).hexdigest()
            patches.setdefault(upstream, set()).add(label)
            continue
        check(ref == version, "Yarn locator and version disagree")
        scope, _, name = package.rpartition("/")
        label = item.get("Manifest", {}).get("License")
        packages[upstream] = component("npm", scope, name, version, license_name=label)
    check(packages.keys() == expected and patches.keys() <= expected, "Incomplete or stale Yarn inventory")
    check(seen_patches == expected_patches, "Incomplete Yarn patch inventory")
    for locator, labels in patches.items():
        packages[locator]["properties"] = [{"name": "yarn:patch", "value": s} for s in sorted(labels)]
    return packages.values()


def inventory(name, version, tag, commit, rows):
    packages = {}
    for item in rows:
        key = item["purl"]
        check(packages.setdefault(key, item) == item, "Conflicting metadata for " + key)
    check(packages, "No resolved dependencies")
    identity = f"{REPOSITORY}/{name}/{tag}/{commit}"
    root = {"type": "application", "name": name, "version": version, "bom-ref": identity,
            "externalReferences": [{"type": "vcs", "url": f"https://github.com/{REPOSITORY}/commit/{commit}"}],
            "properties": [{"name": "release:tag", "value": tag},
                           {"name": "release:commit", "value": commit},
                           {"name": "release:coverage", "value": "Yarn workspaces including development and optional dependencies"}]}
    return {"bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
            "serialNumber": uuid.uuid5(uuid.NAMESPACE_URL, identity).urn,
            "metadata": {"component": root},
            "components": [packages[k] for k in sorted(packages)]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("commit")
    args = parser.parse_args()
    check(re.fullmatch(r"v\d+\.\d+\.\d+", args.tag), "Expected a stable release tag")
    check(re.fullmatch(r"[a-f0-9]{40}", args.commit), "Expected the full merge SHA")
    check(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == args.commit,
          "Check out the exact release commit")
    subprocess.run(["git", "diff", "--quiet", "HEAD", "--"], check=True)
    versions = json.loads(Path("release-versions.json").read_bytes())
    results = {}
    for name, (key, source) in TARGETS.items():
        data = inventory(name, versions[key], args.tag, args.commit, read(Path(source)))
        results[name + ".cdx.json"] = (json.dumps(data, sort_keys=True, indent=2) + "\n").encode()
    output = Path("release-inventory")
    output.mkdir(exist_ok=False)
    for filename, payload in results.items():
        (output / filename).write_bytes(payload)
        print(f"{hashlib.sha256(payload).hexdigest()}  {filename}")


if __name__ == "__main__":
    main()
