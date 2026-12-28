# The editor's completion list cannot keep a row last

The Edit screen mock ends the link completion list with a quiet "Create “Sto”" row under the
matching notes.

nsh 0.9.0 orders the list itself: `EditorCompletionItem` has `filterText`, matched by the editor's
own scoring, and `sortText`, which only orders equal matches. There is no score, no pinned or
footer row, and no way to keep an item from being the selected one. A "Create" item whose
`filterText` is what was typed matches better than the notes, comes first and takes Enter; padding
the `filterText` does not move it reliably. It would also need `incomplete`, asking again on every
character, because the list is first asked for right after `[[`, with nothing typed.

So the list has no "Create" row. A link to a name no note has is typed as it is and closed with
`]]`; following it offers the note.

Still so in nsh 0.10.0: the item type has no score, pinned or footer field.
Still so in nsh 0.11.1 (9b9260c), by the same declarations.

**Asked of nsh:** a way to present a row after the matched items that is never preselected.
