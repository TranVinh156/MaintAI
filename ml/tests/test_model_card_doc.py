"""MODEL_CARD.md phải khớp với mô hình và lần đánh giá hiện tại (Ch. 10 tài liệu hóa mô hình, Ch. 24 truy vết)."""
import json
from pathlib import Path

from src import model_card
from src.policy import load_policy

ML_DIR = Path(__file__).resolve().parent.parent


def test_model_card_doc_is_up_to_date(card, evaluation):
    expected = model_card.render(card, load_policy(), evaluation)
    actual = (ML_DIR / "MODEL_CARD.md").read_text(encoding="utf-8").replace("\r\n", "\n")
    assert actual == expected, "MODEL_CARD.md đã cũ: chạy python -m src.model_card"


def test_model_card_doc_names_current_versions(card, policy):
    text = (ML_DIR / "MODEL_CARD.md").read_text(encoding="utf-8")
    assert card["model_version"] in text and policy["policy_version"] in text


def test_evaluation_belongs_to_current_model(card, evaluation):
    assert evaluation["model_version"] == card["model_version"]
    assert json.dumps(evaluation["targets"])  # mục tiêu có mặt để model card so sánh
