# ruff: noqa: E501  (mẫu tài liệu: các dòng chữ dài là nội dung Markdown)
"""Sinh MODEL_CARD.md cho người đọc (Ch. 10: tài liệu hóa giao diện mô hình, theo mẫu Mitchell và cộng sự 2019).

Phần chữ nằm trong mẫu dưới đây; mọi con số lấy từ model_card.json và reports/evaluation.json của
phiên bản đang phục vụ, nên tài liệu không thể lệch với lần đánh giá. tests/test_model_card_doc.py đỏ khi
MODEL_CARD.md cũ hơn evaluation.json: đánh giá lại thì chạy lại lệnh này.

Chạy:  cd ml && python -m src.model_card      (pipeline tự chạy khi đưa phiên bản mới vào dùng)
"""
import json
import sys
from pathlib import Path

from . import config, datasets
from .policy import load_policy

OUT = config.PROJECT_DIR / "MODEL_CARD.md"


def _pct(x):
    return f"{100 * x:.1f}%".replace(".", ",")


def _num(x, digits=3):
    return f"{x:.{digits}f}".replace(".", ",")


def _int(x):
    return f"{x:,}".replace(",", ".")


def _ci(ci):
    return f"{_pct(ci[0])} đến {_pct(ci[1])}"


def _dataset(sha256: str) -> str:
    """Dòng dataset của model card: định danh trong data/datasets.json, license, mã băm."""
    d = datasets.by_sha(sha256)
    if d is None:
        return f"chưa đăng ký trong `data/datasets.json`, mã băm `{sha256[:16]}…`"
    return f"`{d['dataset_id']}`, license {d['license']}, mã băm `{sha256[:16]}…`; nguồn và giới hạn: `data/DATASHEET.md`"


def _hybrid_section(ev: dict) -> str:
    """Mục hybrid luật và ML, chỉ có khi evaluation.json có phần hybrid."""
    hy = ev.get("hybrid")
    if not hy:
        return ""
    ml, hb = hy["ml"], hy["hybrid"]
    stress = "\n".join(f"| {name} | {_pct(s['ml_recall_inspect'])} | {_pct(s['hybrid_recall_inspect'])} |"
                       for name, s in hy["stress"].items())
    return f"""## 7. Hybrid luật và ML

Mức cảnh báo cuối theo bảng quyết định `{hy['hybrid_version']}`. Server nạp bảng này từ `decision_versions` và áp trong luồng xử lý; `/decide` của dịch vụ ML cho cùng kết quả, dùng để đánh giá và gỡ lỗi:
- INSPECT khi điểm ML từ ngưỡng alert trở lên, **hoặc luật lõi HDF, PWF, OSF kích hoạt**.
- WATCH khi điểm ML từ ngưỡng watch trở lên, hoặc dao trong cửa sổ mòn 200 đến 240 phút và điểm ML từ {_num(hy['twf_min_risk'], 2)} trở lên. Mức cổng này chọn trên validation.
- Cửa sổ mòn dao chỉ đẩy lên WATCH, vì đưa vào INSPECT làm Precision rơi dưới mục tiêu.

| Trên tập test | Chỉ ML | Hybrid |
|---|---|---|
| Recall ở mức INSPECT | {_pct(ml['recall_inspect'])} | {_pct(hb['recall_inspect'])} |
| Precision ở mức INSPECT | {_pct(ml['precision_inspect'])} | {_pct(hb['precision_inspect'])} |
| Recall tính cả WATCH | {_pct(ml['recall_inspect_or_watch'])} | {_pct(hb['recall_inspect_or_watch'])} |
| Số bản ghi ở mức WATCH | {ml['watch_records']} | {hb['watch_records']} |
| Ca TWF bắt được ở mức WATCH hoặc INSPECT | {ml['twf_caught_inspect_or_watch']}/{ml['twf_failures']} | {hb['twf_caught_inspect_or_watch']}/{hb['twf_failures']} |

**Lưới an toàn khi ML xuống cấp**, Recall ở mức INSPECT:

| Kịch bản | Chỉ ML | Hybrid |
|---|---|---|
{stress}

Luật dùng chính các cảm biến mà mô hình dùng, nên khi cảm biến lệch thì luật cũng lệch theo; trường hợp đó dựa vào giám sát drift.

"""


def render(card: dict, policy: dict, ev: dict) -> str:
    test = ev["test"]
    ml = test["ml"]
    stats = card["validation_stats"]
    t = policy["thresholds"]
    base = test["baselines"]
    names = {"gradient_boosting": "Gradient Boosting", "random_forest": "Random Forest",
             "logistic_regression": "Logistic Regression", "rule_full": "Luật đầy đủ", "rule_core": "Luật lõi"}

    baseline_rows = "\n".join(
        f"| {names.get(k, k)}{' **(đang dùng)**' if k == card['selected_model'] else ''} | {_pct(b['recall'])} | "
        f"{_pct(b['precision'])} | {b['confusion']['fp']} | {_num(b['false_alarm_per_1000'], 1)} |"
        for k, b in base.items())
    mode_rows = "\n".join(
        f"| {m} | {s['n']} | {_pct(s['recall'])} |"
        for m, s in test["slices_failure_mode_ml"].items() if m != "all_known_modes")
    type_rows = "\n".join(
        f"| {k} | {s['failures']} | {_pct(s['recall'])} |" for k, s in test["slices_type_ml"].items())
    hard_rows = "\n".join(
        f"| {k} | {h['n']} | {h['failures']} | {_pct(h['recall'])} | {h['false_alarms']} |"
        for k, h in test["hard_cases_ml"].items())
    prov = ev["provenance"]

    return f"""# Model card: MaintAI ML Component

> Tài liệu sinh tự động bởi `python -m src.model_card` từ model card và báo cáo đánh giá của phiên bản đang dùng.
> Không sửa tay phần số liệu; sửa phần chữ trong `src/model_card.py`.

## 1. Thông tin mô hình

| Mục | Giá trị |
|---|---|
| Phiên bản mô hình | `{card['model_version']}` |
| Phiên bản policy ngưỡng | `{policy['policy_version']}` |
| Ngày train | {card['created_at']} |
| Thuật toán | {names.get(card['selected_model'], card['selected_model'])}, chọn theo PR-AUC trên validation |
| Đầu vào | 6 trường: loại máy L, M, H và 5 cảm biến: nhiệt độ không khí, nhiệt độ quá trình, tốc độ quay, mô-men xoắn, độ mòn dao |
| Đặc trưng | {len(card['features'])} đặc trưng, gồm 4 đặc trưng vật lý dẫn xuất: công suất, chênh lệch nhiệt độ, độ căng, tỉ lệ độ căng |
| Đầu ra | `risk_score` từ 0 đến 1, điểm theo từng loại hỏng TWF, HDF, PWF, OSF, giải thích 3 đại lượng ảnh hưởng nhất |
| Thư viện | scikit-learn {card['sklearn_version']}, môi trường khóa trong `requirements-serve.lock` |
| Nhóm phụ trách | Team ML của MaintAI |

Mô hình chỉ trả điểm rủi ro. Server so điểm với ngưỡng trong policy để ra mức cảnh báo:
INSPECT khi điểm từ {_num(t['alert'], 4)} trở lên, WATCH khi điểm từ {_num(t['watch'], 4)} đến dưới {_num(t['alert'], 4)},
còn lại là NORMAL. Đổi ngưỡng là phát hành policy mới và cần người thứ hai duyệt; mô hình giữ nguyên.

## 2. Mục đích sử dụng

**Dùng cho:** cảnh báo sớm nguy cơ hỏng máy CNC trong xưởng, để trưởng ca và kỹ thuật viên ưu tiên kiểm tra.
Mỗi cảnh báo đều có người xem xét trước khi hành động.

**Không dùng cho:**
- Tự động dừng máy hoặc ra quyết định bảo trì khi không có người xem.
- Máy hoặc cảm biến ngoài miền dữ liệu train; bản ghi ngoài khoảng hợp lệ nhận trạng thái UNRELIABLE và không bao giờ bị coi là bình thường.
- Dự đoán thời điểm hỏng hay tuổi thọ còn lại; mô hình chỉ đánh giá rủi ro tại bản ghi hiện tại.
- Thay thế Rule Engine; luật lõi vẫn chạy song song và nâng mức cảnh báo khi mô hình bỏ sót.

## 3. Dữ liệu

| Mục | Giá trị |
|---|---|
| Nguồn | AI4I 2020 Predictive Maintenance, dữ liệu mô phỏng, {_int(stats['n_total'])} bản ghi |
| Tỉ lệ hỏng | {stats['n_failure']} ca, {_pct(stats['failure_rate'])} |
| Chia dữ liệu | train {_int(stats['n_train'])}, validation {_int(stats['n_val'])}, test {_int(stats['n_test'])}; phân tầng theo nhãn hỏng, seed {stats['seed']} |
| Số ca hỏng | train {stats['failures_train']}, validation {stats['failures_val']}, test {stats['failures_test']} |
| Dataset | {_dataset(prov['data_sha256'])} |

Ngưỡng chọn trên validation; tập test chỉ dùng để báo cáo kết quả cuối.
Các cột nhãn và định danh bị loại khỏi đặc trưng: {', '.join(card['forbidden_columns_excluded'])}.

## 4. Kết quả trên tập test

Mục tiêu của đề tài: Recall ≥ {_pct(ev['targets']['recall_failure'])}, Precision ≥ {_pct(ev['targets']['precision_failure'])}.

| Chỉ số | Giá trị | Khoảng tin cậy 95% |
|---|---|---|
| Recall | {_pct(ml['recall'])} | {_ci(ml['ci']['recall'])} |
| Precision | {_pct(ml['precision'])} | {_ci(ml['ci']['precision'])} |
| PR-AUC | {_num(ml['pr_auc'])} | |
| Ma trận nhầm lẫn | TP {ml['confusion']['tp']}, FN {ml['confusion']['fn']}, FP {ml['confusion']['fp']}, TN {ml['confusion']['tn']} | |
| Cảnh báo sai trên 1.000 bản ghi | {_num(ml['false_alarm_per_1000'], 1)} | |
| Tỉ lệ bản ghi cần người xem | {_pct(ml['human_review_rate'])} | |

Khoảng tin cậy tính bằng bootstrap {ml['ci']['n_boot']} lần. Tập test chỉ có {ml['n_failures']} ca hỏng nên khoảng còn rộng:
cận dưới của Recall là {_pct(ml['ci']['recall'][0])}, thấp hơn mục tiêu.

**So với các phương án khác trên cùng tập test**, mỗi phương án dùng ngưỡng chọn trên validation:

| Phương án | Recall | Precision | Cảnh báo sai | Trên 1.000 bản ghi |
|---|---|---|---|---|
{baseline_rows}

## 5. Kết quả theo nhóm

**Theo loại hỏng:**

| Loại hỏng | Số ca | Recall |
|---|---|---|
{mode_rows}

**Theo loại máy:**

| Loại máy | Số ca hỏng | Recall |
|---|---|---|
{type_rows}

**Ca khó:**

| Nhóm | Số bản ghi | Số ca hỏng | Recall | Cảnh báo sai |
|---|---|---|---|---|
{hard_rows}

## 6. Giới hạn và rủi ro

- **Hỏng do mòn dao TWF bị bỏ sót nhiều:** Recall chỉ {_pct(test['slices_failure_mode_ml']['TWF']['recall'])} trên {test['slices_failure_mode_ml']['TWF']['n']} ca. Hybrid ở mục 7 bổ sung luật cửa sổ mòn dao ở mức WATCH.
- **Mẫu nhỏ ở một số nhóm:** máy loại H chỉ có {test['slices_type_ml']['H']['failures']} ca hỏng trên test; con số Recall của nhóm này chưa đủ tin cậy.
- **Ngưỡng không có biên an toàn:** ngưỡng cảnh báo trùng điểm của một ca hỏng trên validation; dữ liệu thay đổi nhẹ có thể làm mất ca đó.
- **Dữ liệu mô phỏng:** AI4I 2020 không phải dữ liệu xưởng thật. Cần giám sát drift khi chạy thật và train lại theo quy tắc trong `docs/trien-khai-ml.md`.
- **Sai đơn vị cảm biến** như mô-men tính bằng kNm vẫn qua được kiểm tra khoảng hợp lệ ở một số giá trị; việc phát hiện dựa vào giám sát drift.
- **Giải thích là xấp xỉ:** thay từng đại lượng bằng trung vị của tập train rồi đo mức điểm giảm; chỉ nên dùng để gợi ý hướng kiểm tra.

{_hybrid_section(ev)}## 8. Triển khai

- Dịch vụ FastAPI trong container `ml`, endpoint `/predict` chỉ trả điểm, `/decide` trả mức cảnh báo hybrid, `/predict_batch`, `/validate`, `/health`.
- Phiên bản chọn bằng biến `MODEL_VERSION`; phiên bản không hợp lệ, lệch niêm phong hoặc khác phiên bản scikit-learn thì dịch vụ không khởi động.
- Server ngắt chờ sau 1.500 ms và chuyển sang Rule Engine khi ML lỗi, chậm hoặc lệch phiên bản với policy.
- Latency, thông lượng, tài nguyên và quy trình rollback: xem `docs/trien-khai-ml.md` trong repo MaintAI.

## 9. Truy vết

| Mục | Giá trị |
|---|---|
| Protocol chia | {json.dumps(prov['split_source'], ensure_ascii=False)} |
| Môi trường đánh giá | Python {prov['python']}, scikit-learn {prov['sklearn']}, numpy {prov['numpy']}, pandas {prov['pandas']} |
| Gói mô hình | `MANIFEST.json` niêm phong mã băm từng file, dữ liệu train, commit và môi trường; dịch vụ ML kiểm trước khi nạp, `/health` trả `manifest_sha256` |
| Mỗi dự đoán | Bảng `predictions` của Server lưu `model_version`, `policy_version`, `decision_version`, `alert_source` và điểm; bản ghi gốc ở `sensor_readings`, nối qua `reading_id` |
"""


def write(models_dir: Path, reports_dir: Path | None = None, out: Path | None = None) -> Path:
    reports_dir, out = reports_dir or config.REPORTS_DIR, out or OUT
    card = json.loads((models_dir / "model_card.json").read_text(encoding="utf-8"))
    ev = json.loads((reports_dir / "evaluation.json").read_text(encoding="utf-8"))
    if ev["model_version"] != card["model_version"]:
        raise SystemExit(f"evaluation.json của {ev['model_version']} nhưng mô hình là {card['model_version']}: chạy lại src.evaluate")
    out.write_text(render(card, load_policy(models_dir), ev), encoding="utf-8", newline="\n")
    return out


def main():
    from .predict import active_models_dir
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"đã ghi {write(active_models_dir()).name}")


if __name__ == "__main__":
    main()
