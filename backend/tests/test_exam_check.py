"""The Lotsen-Check of a whole submitted exam (ADR-0072)."""

from datetime import timedelta

import pytest

from app.core.config import settings
from app.domain import pricing as pricing_domain
from app.models.exam_attempt import ExamAttempt
from app.models.lotse_check_log import LotseCheckLog
from app.services import exam as exam_service
from app.services import exam_check
from app.services import pricing as pricing_service
from app.services.grader import GradedAnswer, GradeResult, GradingUnavailable
from tests.test_exams import _answer_and_submit, _seed, _start

PRICE = pricing_domain.DEFAULT_EXAM_CHECK_TOKENS


@pytest.fixture(autouse=True)
def _no_retry_delay(monkeypatch):
    monkeypatch.setattr(exam_check, "RETRY_DELAY_SECONDS", 0)


def _result(outcome="richtig", sicher=True, sanitized=False):
    return GradedAnswer(
        GradeResult(outcome=outcome, sicher=sicher, feedback="ok", richtig_genannt=["a"], fehlt=[]),
        sanitized=sanitized,
    )


def _fake_grader(monkeypatch, decide):
    """`decide(learner_answer)` returns a GradedAnswer or raises; records every call."""
    calls = []

    def fake(question_text, model_answer, learner_answer, topic):
        calls.append(learner_answer)
        return decide(learner_answer)

    monkeypatch.setattr(exam_check, "grade_answer", fake)
    return calls


def _submitted(client, db_session, auth_headers, tokens=PRICE):
    user = _seed(db_session)
    user.token_balance = tokens
    db_session.commit()
    exam = _answer_and_submit(client, auth_headers, _start(client, auth_headers))
    return user, exam


def _check(client, auth_headers, exam):
    return client.post(f"/api/v1/exams/{exam['id']}/ai-check", headers=auth_headers)


def _get(client, auth_headers, exam):
    return client.get(f"/api/v1/exams/{exam['id']}", headers=auth_headers).json()


def _position(answer: str) -> int:
    return int(answer.rsplit(" ", 1)[1])


def test_check_stores_a_suggestion_per_answer_and_charges_the_price(
    client, db_session, auth_headers, monkeypatch
):
    calls = _fake_grader(
        monkeypatch,
        lambda a: _result("falsch", True) if _position(a) == 1 else _result("richtig", _position(a) != 2),
    )
    user, exam = _submitted(client, db_session, auth_headers, tokens=PRICE + 5)

    response = _check(client, auth_headers, exam)

    assert response.status_code == 202, response.text
    assert len(calls) == 30
    body = _get(client, auth_headers, exam)
    assert body["ai_check_status"] == "done"
    by_pos = {q["position"]: q for q in body["questions"]}
    assert (by_pos[1]["ai_outcome"], by_pos[1]["ai_sicher"]) == ("falsch", True)
    assert (by_pos[2]["ai_outcome"], by_pos[2]["ai_sicher"]) == ("richtig", False)
    assert by_pos[3]["ai_richtig_genannt"] == ["a"]
    # Suggestions only: the learner's grades stay empty.
    assert all(q["outcome"] is None for q in body["questions"])
    db_session.refresh(user)
    assert user.token_balance == 5
    assert db_session.query(LotseCheckLog).filter_by(kind="exam").one().tokens == PRICE


def test_check_needs_a_submitted_exam(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result())
    user = _seed(db_session)
    user.token_balance = PRICE
    db_session.commit()
    exam = _start(client, auth_headers)
    assert _check(client, auth_headers, exam).status_code == 409


def test_check_needs_enough_tokens(client, db_session, auth_headers, monkeypatch):
    calls = _fake_grader(monkeypatch, lambda a: _result())
    _, exam = _submitted(client, db_session, auth_headers, tokens=PRICE - 1)
    assert _check(client, auth_headers, exam).status_code == 402
    assert calls == []
    assert _get(client, auth_headers, exam)["ai_check_status"] is None


def test_an_exam_is_checked_only_once(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result())
    user, exam = _submitted(client, db_session, auth_headers, tokens=3 * PRICE)
    assert _check(client, auth_headers, exam).status_code == 202
    assert _check(client, auth_headers, exam).status_code == 409
    db_session.refresh(user)
    assert user.token_balance == 2 * PRICE


def test_empty_and_too_long_answers_need_no_call(client, db_session, auth_headers, monkeypatch):
    calls = _fake_grader(monkeypatch, lambda a: _result())
    _, exam = _submitted(client, db_session, auth_headers)
    attempt = db_session.get(ExamAttempt, exam["id"])
    attempt.questions[0].answer_text = "   "
    attempt.questions[1].answer_text = "x" * (settings.grading_max_answer_chars + 1)
    db_session.commit()

    _check(client, auth_headers, exam)

    assert len(calls) == 28
    by_pos = {q["position"]: q for q in _get(client, auth_headers, exam)["questions"]}
    assert (by_pos[1]["ai_outcome"], by_pos[1]["ai_sicher"]) == ("falsch", True)
    assert by_pos[2]["ai_outcome"] is None


def test_a_busy_call_is_retried(client, db_session, auth_headers, monkeypatch):
    failures = {"left": 2}

    def decide(answer):
        if _position(answer) == 5 and failures["left"]:
            failures["left"] -= 1
            raise GradingUnavailable("too many concurrent checks")
        return _result()

    _fake_grader(monkeypatch, decide)
    user, exam = _submitted(client, db_session, auth_headers)
    _check(client, auth_headers, exam)
    by_pos = {q["position"]: q for q in _get(client, auth_headers, exam)["questions"]}
    assert by_pos[5]["ai_outcome"] == "richtig"
    db_session.refresh(user)
    assert user.token_balance == 0


def test_answers_that_keep_failing_are_refunded_in_part(client, db_session, auth_headers, monkeypatch):
    def decide(answer):
        if _position(answer) <= 3:
            raise GradingUnavailable("APIError")
        return _result()

    _fake_grader(monkeypatch, decide)
    user, exam = _submitted(client, db_session, auth_headers)
    _check(client, auth_headers, exam)
    body = _get(client, auth_headers, exam)
    assert body["ai_check_status"] == "done"
    assert [q["ai_outcome"] for q in body["questions"][:3]] == [None, None, None]
    db_session.refresh(user)
    # ceil(20 * 3 / 30) = 2 back.
    assert user.token_balance == 2
    assert db_session.get(ExamAttempt, exam["id"]).ai_check_tokens == PRICE - 2


def test_a_run_where_every_call_fails_is_refunded_and_can_be_started_again(
    client, db_session, auth_headers, monkeypatch
):
    def fail(answer):
        raise GradingUnavailable("APIError")

    _fake_grader(monkeypatch, fail)
    user, exam = _submitted(client, db_session, auth_headers)
    _check(client, auth_headers, exam)
    assert _get(client, auth_headers, exam)["ai_check_status"] == "failed"
    db_session.refresh(user)
    assert user.token_balance == PRICE
    assert db_session.query(LotseCheckLog).count() == 0

    _fake_grader(monkeypatch, lambda a: _result())
    assert _check(client, auth_headers, exam).status_code == 202
    assert _get(client, auth_headers, exam)["ai_check_status"] == "done"


def test_a_run_cut_off_by_a_restart_is_refunded_on_the_next_read(
    client, db_session, auth_headers, monkeypatch
):
    user, exam = _submitted(client, db_session, auth_headers, tokens=0)
    attempt = db_session.get(ExamAttempt, exam["id"])
    attempt.ai_check_status = "running"
    attempt.ai_check_tokens = PRICE
    attempt.ai_check_started_at = exam_service.now() - exam_check.STALE_AFTER - timedelta(seconds=1)
    db_session.commit()

    assert _get(client, auth_headers, exam)["ai_check_status"] == "failed"
    db_session.refresh(user)
    assert user.token_balance == PRICE
    # A second read refunds nothing more.
    _get(client, auth_headers, exam)
    db_session.refresh(user)
    assert user.token_balance == PRICE


def test_a_recent_run_is_left_running(client, db_session, auth_headers):
    _, exam = _submitted(client, db_session, auth_headers, tokens=0)
    attempt = db_session.get(ExamAttempt, exam["id"])
    attempt.ai_check_status = "running"
    attempt.ai_check_started_at = exam_service.now()
    db_session.commit()
    assert _get(client, auth_headers, exam)["ai_check_status"] == "running"


def test_the_daily_cap_limits_exam_checks(client, db_session, auth_headers, monkeypatch):
    monkeypatch.setattr(settings, "grading_max_exam_checks_per_day", 1)
    _fake_grader(monkeypatch, lambda a: _result())
    user, exam = _submitted(client, db_session, auth_headers, tokens=2 * PRICE)
    assert _check(client, auth_headers, exam).status_code == 202
    _grade_everything(client, auth_headers, exam)
    second = _answer_and_submit(client, auth_headers, _start(client, auth_headers))
    assert _check(client, auth_headers, second).status_code == 429
    db_session.refresh(user)
    assert user.token_balance == PRICE
    assert _get(client, auth_headers, second)["ai_check_status"] is None


def _grade_everything(client, auth_headers, exam):
    positions = [q["position"] for q in exam["questions"]]
    response = client.put(
        f"/api/v1/exams/{exam['id']}/grades/accept-suggestions",
        json={"positions": positions},
        headers=auth_headers,
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_accepting_every_suggestion_completes_the_exam(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result("teilweise_richtig") if _position(a) == 1 else _result())
    _, exam = _submitted(client, db_session, auth_headers)
    _check(client, auth_headers, exam)

    body = _grade_everything(client, auth_headers, exam)

    assert body["status"] == "completed"
    assert body["points"] == 59


def test_accepting_some_suggestions_leaves_the_rest_to_grade(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result())
    _, exam = _submitted(client, db_session, auth_headers)
    _check(client, auth_headers, exam)
    response = client.put(
        f"/api/v1/exams/{exam['id']}/grades/accept-suggestions",
        json={"positions": [2, 3]},
        headers=auth_headers,
    )
    body = response.json()
    assert body["status"] == "grading"
    assert [q["outcome"] for q in body["questions"][:4]] == [None, "richtig", "richtig", None]


def test_accepting_needs_a_suggestion_and_an_ungraded_question(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result())
    _, exam = _submitted(client, db_session, auth_headers)
    url = f"/api/v1/exams/{exam['id']}/grades/accept-suggestions"
    # No check yet: nothing to accept.
    assert client.put(url, json={"positions": [1]}, headers=auth_headers).status_code == 422
    _check(client, auth_headers, exam)
    client.put(
        f"/api/v1/exams/{exam['id']}/questions/1/grade", json={"outcome": "falsch"}, headers=auth_headers
    )
    assert client.put(url, json={"positions": [1]}, headers=auth_headers).status_code == 422
    assert client.put(url, json={"positions": [99]}, headers=auth_headers).status_code == 422
    assert client.put(url, json={"positions": []}, headers=auth_headers).status_code == 422
    # The learner's own grade wasn't overwritten.
    assert _get(client, auth_headers, exam)["questions"][0]["outcome"] == "falsch"


def test_a_sanitized_reply_bumps_the_abuse_counter(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result("falsch", sanitized=_position(a) == 1))
    user, exam = _submitted(client, db_session, auth_headers)
    _check(client, auth_headers, exam)
    db_session.refresh(user)
    assert user.ai_flags_count == 1


def test_refund_share_rounds_in_the_learners_favour():
    assert exam_check.refund_for(20, 0, 30) == 0
    assert exam_check.refund_for(20, 1, 30) == 1
    assert exam_check.refund_for(20, 3, 30) == 2
    assert exam_check.refund_for(20, 30, 30) == 20
    assert exam_check.refund_for(20, 0, 0) == 0
    assert exam_check.refund_for(12, 5, 30) == 2


def test_an_exam_with_nothing_to_send_costs_nothing(client, db_session, auth_headers, monkeypatch):
    calls = _fake_grader(monkeypatch, lambda a: _result())
    user = _seed(db_session)
    user.token_balance = PRICE
    db_session.commit()
    exam = _start(client, auth_headers)
    client.post(f"/api/v1/exams/{exam['id']}/submit", headers=auth_headers)
    assert _check(client, auth_headers, exam).status_code == 202
    assert calls == []
    body = _get(client, auth_headers, exam)
    assert body["ai_check_status"] == "done"
    assert {q["ai_outcome"] for q in body["questions"]} == {"falsch"}
    db_session.refresh(user)
    assert user.token_balance == PRICE


def test_the_check_costs_the_price_the_operator_set(client, db_session, auth_headers, monkeypatch):
    _fake_grader(monkeypatch, lambda a: _result())
    pricing_service.set_prices(db_session, signup_bonus_tokens=6, packages={}, exam_check_tokens=12)
    user, exam = _submitted(client, db_session, auth_headers, tokens=12)
    assert _check(client, auth_headers, exam).status_code == 202
    db_session.refresh(user)
    assert user.token_balance == 0
    assert db_session.get(ExamAttempt, exam["id"]).ai_check_tokens == 12


def test_a_run_refunds_the_price_it_was_started_at(client, db_session, auth_headers, monkeypatch):
    # A price change while the run is out must not change what it gives back.
    user, exam = _submitted(client, db_session, auth_headers, tokens=0)
    attempt = db_session.get(ExamAttempt, exam["id"])
    attempt.ai_check_status = "running"
    attempt.ai_check_tokens = 25
    attempt.ai_check_started_at = exam_service.now() - exam_check.STALE_AFTER - timedelta(seconds=1)
    db_session.commit()
    pricing_service.set_prices(db_session, signup_bonus_tokens=6, packages={}, exam_check_tokens=12)
    _get(client, auth_headers, exam)
    db_session.refresh(user)
    assert user.token_balance == 25
