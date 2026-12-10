from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class Report:
    title: str
    lines: list[str] = field(default_factory=list)

    def render(self) -> str:
        """Render the report as Markdown."""
        body = "\n".join(f"- {line}" for line in self.lines)
        return f"# {self.title}\n\n{body}\n"


def load(path: Path) -> Report:
    text = path.read_text(encoding="utf-8")
    return Report(title=path.stem, lines=text.splitlines())
