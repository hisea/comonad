"""The uncommitted changes of the NightCode mock's worktree."""

import os
import sys

root = sys.argv[1]


def edit(path, old, new):
    file = os.path.join(root, path)
    with open(file) as f:
        text = f.read()
    assert old in text, (path, old)
    with open(file, "w") as f:
        f.write(text.replace(old, new, 1))


def append(path, count, what):
    with open(os.path.join(root, path), "a") as f:
        f.writelines(f"// {what} {i}\n" for i in range(count))


def drop(path, count):
    file = os.path.join(root, path)
    with open(file) as f:
        lines = f.readlines()
    with open(file, "w") as f:
        f.writelines(lines[count:])


rs = "ext/comonad-native/src/git.rs"
edit(rs, "    cache.retain", "    let key = normalize(path);\n    let mut cache = self.cache.lock();\n    cache.retain")
edit(rs, "self.branches(dir)?; // ran twice on an unborn repo", "self.refs_once(dir)?;")
drop("ext/comonad-native/src/picker.rs", 40)
append("ext/comonad-native/src/picker.rs", 91, "picked")
drop("src/App.tsx", 31)
append("src/App.tsx", 54, "switch")
drop("src/app/folderTrail.ts", 3)
append("src/app/folderTrail.ts", 9, "trail")
os.remove(os.path.join(root, "src/git/oldCache.ts"))
append("src/WorktreeLag.test.tsx", 212, "lag")
append("README.md", 4, "lag")
