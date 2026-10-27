# ideas module

Ideas feed, detail, search and related (roadmap A2; MB-4 and MB-5). Every read selects from the
`ideas` view, which holds the whole eligibility rule. Blocks apply per viewer, both ways.

| Route | What |
|---|---|
| `GET /ideas` | Feed in the published order (main photo first, newest work first). Also continues a search when given a search cursor |
| `GET /ideas/{id}` | One idea (C-02) |
| `POST /ideas/search` | Search (C-03): dictionary chips folded into the filters, the rest matched by word similarity over `portfolio_projects.search_text` |
| `GET /ideas/{id}/related` | Up to 8 related ideas: same room, shared active style, same trade, same area |

## Search cursor contract (MB-5, D-MB5-12)

A search answer's `next_cursor` is signed like every cursor. Its sort tuple is
`["s", score, is_main, pro_newest, published_at, state]`, where `state` is the JSON of the folded
filters and the text (`{ f, t }`), and its hash is `inputHash({ scope: "ideas-search", f, t })`.

- `POST /ideas/search` with the same body and `cursor` continues the search; the hash is recomputed
  from the body, so a cursor from another text or filter set is `400 INVALID_CURSOR`.
- `GET /ideas?cursor=<search cursor>` continues the same search and answers the feed shape
  (`IdeaList`). Any filter in the query string next to a search cursor is `400 INVALID_CURSOR`.
- The app uses the POST form, so the words never sit in a request line or an access log.

The text is never logged. Statement timeouts come from `ideas.search` (`503 SERVICE_UNAVAILABLE`).
