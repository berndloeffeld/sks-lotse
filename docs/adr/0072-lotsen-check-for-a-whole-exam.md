# 0072. Lotsen-Check for a whole exam: one background run, a "sicher" flag, the rest taken over in one step, 20 tokens

Status: Accepted — amends [ADR-0003](0003-synchronous-grading-requests.md) (this one check runs in a background task, the client polls), [ADR-0029](0029-exam-simulation.md) (the self-assessment can start from the Lotse's suggestions), [ADR-0031](0031-ai-answer-check-with-claude-haiku.md) (the model also says whether it is sure) and [ADR-0043](0043-token-based-ai-grading-monetization.md) (the full-exam check it reserved a price for exists, at 20 tokens)

## Context

After handing in a Probeprüfung the learner grades all 30 answers one by one (ADR-0029), and can ask the Lotsen-Check for a suggestion per answer, 1 token each. Most answers are clear: grading them by hand is busywork. The learner wants the Lotse to look at the whole exam and only see the answers it found wrong or wasn't sure of. ADR-0043 had reserved a price for this ("full-exam auto-grading", 25 tokens).

Constraints:
- **The Lotsen-Check only suggests** (ADR-0031): the learner confirms every grade.
- **30 LLM calls don't fit one synchronous request** (ADR-0003): at up to 15 s each they take minutes in sequence, and the grader's process-wide slot cap (5, fail-fast) turns away a burst of 30 in parallel. The hourly per-user cap of single checks (30) equals the exam's size.
- **The model gives no confidence today**: `GradeResult` is outcome, feedback and two checklists.
- Exam answers may be 10,000 characters long; the check takes 1,000.

## Decision

- **A `sicher` field** in the model's structured reply (`GradeResult`), described in the system prompt: false when it wavers between two grades, the answer is ambiguous or only roughly phrased, the model answer leaves room, or a missing figure matters; "im Zweifel false". A sure "richtig" needs every point of the model answer found one by one, and an answer that breaks off mid-sentence is never "richtig": in a local trial before release, a cut-off answer was otherwise graded a sure "richtig" and would have been taken over with the rest; with these rules it came out "teilweise richtig" or "falsch", unsure, in four of four runs, while 16 complete answers stayed sure "richtig". It is asked of every catalog check; the single check shows a hint when false.
- **`POST /exams/{id}/ai-check`** (only while the exam is in `grading`): claims the run with one conditional `UPDATE` (so parallel requests can't both pay), enforces a daily cap of 3 exam checks per learner (`GRADING_MAX_EXAM_CHECKS_PER_DAY`), reserves **20 tokens** and answers **202** with the exam. The calls run in a FastAPI background task with its own session (`get_session_factory`), two at a time, each retried up to 3 times when the grader is busy or the API fails. The results land in one commit at the end. The client polls `GET /exams/{id}` until `ai_check_status` is `done` or `failed`.
- **Answers without a call**: an empty one is "falsch", sure; one over 1,000 characters, a sketch-only model answer or a question gone from the catalog gets no suggestion and is left to the learner.
- **Stored suggestions** on `exam_attempt_questions` (`ai_outcome`, `ai_sicher`, `ai_feedback`, `ai_richtig_genannt`, `ai_fehlt`), the run's state on `exam_attempts` (`ai_check_status`, `ai_check_started_at`, `ai_check_tokens`), like the Kartenaufgaben (ADR-0058). `outcome` stays the learner's.
- **Refunds**: the answers the run couldn't check are refunded pro rata, `ceil(20 × failed / checked)`; a run where every call failed is refunded in full and marked `failed`, and may be started again. A run still `running` after 10 minutes was cut off by a deploy or restart (the background task is in-process): the next read of the exam marks it `failed` and refunds it in full. A run with nothing to send costs nothing.
- **Review**: the grading screen then shows one by one only the ungraded answers whose suggestion isn't a sure "richtig" (or that have none), with the suggestion preselected. The sure "richtig" ones are listed, each can be graded by hand instead, and **`PUT /exams/{id}/grades/accept-suggestions`** takes the rest over as the learner's grades — the explicit confirmation ADR-0031 asks for, given once for all of them. The same completion logic as a single grade closes the exam.
- **20 tokens by default**, not the 25 ADR-0043 reserved: the operator's decision. Unlike the per-question prices (code constants), it is an `app_settings` value (`exam_check_tokens`) the operator changes on `/admin/settings`, like the token packages, since a bundle price is a pricing lever rather than a cost of one call. A run stores the price it started at in `ai_check_tokens`, and every refund is computed from that, so a price change while a run is out changes nothing for it. A settings form that doesn't send the field keeps the current price (frontend and backend deploy apart).
- One `lotse_check_log` row of kind `exam` per run with the tokens it cost; the KPI report and dashboard count it separately.

## Consequences

- The learner reviews typically a third of the exam instead of all of it; the grades stay theirs, and the result page shows the suggestion beside each grade.
- A first background job in the request path of a paid feature. It relies on the single uvicorn worker (CLAUDE.md → Deployment): the in-process run, the stale-run refund and the caps assume one process. Moving to several instances needs a real queue first.
- The `sicher` field costs a few output tokens per check and is the model's own estimate, not a calibrated probability. When it is too often "sicher" for wrong answers, the review misses them: that is why every non-"richtig" suggestion is shown, sure or not.
- Rejected: **the client firing 30 single checks** — the same synchronous requests, but 30 caps hits, 30 token charges and no single price; and a closed tab leaves the exam half checked.
- Rejected: **one synchronous request running all 30** — minutes inside one request (ADR-0003's reason against long requests), and a timeout would lose a paid run.
- Rejected: **"teilweise richtig" as the uncertainty signal** — it says the answer is incomplete, not that the model is unsure; a clear "falsch" would pass unseen if only "teilweise" were shown.
- Rejected: **taking sure suggestions over automatically** — breaks ADR-0031's "the learner confirms"; the one-step confirmation keeps it at one click.
