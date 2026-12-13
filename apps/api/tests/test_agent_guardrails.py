from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from growthos import agents

PASSAGES = [{"id": "approved:1", "title": "Company policy", "content": "Review all drafts.", "ordinal": 1}]


def mock_provider(monkeypatch, args, citations):
    api = MagicMock()
    service = api.__enter__.return_value
    function_call = SimpleNamespace(type="function", function=SimpleNamespace(
        name="read_workspace_passages", arguments=args,
    ), id="call-1")
    first = MagicMock(tool_calls=[function_call])
    first.model_dump.return_value = {"role": "assistant", "tool_calls": []}
    service.chat.completions.create.return_value = SimpleNamespace(
        choices=[SimpleNamespace(message=first)]
    )
    answer = agents.Answer(status="answered", answer="Review drafts.", citation_ids=citations)
    service.chat.completions.parse.return_value = SimpleNamespace(
        choices=[SimpleNamespace(message=SimpleNamespace(parsed=answer))]
    )
    monkeypatch.setattr(agents, "client", lambda: api)
    return service


def test_tool_rejects_unknown_ids(monkeypatch):
    service = mock_provider(monkeypatch, '{"ids":["different-tenant:1"]}', ["approved:1"])
    with pytest.raises(ValueError, match="unauthorized"):
        agents.answer_question("What is our policy?", PASSAGES)
    service.chat.completions.parse.assert_not_called()


def test_response_requires_tool_backed_citations(monkeypatch):
    mock_provider(monkeypatch, '{"ids":["approved:1"]}', ["unknown:1"])
    with pytest.raises(ValueError, match="citation"):
        agents.answer_question("What is our policy?", PASSAGES)


def test_valid_structured_answer_preserves_provenance(monkeypatch):
    mock_provider(monkeypatch, '{"ids":["approved:1"]}', ["approved:1"])
    answer, evidence = agents.answer_question("What is our policy?", PASSAGES)
    assert answer.answer == "Review drafts."
    assert evidence == PASSAGES
