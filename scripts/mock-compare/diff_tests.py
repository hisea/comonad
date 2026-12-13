"""The Diff mock's test file, before ("old") and after ("new")."""

import sys


def case(name, i):
    return f'test("{name}", async () => {{ expect(rank({i})).toBe({i}); }});'


lines = [case(f"path {i}", i) for i in range(71)]
if sys.argv[1] == "new":
    lines[0] = case("pathRank ranks the top file first", 0)
    lines[68 + 1] = case("pathRank keeps one line changed", 80)
    lines[9:12] = [case(f"pathRank replacement {i}", i) for i in range(5)]
print("\n".join(lines))
