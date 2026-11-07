# Rights note for a founder-supplied benchmark plan (DS-022)

Fill in one copy per plan before it enters `recognition-v0`. Keep the filled copy with the image
in `TATVA-DOCS/32-AI-DESIGN-STUDIO/research/recognition-benchmark/`. Never use a member upload, a
web-found image or a listing-site image.

| Field | Answer |
|---|---|
| Benchmark id (for example `rv0-f-001`) | |
| File name and format (PNG, JPEG or PDF page) | |
| SHA-256 of the file as added (after masking) | |
| Who drew the plan (person or firm) | |
| Who owns the plan (copyright holder) | |
| Who gave it to Tatva, and when | |
| Written permission: may Tatva keep a copy and use it to test plan recognition? (quote the words, attach the message or letter) | |
| Is training a model on it allowed? (default: no; the Studio never trains on member uploads) | No |
| May the image itself be committed to the repository? (default: no; labels and hash only) | No |
| Personal data present: names, phone numbers, addresses, plot or survey numbers, signatures, seals | |
| Masking done (what was covered, by whom, on what date) | |
| Kind of drawing: clean CAD, scan, phone photo, hand drawn | |
| Units printed: mm, feet and inches, both, none | |
| Split chosen: dev or holdout | |
| Label written by, and checked by | |
| Withdrawal: who to tell, and how the image and label are deleted | |

Licence row to put in the label (`licence`):

```json
{
  "kind": "founder_supplied",
  "holder": "<owner>",
  "licence_name": "Written permission for Tatva testing",
  "licence_url": "rights note: TATVA-DOCS/32-AI-DESIGN-STUDIO/research/recognition-benchmark/<id>-rights.md",
  "read_on": "<YYYY-MM-DD>",
  "commercial_use": true,
  "notes": "Evaluation only, no training. Personal data masked on <date>."
}
```
