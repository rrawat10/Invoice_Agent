from ledger.meter import account, generation


def test_cached_tokens_and_reasoning_are_subsets():
    call = generation("models/gemini-2.5-flash")
    account(
        call,
        {
            "input_tokens": 1000,
            "output_tokens": 200,
            "input_token_details": {"cache_read": 100},
            "output_token_details": {"reasoning": 75},
        },
    )
    assert call["estimatedUsd"] == 0.000773
    assert call["reasoning"] == 75
    unknown = generation("custom")
    account(unknown, {"input_tokens": 100, "output_tokens": 20})
    assert "estimatedUsd" not in unknown
    incomplete = generation("gemini-2.5-flash")
    account(incomplete, {})
    assert "estimatedUsd" not in incomplete
