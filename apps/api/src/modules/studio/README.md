# studio module

The Design Studio member reads (28-DESIGN-STUDIO; Track C Parts 1 to 5). Guests and every signed-in
role read; every route but `GET /studio/status` answers 404 while `features.studio` is off. Idea
designs are read through `candidates()` and `decorate()` in `studio.query.ts` (the `ideas_eligible`
view, an active category, blocks both ways); library designs only through `LibraryReader` (the
`library_designs_eligible` view). The shipped shapes are strict and frozen (D-FO-06): new facts come
on new routes.

## The detail page (TC-5b, D-TC-78 to D-TC-86)

Three reads beside `GET /studio/designs/:id` and `GET /studio/library-designs/:id`, for both design
kinds. Each uses bucket `L-STUDIO-D` (`studio_detail_per_min`) and, for a guest, the per-IP bucket
`L-STUDIO-G` (`studio_guest_per_ip_min`). Each answers 404 `STUDIO_DESIGN_NOT_FOUND` exactly when the
design's own detail route would (unknown, withdrawn, hidden, blocked either way, expired or unlicensed
library design, a row of kind `ai_concept` or `member_post`, the Studio off).

| Route under `/studio/designs/:id` | Answer                    | What                                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET attribution`                 | `StudioDesignAttribution` | `content_kind` and `tag` from `contentKind` and `tagFor` (`@tatva/core`); credit (the professional, the licence text verbatim, or AI); `rights_line` from `studio.rights_line` (null while off); badges from `reviewedBadge` and `siteVerifiedSizesBadge` |
| `GET community`                   | `StudioDesignCommunity`   | `saved`: the viewer has the photo, or the library design (TC-15), on one of their own live boards (the `GET /boards/saved-in` rule); false for a guest or while boards are off                                                                                          |
| `GET same-maker`                  | `StudioSameMakerList`     | `studioSameMakerQuery`: other idea designs by the maker, other projects only, `ideas.related.per_project` per project, at most `studio.feed.same_maker_limit` (6); `{ data: [] }` for a library design                                                    |

Constants until their phases land:

- `likes_count`, `liked` and `comments_count` are always `0`, `false` and `0`. Phases 6 (likes) and 8
  (comments) add the maintained columns and make them real; the shape does not change.
- Both badges are always `false`: no Studio design links to a review or a design scene yet (F-25).
  The predicates need the whole fact, so a stored state alone never turns one on.

No route here serves an external URL: images are Tatva's public image route; the only other URL is a
licence's own attribution link, and only when the licence requires attribution.
