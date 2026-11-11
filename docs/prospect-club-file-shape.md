# Club list file — the one agreed shape (used by the data gatherers AND the importer)

A JSON file:

```json
{
  "generatedOn": "2026-11-11",
  "clubs": [
    {
      "name": "Sheffield German Shepherd Dog Club",
      "breeds": ["German Shepherd Dog"],
      "clubType": "breed_club",
      "region": "South Yorkshire",
      "country": "England",
      "website": "https://example.org.uk",
      "facebookUrl": null,
      "entrySystem": "unknown",
      "entrySystemNote": null,
      "isLimitedCompany": null,
      "shows": [ { "date": "2027-04-11", "type": "championship", "note": null } ],
      "sourceUrl": "https://example.org.uk/shows",
      "sourceCheckedOn": "2026-11-11",
      "notes": null
    }
  ],
  "skipped": [ { "source": "https://…", "reason": "terms forbid reuse" } ]
}
```

Field rules:
- `name` — the club's name as the club itself writes it. Required.
- `breeds` — an ARRAY of breed names, each EXACTLY as in `breeds-by-group.json` (same folder).
  Spelling and brackets must match, e.g. `"Retriever (Flat Coated)"`, `"German Shepherd Dog"`.
  A club for one breed has one name. A club that covers several varieties has several, e.g.
  `["Chihuahua (Long Coat)", "Chihuahua (Smooth Coat)"]`. A club not tied to a breed has `[]`.
  (AMENDED 11 Nov 16:20: this replaces the earlier single `breed` field. The final merged file
  uses `breeds`; one row per club.)
- `clubType` — one of `breed_club`, `regional_group`, `breed_council`, `general_society`, `other`.
- `region` — county or area as the club states it, free text, or `null`.
- `country` — `England`, `Scotland`, `Wales`, `Northern Ireland` or `null`.
- `website`, `facebookUrl` — the club's OWN pages, or `null`.
- `entrySystem` — one of `unknown`, `fossedata`, `higham_press`, `mbj_zooza`,
  `online_show_entry`, `dog_biz`, `arena`, `postal_only`, `remi`, `other`.
  Only set it when the club's own page says or links where its entries are taken.
  `entrySystemNote` — a few words on what you saw, or `null`.
- `isLimitedCompany` — `true` only if the club's own name or site says "Ltd"/"Limited";
  otherwise `null` (never `false` by guesswork).
- `shows` — show dates in 2026 or 2027 seen on the club's own pages. `date` is `YYYY-MM-DD`.
  `type` is one of `championship`, `open`, `limited`, `premier_open`, `regional`, `unknown`.
  Empty array if none seen.
- `sourceUrl` — the page the row's facts came from. Required. `sourceCheckedOn` — today, `YYYY-MM-DD`.
- `notes` — anything useful about the CLUB (not people), or `null`.

**No people, ever, in this file.** No names of individuals, no personal or club email addresses,
no phone numbers, no postal addresses. People are added by hand in the admin page later.
