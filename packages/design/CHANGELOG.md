# @tatva/design changelog

Client contracts that other packages rely on. Newest first.

## 12 Dec 2026: AHS-P05.2, a `part` selection kind

- `SelectionKind` gains `part`: one part of a modelled piece. The item's `id` is the piece's id (the
  `object_id`) and the new optional `SelectionItem.part_id` is the part's stable id from its part
  spec (AHS-P03.1). Two items are the same only when kind, id and `part_id` all match.
- New helpers: `partItem(object_id, part_id)` and `pieceOf(item)` (the piece a furniture or part
  item stands for; 2D draws a selected part as its piece).
- `pruneSelection` drops a part whose piece, spec or part id is gone. `selectionSummary` counts
  parts. Delete, move, turn and duplicate offer nothing for a part (no transforms in AHS-P05.2).
- `SELECTION_LAYER.part` is `furniture`: a part follows its piece's layer (hidden or locked).
- New `partPlanBoxes(piece)`: each part's footprint and height on the plan, from the plan's own
  part spec (never a mesh), for the 3D pick layer and the selection words.
