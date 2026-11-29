"""Gây lỗi có chủ đích để kiểm tra chính bộ test (Ch. 14: mutation testing).

Mỗi "mutant" là một lỗi điển hình, cấy vào một bản sao của ml/ trong thư mục tạm, rồi chạy pytest.
Bộ test tốt phải ĐỎ với mọi mutant ("bắt được"). Mutant nào làm test vẫn xanh là chỗ test còn hở.

Chạy:  cd ml && python tools/mutation_drill.py        (khoảng 1–2 phút; không sửa file nào trong repo)
"""
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ML_DIR = Path(__file__).resolve().parent.parent


def replace(rel, old, new):
    def apply(root):
        path = root / rel
        text = path.read_bytes().decode("utf-8")
        src, dst = old, new
        if "\r\n" in text:   # bản checkout trên Windows với core.autocrlf=true
            src, dst = old.replace("\n", "\r\n"), new.replace("\n", "\r\n")
        assert text.count(src) == 1, f"mutant không khớp đúng một chỗ trong {rel}: {src!r}"
        path.write_bytes(text.replace(src, dst).encode("utf-8"))
    return apply


def edit_policy(root):
    current = json.loads((root / "models" / "registry.json").read_text(encoding="utf-8"))["current"]
    path = root / "models" / current / "policy.json"
    policy = json.loads(path.read_text(encoding="utf-8"))
    policy["thresholds"]["alert"] = 0.9
    path.write_text(json.dumps(policy), encoding="utf-8")


MUTANTS = {
    "khoảng hợp lệ hẹp lại như lỗi cũ": replace("src/config.py", "(293.0, 306.0)", "(293.0, 304.0)"),
    "công suất sai đơn vị": replace("src/data.py", '* 2 * np.pi / 60\n    # Chênh', '\n    # Chênh'),
    "chênh lệch nhiệt độ đảo dấu": replace(
        "src/data.py", 'out["Process temperature [K]"] - out["Air temperature [K]"]',
        'out["Air temperature [K]"] - out["Process temperature [K]"]'),
    "bỏ kiểm tra kiểu bool": replace("src/data.py", "isinstance(v, bool) or ", ""),
    "dữ liệu lỗi trả nhãn Normal": replace("src/predict.py", '"prediction": None,', '"prediction": 0,'),
    "luật tản nhiệt sai ngưỡng": replace("src/config.py", '"HDF_delta_T_K": 8.6', '"HDF_delta_T_K": 9.6'),
    "chọn ngưỡng thấp nhất thay vì cao nhất": replace("src/train.py", "i = ok[-1]", "i = ok[0]"),
    "biên ca khó sát ngưỡng quá rộng": replace("src/hard_cases.py", "RISK_MARGIN = 0.05", "RISK_MARGIN = 0.5"),
    "ngưỡng drift quá cao": replace("src/drift.py", "PSI_ALERT = 0.2", "PSI_ALERT = 2.0"),
    "cảnh báo sai chia sai mẫu số": replace(
        "src/evaluate.py", "fp / max(int((y == 0).sum()), 1) * 1000", "fp / len(y) * 1000"),
    "đổi ngưỡng policy mà không đánh giá lại": edit_policy,
    "file dữ liệu bị sửa một dòng": replace("data/ai4i2020.csv", "1,M14860,M,298.1,308.6,1551,", "1,M14860,M,298.1,308.6,1552,"),
    "thiếu phiên bản mà vẫn âm thầm phục vụ models/": replace(
        "src/registry.py", '    raise ModelVersionError(f"không có phiên bản',
        '    return root, source\n    raise ModelVersionError(f"không có phiên bản'),
    "cổng phát hành cho qua mô hình kém": replace(
        "src/pipeline.py", '"ok": m["recall"] >= config.TARGET_RECALL', '"ok": True'),
    "pipeline chạy tiếp sau bước lỗi": replace(
        "src/pipeline.py", 'log.update(status="failed", failed_stage=name)\n            break',
        'log.update(status="failed", failed_stage=name)'),
    "luật lõi không còn nâng lên INSPECT": replace(
        "src/hybrid.py", 'rule_inspect = cfg["core_inspect"] & core & ~ml_inspect',
        'rule_inspect = cfg["core_inspect"] & core & ml_inspect'),
    "cửa sổ mòn dao đẩy thẳng lên INSPECT": replace(
        "src/hybrid.py", 'level, source = "WATCH", "RULE_TWF"', 'level, source = "INSPECT", "RULE_TWF"'),
    "dự đoán theo lô trả lệch thứ tự": replace(
        "src/predict.py", "for row, i in enumerate(ok):", "for row, i in enumerate(reversed(ok)):"),
}


def run_tests(root):
    cmd = [sys.executable, "-m", "pytest", "tests", "-q", "-x", "-p", "no:cacheprovider", "-W", "ignore",
           "--deselect", "tests/test_ml.py::TestReproducibility"]
    return subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace")


def main():
    survived = []
    with tempfile.TemporaryDirectory() as tmp:
        for name, mutate in MUTANTS.items():
            root = Path(tmp) / "ml"
            shutil.rmtree(root, ignore_errors=True)
            # bỏ .git: ở repo maintai-ml thư mục ML chính là gốc repo, và file chỉ-đọc của .git làm rmtree thất bại
            shutil.copytree(ML_DIR, root, ignore=shutil.ignore_patterns(".git", "__pycache__", "test-reports", "runs", ".venv*"))
            mutate(root)
            result = run_tests(root)
            caught = result.returncode != 0
            failed = [ln.split(" ")[1] for ln in result.stdout.splitlines() if ln.startswith("FAILED")]
            print(f"{'BẮT ĐƯỢC' if caught else 'LỌT    '}  {name}" + (f"  <- {failed[0]}" if failed else ""))
            if not caught:
                survived.append(name)
    total = len(MUTANTS)
    print(f"\n{total - len(survived)}/{total} lỗi bị bắt")
    return 1 if survived else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
