# Mermaid manual test

A page for checking Mermaid rendering by eye: every diagram type the vendored
Mermaid (12.3.0) supports, then the edge cases. Open it in Comonad, switch
between light and dark themes, zoom in and out, and annotate a few diagrams.

Each section says what to look for.

## 1. Flowchart

Shapes, subgraphs, edge styles, labels and a styled node.

```mermaid
flowchart LR
  start([Start]) --> read[/Read file/]
  read --> parse{Parse ok?}
  parse -- yes --> render[[Render]]
  parse -- no --> err>Show error]
  render --> cache[(Cache)]
  cache -.-> render
  render ==> done((Done))

  subgraph Native ["Rust (ext/comonad-native)"]
    parse
    cache
  end

  classDef hot fill:#fde68a,stroke:#b45309,color:#1f2937
  class render hot
```

Top to bottom, with a long label that must wrap:

```mermaid
flowchart TD
  A["A long label that should wrap onto several lines instead of making the node very wide"] --> B
  B --> C & D
  C --> E
  D --> E
  E --> A
```

## 2. Sequence diagram

Activations, notes, loops, alternatives and autonumbering.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant App as Comonad
  participant Rust as comonad-native
  participant Git

  User->>App: Cmd+Shift+F "theme"
  activate App
  App->>Rust: search(query)
  activate Rust
  loop each 50 ms
    Rust->>Git: read git grep output
    Git-->>Rust: records
    Rust-->>App: new hits
  end
  deactivate Rust
  alt hits found
    App-->>User: show results
  else no hits
    App-->>User: "No results"
  end
  Note over App,Rust: Parsing stays off the UI thread
  deactivate App
```

## 3. Class diagram

```mermaid
classDiagram
  class Theme {
    +String name
    +Appearance appearance
    +Map~String,String~ tokens
    +load(path) Theme
  }
  class VsCodeTheme {
    +tokenColors
    +colors
  }
  class ZedTheme {
    +syntax
    +style
  }
  Theme <|-- VsCodeTheme
  Theme <|-- ZedTheme
  Theme "1" *-- "many" Token : has
  Settings o-- Theme : current
```

## 4. State diagram

Nested states, a fork and a note.

```mermaid
stateDiagram-v2
  [*] --> Clean
  Clean --> Dirty: edit
  Dirty --> Clean: save
  Dirty --> Conflict: changed on disk
  Conflict --> Dirty: keep mine
  Conflict --> Clean: reload
  state Conflict {
    [*] --> Asking
    Asking --> Merging: merge
    Merging --> [*]
  }
  note right of Conflict: The disk is the source of truth
  Clean --> [*]
```

## 5. Entity relationship

```mermaid
erDiagram
  FILE ||--o{ ANNOTATION : has
  ANNOTATION ||--|{ RANGE : covers
  ANNOTATION }o--|| SESSION : "sent in"
  FILE {
    string path
    string hash
  }
  ANNOTATION {
    string id
    string text
    datetime created
  }
```

## 6. Gantt

```mermaid
gantt
  title Comonad plan
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section Navigation
    Quick open        :done, a1, 2026-12-09, 1d
    Search contents   :done, a2, after a1, 1d
  section Appearance
    Themes            :done, b1, 2026-12-10, 1d
    giallo            :active, b2, after b1, 2d
    Own diff view     :b3, after b2, 3d
  section Release
    Use it for a week :crit, c1, after b3, 7d
```

## 7. Pie

```mermaid
pie showData
  title Disk use by build folders (GB)
  "radian/target" : 14
  "comonad/target" : 8.7
  "Task worktrees" : 20
  "Caches" : 20
```

## 8. User journey

```mermaid
journey
  title Reviewing an agent's change
  section Open
    Open the repo: 5: User
    Find the changed file: 4: User
  section Review
    Read the diff: 4: User
    Annotate a line: 5: User
    Send annotations to the agent: 5: User, Agent
```

## 9. Git graph

```mermaid
gitGraph
  commit id: "layout"
  branch work/T-0028-themes
  checkout work/T-0028-themes
  commit id: "theme model"
  commit id: "settings view"
  checkout main
  commit id: "search"
  merge work/T-0028-themes
  commit id: "fonts"
```

## 10. Mindmap

```mermaid
mindmap
  root((Comonad))
    Reading
      Code view
      Markdown
      Mermaid
    Reviewing
      Diff
      Annotations
    Navigation
      Quick open
      Search
      Palette
```

## 11. Timeline

```mermaid
timeline
  title Comonad, December 2026
  12-09 : Name and stack decided : nsh spike
  12-10 : Search and palette : Themes : Images
  12-11 : giallo : Own diff view
```

## 12. Quadrant chart

```mermaid
quadrantChart
  title Highlighters
  x-axis Slow --> Fast
  y-axis Few themes --> Many themes
  quadrant-1 Pick
  quadrant-2 Theme-rich, slow
  quadrant-3 Avoid
  quadrant-4 Fast, few themes
  giallo: [0.75, 0.85]
  arborium: [0.55, 0.6]
  nsh built-in: [0.9, 0.1]
```

## 13. XY chart (beta)

```mermaid
xychart-beta
  title "Open time by file size"
  x-axis [1k, 5k, 10k, 26k]
  y-axis "ms" 0 --> 400
  bar [40, 70, 110, 180]
  line [40, 70, 110, 180]
```

## 14. Sankey (beta)

```mermaid
sankey-beta
Tasks,Merged,30
Tasks,Reworked,8
Reworked,Merged,7
Reworked,Cancelled,1
```

## 15. Block diagram (beta)

```mermaid
block-beta
  columns 3
  UI["TSX in QuickJS"]:3
  Editor Diff Markdown
  Native["Rust: search, images, highlight"]:3
```

## 16. Packet (beta)

```mermaid
packet-beta
  0-15: "Source port"
  16-31: "Destination port"
  32-63: "Sequence number"
```

## 17. Architecture (beta)

```mermaid
architecture-beta
  group app(cloud)[Comonad]
  service ui(server)[UI] in app
  service native(database)[Native] in app
  service disk(disk)[Disk]
  ui:R --> L:native
  native:B --> T:disk
```

## 18. Kanban

```mermaid
kanban
  todo[To do]
    t38[Own diff view]
  doing[In progress]
    t37[giallo highlighting]
  done[Done]
    t28[Themes]
    t26[Search contents]
```

## 19. Requirement diagram

```mermaid
requirementDiagram
  requirement fast_open {
    id: 1
    text: Opening a file takes under 0.2 s
    risk: medium
    verifymethod: test
  }
  element timing_test {
    type: test
  }
  timing_test - verifies -> fast_open
```

---

# Edge cases

## 20. Chinese and emoji labels

```mermaid
flowchart LR
  A[打开文件] --> B{格式正确？}
  B -- 是 --> C[渲染 🎨]
  B -- 否 --> D[显示错误 ⚠️]
```

## 21. Init directive (forest theme)

The diagram should use the forest theme whatever the app theme is.

```mermaid
%%{init: {"theme": "forest"}}%%
flowchart LR
  A --> B --> C
```

## 22. Invalid diagram

This one has a syntax error. It should show a readable error, not a blank
space or a crash, and the rest of the page must still render.

```mermaid
flowchart LR
  A --> 
  B -->> --> C
```

## 23. Unknown diagram type

```mermaid
notADiagram
  A --> B
```

## 24. Empty block

```mermaid
```

## 25. Inside a list and a blockquote

1. A step with a diagram:

   ```mermaid
   flowchart LR
     one --> two
   ```

2. The next step.

> Quoted diagram:
>
> ```mermaid
> flowchart LR
>   quoted --> diagram
> ```

## 26. A wide diagram

Should scroll or scale, not overflow the page.

```mermaid
flowchart LR
  n1 --> n2 --> n3 --> n4 --> n5 --> n6 --> n7 --> n8 --> n9 --> n10 --> n11 --> n12 --> n13 --> n14 --> n15 --> n16
```

## 27. A tall, busy diagram

Checks render time and scrolling past it.

```mermaid
flowchart TD
  r --> a1 & a2 & a3 & a4 & a5
  a1 --> b1 & b2 & b3
  a2 --> b4 & b5 & b6
  a3 --> b7 & b8 & b9
  a4 --> b10 & b11 & b12
  a5 --> b13 & b14 & b15
  b1 & b2 & b3 & b4 & b5 --> c1
  b6 & b7 & b8 & b9 & b10 --> c2
  b11 & b12 & b13 & b14 & b15 --> c3
  c1 & c2 & c3 --> z
```

## 28. Not Mermaid

A plain code block labelled `mermaid-like` must stay code:

```mermaid-like
flowchart LR
  A --> B
```

The end. Scroll back to the top: the diagrams should not re-render or jump.
