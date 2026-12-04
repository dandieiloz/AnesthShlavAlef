# What to check yourself: updates from Dec 2–4, 2026

This list covers all 13 Claude conversations from Dec 2–4. Claude checked its code with the type checker and linter, but never in a signed-in browser. The question lists come from a **live database snapshot taken on 2026-12-04 at about 08:40**; the queue was running at the time, so some numbers will already have moved.

---

## 0. Snapshot of the database right now

| What | Count | Where to handle it |
|---|---|---|
| Open queue jobs | 112 (108 pending, 4 processing) | מרכז התור |
| Answers waiting in מועמדי חילול | 55 | `/admin/candidates` |
| **Live answers that disagree with the key, with nothing queued** | **49** | see section 3 |
| Flagged "not in current edition" | 9 | queue panel "לא במהדורה" |
| Flagged "missing image" | 5 | queue panel "חסרה תמונה" |
| Enabled questions with no answer yet | 31 | they're among the queued jobs |
| Failed jobs | 0 | the Dec 3 credit-depletion failures are gone |

---

## 1. Deploy (do first)

- [ ] **Push.** Local `main` has 3 commits that aren't on GitHub yet: `ca312e4` formatting, `968bff6` answers v6, `ec39db0` import scripts. Pushing deploys them to Vercel.
- [ ] **Check the deployed app.** The new database columns (`notInEdition*`, `missingImage`, `imageNotNeeded`) are already in production, because `.env` points there. After the deploy, confirm the queue and question pages load without errors.
- [ ] **Vercel time limit.** The parallel queue route allows each job up to 300 seconds, but only if your Vercel plan permits that. On a lower limit, long jobs show as failed; they can be retried.
- [ ] Optional: delete the leftover local branch with `git branch -d flash-first-cascade`.

## 2. Answer queue (מרכז התור)

- [ ] **Finish the 112 open jobs.** They include:
  - the 6 formatting regenerations: #699, #3824, #3841, #3880, #3921, #3923;
  - the image regenerations from Dec 3.
- [ ] **Check the first v6 results:**
  - answers are saved as v6;
  - most of them come from Flash;
  - answers that disagree with the key go to מועמדי חילול instead of going live.
- [ ] **Review the 55 answers in מועמדי חילול**:

  20, 47, 85, 1082, 1242, 1243, 1414, 1421, 1443, 1444, 1453, 1454, 1467, 1492, 1493, 1518, 1520, 1580, 1581, 1608, 2190, 2361, 2767, 2795, 2804, 2944, 3002, 3052, 3157, 3160, 3183, 3193, 3196, 3200, 3220, 3222, 3236, 3253, 3254, 3268, 3274, 3284, 3312, 3352, 3379, 3431, 3446, 3455, 3459, 3471, 3474, 3476, 3512, 3860, 3924
- [ ] **"Not in current edition" (9 questions):** 3150, 3202, 3220, 3236, 3258, 3437, 3438, 3461, 3481. For each one, disable the question or dismiss the flag.
- [ ] **"Missing image" (5 questions):** 3402, 3491, 3494, 3513, 3514. Each also has a queued regeneration. For each one, attach the image or mark it "אין צורך בתמונה", ideally before its job runs.
- [ ] **Your call: image descriptions as alt text.** v6 saves an English description of each question image as its alt text, and that description can give the answer away. For example, Q1442's says "circumferential anechoic fluid", which points to tamponade. Keep this, or ask Claude to stop saving it as alt text.

## 3. Answer keys and answers that disagree

- [ ] **Five questions where the key itself may be wrong:** 2474, 2612, 2618, 3627, 3844. In the Dec 3 test, Flash and Pro each answered on their own and both disagreed with the key the same way.

  | Question | Key | Live answer |
  |---|---|---|
  | 2474 | D | A |
  | 2612 | D | A |
  | 2618 | C | B |
  | 3627 | C | A |
  | 3844 | B | C |

- [ ] **49 live answers that disagree with the key, with no job or candidate pending.** These are older answers. Either the key is wrong (fix it) or the answer is wrong (queue a regeneration):

  158, 285, 797, 1038, 1066, 1249, 1253, 1788, 1795, 2042, 2245, 2248, 2267, 2284, 2288, 2317, 2398, 2455, 2474, 2485, 2515, 2523, 2546, 2577, 2588, 2596, 2618, 2640, 2644, 2650, 2711, 2713, 2739, 2747, 3575, 3584, 3609, 3627, 3663, 3691, 3718, 3838, 3844, 3850, 3873, 3883, 3887, 3932, 3943

  A further 21 disagreeing questions already have a regeneration queued, and Q1608 has a candidate waiting. Those will resolve themselves.
- [ ] **Q1581 has no key.** The source exam highlights A, and the live answer is also A. Set the key to A, then decide on its waiting candidate.
- [ ] **Nahariya 2023 Q12** (oxygen flush valve) was not imported. The exam marks א, but Miller p.579 suggests ג.
- *Resolved, no action needed:* Q1442, the suspected tamponade/thrombus case, got a v6 answer that matches its key C.

## 4. Imported questions

- [ ] **Disabled questions that now have images.** Each has no key, an old v1/v2 answer and a new candidate waiting. Set the key, accept the candidate, then enable the question:
  - Q1082;
  - Ichilov 2026: 1453, 1454, 1467, 1492, 1493, 1518, 1520.
- [ ] **Disabled because the source text was garbled:** Q3343 and Q3358. Both have v6 answers that match their keys. Fix the text by hand (details in Appendix A), then enable them.
- [ ] **Q3500 (Mapleson figure):** only labels 4 and 5 survived in the image; 1–3 are missing.
- [ ] **Duplicate:** #3880 and #3899 are the same Rambam 2023 question, and both are enabled. Disable one.
- [ ] **Questions held back from import:** about 44 rows, each needing an image, an option or an answer. The full list is in Appendix A.
- [ ] **Exams not imported:**
  - **Hadassah 2024:** only the answer file is in Drive. Add the question sheet.
  - **Assuta 2023:** needs hand transcription; about a third of its images are `.emf` files that can't be converted.
  - **Soroka quizzes 16–18** (chapters 49, 60, 62): cut off by a safety filter. Add them through the wizard.
  - **Rambam 2023:** 4 questions with shifted options were left out.
- [ ] **Chapter tags.** Imported questions start in chapter 1 as a placeholder, and the answer run re-tags them. Spot-check a few after their jobs finish.

## 5. Formatting overhaul (Dec 3–4)

The cleanup fixed 1,085 questions automatically and about 400 by hand, and turned the value lists in about 60 stems into bullets.

- [ ] **Look at it on screen** (quiz, `/history/<id>`, forum, retest):
  - Hebrew lines that start with an English term no longer flip;
  - bullet lists render. Good examples: Q2193, Q3031, Q3683.
- [ ] **Check these against the source, where Claude had to interpret garbled text:**
  - **#216 option D:** `2Pa > 100 mmHg` is unclear (PaO₂? BP?), so it was left unchanged.
  - **#307:** the stem was cut off; Claude added `מה מהבאים נכון?`.
  - **#663:** `2AR` was read as α2AR.
  - **#855:** LMA pressures were decoded as 30 / 20 cmH₂O.
  - **#953:** weights were decoded as 100 and 120 lb.
  - **#956:** Hb was changed from `8 mg/dl` to `8 g/dL`.
  - **#3267:** platelets were read as 120K, though the usual cutoff is 100K.
  - **#3509:** blood pressure was read as 198/123.
  - **#3824, #3841, #3880, #3921, #3923:** options were re-aligned after being shifted by one. Confirm they match the source and the key.
- [ ] **Automatic cleanup on save.** Saving a question now cleans its text automatically. That covers the wizard, the edit form, the formatting-issues page, submission approval and the import script. Test it: edit one question to contain `( x )` or `בATN`, and it should save as `(x)` / `ב-ATN`.

## 6. Click-through of UI changes (none seen in a browser yet)

**Quiz**
- [ ] Keyboard shortcuts:
  - 1–4 picks an answer;
  - Shift+1–4 crosses one out;
  - Enter submits, or moves to the next question;
  - ←/→ moves between questions;
  - B bookmarks, S skips;
  - `?` lists the shortcuts.
- [ ] On phones:
  - the action bar is pinned to the bottom;
  - moving to the next question scrolls back to the top;
  - right and wrong answers give a short vibration (not on iPhone).
- [ ] The 🔥 streak counter appears after 3 correct answers in a row.
- [ ] The Immediate/Full answer-mode toggle is now in the ⋯ menu, and full mode shows a "מבחן מלא" badge.
- [ ] Line breaks typed into a question now show.
- [ ] Keyboard focus ring on the options, and loading skeletons shaped like the page.
- [ ] The results screen shows an accuracy ring, a per-chapter breakdown and "Practice my mistakes again".

**Learner pages**
- [ ] **`/study/new` redesign**, at phone, tablet and desktop widths:
  - mode cards;
  - chapter tiles with search, sort and quick-select;
  - the sticky summary panel;
  - the action bar pinned to the bottom on phones.
- [ ] **Chapter quizzes use the main chapter only.** Chapter counts are smaller now as a result. Decide whether the admin chapter pages and history filters should switch to main-chapter-only too; they still count secondary chapters.
- [ ] **Home page:**
  - the community-activity banner sits under the greeting;
  - the spaced-review card. On launch, 209 of 218 users had reviews due, with a median of 30 questions and a maximum of 708. The card offers one 20-question session plus a "+N more" note; check that this reads well.
- [ ] **`/progress`:** accuracy counts each question once, by its latest answer, and each chapter has a mastery badge (Solid / Learning / Not started).
- [ ] **Quiz review page:**
  - All / Wrong / Unsure / Bookmarked filter chips;
  - "Practice my mistakes again".
  - Unsure marks are saved only in the browser where the quiz was taken.
- [ ] **Saved tab:** removing a bookmark shows an Undo toast.
- [ ] **"עלינו" is back:** in the top bar on desktop, and in the avatar menu on phones. It could also be a fifth phone tab if you prefer.

**Admin**
- [ ] **All admin tabs:** full width, and the tabs wrap from tablet width up.
- [ ] **`/admin/users`:**
  - the "עמודות" button hides and shows columns;
  - stat cards are 2 / 3 / 5 per row by screen size.
- [ ] **Hospital statistics:** all hospitals appear, and the grey / yellow / green bars line up.
- [ ] **`/admin/queue`:**
  - quick-select by source, chapter, status and type;
  - shift-click selects ranges;
  - bulk "add selected" and "regenerate selected" buttons;
  - the במקביל selector.
- [ ] **`/admin/candidates`:** each card shows a מפתח: X badge, and a red שונה מהמפתח label when the candidate disagrees with the key.

## 7. Open decisions and ideas (no deadline)

- [ ] **Neon bill (~$10.69/month):**
  - lower the max compute from 2 CU to 0.25–1 CU in the Neon console; that saves about $1–1.50/month;
  - consider a separate dev database, since local `npm run dev` uses production.
- [ ] **Queue cost estimate:** it uses guessed per-token prices. Set the real ones with the `PRICE_*` environment variables.
- [ ] **Faster or cheaper answers, not done yet:**
  - set the reranker to low thinking (it takes about 26s per question);
  - test Flash at medium thinking;
  - use Gemini's Batch API for bulk runs (about half the price).
- [ ] **Timed exam simulation:** on hold until you have the real exam's question count and time limit.
- [ ] **Video questions:** answer generation ignores `videoUrl`. Decide whether to add video input.

---

## Appendix A: questions held back from import

The same list is in `.import-work/held-back.md`. Where the "answer" column has a value, the source already gives it, so you only need to supply what's missing.

| Exam | Question | Missing | Notes / answer |
|---|---|---|---|
| איכילוב 2024 פברואר | VAE (neurosurgery) | correct answer | none marked in source |
| איכילוב 2024 יוני | DDD pacemaker ECG | correct answer | options are 4 tracings; ג looks like DDD |
| בילינסון 2024 א | 15 (Myotonic Dystrophy) | options ג, ד | source has only 2 options |
| בילינסון 2024 ב | Guillain-Barré | option ב | source skips ב |
| בילינסון 2024 ב | renal hypoperfusion mechanism | option ד | only 3 options |
| בילינסון 2024 ב | Aortic Cross-Clamping | which answer | both א and ב highlighted |
| סורוקה 2023 | 15 (mitral valve closure timing) | image with A–D labels | labels lost; answer unknown |
| סורוקה 2023 | 61 (TOF graph) | image | answer א |
| סורוקה 2023 | 74 (platelet thresholds) | clean option text | answer ב |
| סורוקה 2024 | 9 (mitral valve opening timing) | image with A–D labels | same figure issue |
| סורוקה 2024 | 30 (MS, C-section) | correct answer | none highlighted |
| סורוקה 2024 | 31 (right vs left heart pressures) | correct answer | none highlighted |
| סורוקה 2024 | 33 (echo view) | 4th option + image | |
| סורוקה 2024 | 42 (TOF graph) | image | answer ג |
| סורוקה 2024 | 45 (cricothyrotomy/tracheostomy sites) | image with א–ד labels | answer ד |
| סורוקה 2025 בלוק 4 | 3 (lung P-V curves) | image | answer א |
| סורוקה 2025 בלוק 4 | 10 (LV pressure, column 6) | image | answer ג |
| סורוקה 2025 בלוק 4 | 17 (arterial line waveform) | image | answer ד |
| סורוקה 2025 בלוק 4 | 19 (PAC tracing) | image | answer ד |
| סורוקה 2025 בלוק 4 | 21 (mitral PW doppler) | answer + images | none highlighted |
| סורוקה 2025 בלוק 5 | 19 (adductor canal US) | image with label B | answer ד |
| נהריה 2023 | 12 (oxygen flush valve) | which answer | exam says א, Miller p.579 suggests ג |
| בילינסון 2026 | 16 (response surface curves) | image with labels | answer א |
| בילינסון 2026 | 45 (CVP tracing) | image | answer in key.json |
| בילינסון 2026 | 60 (nerve marked with arrow) | image | |
| בילינסון 2026 | 75 (fetal monitor) | image + clean options | |
| בילינסון 2026 | 95 (arrest rhythm) | image + clean options | |
| בילינסון 2026 | 100 (ROTEM) | image | |
| בילינסון 2026 | 14 (clearance), **id 3358, disabled** | elimination constant value | garbled |
| רמב"ם 2025 | ECG after tourniquet, **id 3343, disabled** | option א + ECG image | |
| הדסה 2023 | 7–8 (nephron figure) | image with labels | |
| הדסה 2023 | 24–25 (Astrup case) | clean stems | depend on Q23 |
| הדסה 2023 | fibre types resistant to LA | clean options | |
| הדסה 2023 | 100 (cardiotocogram) | image + clean options | |
| סורוקה 2026 | 44 (FOCUS views) | 4 labeled echo images | answer ד |
| סורוקה 2026 | 49 (capnograph) | image | answer ד |
| סורוקה 2026 | 50 (pressure-time graphs) | image | answer ב |
| סורוקה 2026 | 51 (ANP renal effects) | clean option table | answer ב |
| סורוקה 2026 | 106 (post-laparotomy monitor) | image | answer ב |
| סורוקה 2025 בחנים פרק 12 | 7 (P-V curve) | image | answer ג |
| סורוקה 2025 בחנים פרק 37 | 6, 7, 8, 11 (capnograms) | images | 6=ג, 7=ג, 8=ג, 11=א |
| סורוקה 2025 בחנים ACLS | 1–5 | correct answers | none marked |
| סורוקה 2025 בחנים פרקים 49, 60, 62 | whole quizzes | not imported | |
