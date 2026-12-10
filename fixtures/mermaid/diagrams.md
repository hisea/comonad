# Diagrams

Five kinds of Mermaid diagram, and one that cannot be drawn.

## Flowchart

```mermaid
flowchart LR
  Agent[Coding agent] -->|writes| Files[(Working tree)]
  Files -->|reloads| Comonad{{Comonad}}
  Comonad -->|annotations| Store[(Annotation store)]
  Store -->|MCP| Agent
```

## Sequence

```mermaid
sequenceDiagram
  participant U as User
  participant C as Comonad
  participant A as Agent
  U->>C: Comment on a range
  A->>C: list_annotations
  C-->>A: Pending annotations
  A->>C: mark_handled(id, reply)
  C-->>U: Shows the reply under Resolved
```

## Class

```mermaid
classDiagram
  class Annotation {
    +String id
    +String kind
    +String quote
    +bool stale
    +reanchor(text) Annotation
  }
  class Store {
    +list(folder) Annotation[]
    +markHandled(id, reply)
  }
  Store "1" o-- "*" Annotation
```

## State

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Sent: copied or fetched
  Sent --> Handled: mark_handled
  Handled --> Pending: reopen
  Pending --> Stale: quote gone
  Stale --> Pending: quote back
```

## Gantt

```mermaid
gantt
  title Comonad
  dateFormat YYYY-MM-DD
  section Viewer
  Code view       :done, a1, 2026-10-01, 14d
  Markdown view   :done, a2, after a1, 10d
  Diagrams        :active, a3, after a2, 5d
  section Feedback
  Annotations     :done, b1, 2026-10-05, 20d
  MCP server      :b2, after b1, 7d
```

## Invalid

```mermaid
flowchart TD
  A[Unclosed --> B
```
