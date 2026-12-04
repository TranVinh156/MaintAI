"""Pipeline ML chạy bằng một lệnh (Ch. 11): từ dữ liệu tới gói mô hình trong kho có phiên bản.

Năm bước, mỗi bước có đầu vào và đầu ra rõ ràng; bước nào lỗi thì dừng ngay, không đóng gói gì:

  1. validate_data  dữ liệu đã đăng ký, đúng data contract    -> báo cáo dữ liệu, dừng nếu vi phạm
  2. train          train.run vào thư mục ứng viên của lần chạy -> artifact ứng viên
  3. evaluate       evaluate.run trên tập test                   -> evaluation.json của ứng viên
  4. gate           Recall và Precision trên test đạt mục tiêu   -> cho qua hoặc dừng, giữ phiên bản cũ
  5. package        sao ứng viên vào models/<model_version>/     -> phiên bản mới trong kho, đã niêm phong

Đóng gói ghi lineage.json (lần chạy nào, vì sao, các bước) rồi niêm phong thư mục bằng MANIFEST.json
(src/manifest.py): từ đó phiên bản không được sửa nữa. Đóng gói KHÔNG tự đổi phiên bản đang dùng.
Thêm --promote để trỏ models/registry.json sang phiên bản mới, cập nhật reports/ và MODEL_CARD.md;
triển khai vẫn theo runbook trong docs/trien-khai-ml.md.

Mỗi lần chạy ghi nhật ký runs/<run_id>/run.json: các bước, thời gian, kết quả, phiên bản, commit, lỗi.

Chạy:  cd ml && python -m src.pipeline [--promote] [--reason "dữ liệu mới"] [--split file_chia.csv] [--n-boot 1000]
Mã thoát: 0 thành công, 1 có bước thất bại.
"""
import argparse
import hashlib
import json
import shutil
import sys
import time
import traceback
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

from . import config, datasets, evaluate, manifest, model_card, registry, train
from .data import load_raw, validate_record
from .provenance import git_info

STAGES = ("validate_data", "train", "evaluate", "gate", "package")
LABELS = [config.TARGET, *config.FAILURE_MODES, "RNF"]
MIN_FAILURES = 100                    # ít hơn thì validation và test quá ít ca hỏng để chọn ngưỡng và đánh giá
FAILURE_RATE_RANGE = (0.005, 0.20)    # AI4I 3,4%; ngoài khoảng này nhiều khả năng nhãn hoặc file bị hỏng
MAX_LISTED_ROWS = 20


class StageFailed(Exception):
    """Một bước của pipeline không đạt; pipeline dừng tại đây."""

    def __init__(self, message: str, details: dict | None = None):
        super().__init__(message)
        self.details = details or {}


@dataclass
class Context:
    run_dir: Path
    models_root: Path
    split_path: str | None = None
    n_boot: int = evaluate.N_BOOT
    promote: bool = False
    card: dict | None = None
    evaluation: dict | None = None
    outputs: dict = field(default_factory=dict)

    @property
    def candidate_dir(self) -> Path:
        return self.run_dir / "candidate"

    @property
    def candidate_reports(self) -> Path:
        return self.run_dir / "candidate" / "reports"


# ---------------------------------------------------------------- 1. kiểm tra dữ liệu

def check_training_data(df: pd.DataFrame) -> dict:
    """Data contract cho dữ liệu TRAIN: trả báo cáo, trường 'errors' rỗng nghĩa là đạt."""
    errors = []
    missing = [c for c in ["UDI", *config.RAW_FEATURES, *LABELS] if c not in df.columns]
    if missing:
        return {"n_rows": len(df), "errors": [f"thiếu cột: {missing}"], "bad_rows": []}

    if df["UDI"].duplicated().any():
        errors.append(f"UDI trùng: {int(df['UDI'].duplicated().sum())} dòng")
    for col in LABELS:
        bad = ~df[col].isin([0, 1])
        if bad.any():
            errors.append(f"nhãn {col} có giá trị ngoài 0 và 1 ở {int(bad.sum())} dòng")

    labels_ok = not any(e.startswith("nhãn") for e in errors)
    bad_rows = []
    for rec in df[["UDI", *config.RAW_FEATURES]].to_dict("records"):
        udi = rec.pop("UDI")
        problems = validate_record(rec)
        if problems:
            bad_rows.append({"UDI": udi, "errors": problems})
    if bad_rows:
        errors.append(f"{len(bad_rows)} dòng vi phạm data contract")

    n_fail = int(df[config.TARGET].sum()) if labels_ok else 0
    rate = n_fail / max(len(df), 1)
    if labels_ok and n_fail < MIN_FAILURES:
        errors.append(f"chỉ có {n_fail} ca hỏng, cần ít nhất {MIN_FAILURES}")
    elif labels_ok and not FAILURE_RATE_RANGE[0] <= rate <= FAILURE_RATE_RANGE[1]:
        errors.append(f"tỉ lệ hỏng {rate:.2%} ngoài khoảng {FAILURE_RATE_RANGE[0]:.1%} đến {FAILURE_RATE_RANGE[1]:.0%}")

    return {"n_rows": int(len(df)), "n_failures": n_fail, "failure_rate": round(rate, 4),
            "data_sha256": hashlib.sha256(Path(config.DATA_PATH).read_bytes()).hexdigest(),
            "errors": errors, "bad_rows": bad_rows[:MAX_LISTED_ROWS], "n_bad_rows": len(bad_rows)}


def stage_validate_data(ctx: Context) -> dict:
    # Chỉ train trên dữ liệu đã đăng ký (data/datasets.json): phiên bản nào cũng truy được dataset_id, nguồn, license.
    entry = datasets.lookup(config.DATA_PATH)
    report = {"dataset_id": entry["dataset_id"] if entry else None, **check_training_data(load_raw())}
    (ctx.run_dir / "data_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    if report["errors"]:
        raise StageFailed("dữ liệu train vi phạm data contract: " + "; ".join(report["errors"]),
                          {"bad_rows": report["bad_rows"]})
    if entry is None:
        raise StageFailed(f"{Path(config.DATA_PATH).name} chưa đăng ký trong data/datasets.json: đăng ký bằng "
                          "python -m src.datasets register qua pull request rồi chạy lại")
    return {"dataset_id": entry["dataset_id"], "n_rows": report["n_rows"], "n_failures": report["n_failures"],
            "data_sha256": report["data_sha256"]}


# ---------------------------------------------------------------- 2, 3. train và đánh giá

def stage_train(ctx: Context) -> dict:
    ctx.card = train.run(output_dir=ctx.candidate_dir, split_path=ctx.split_path)
    return {"model_version": ctx.card["model_version"], "selected_model": ctx.card["selected_model"]}


def stage_evaluate(ctx: Context) -> dict:
    ctx.evaluation = evaluate.run(models_dir=ctx.candidate_dir, reports_dir=ctx.candidate_reports,
                                  split_path=ctx.split_path, n_boot=ctx.n_boot)
    m = ctx.evaluation["test"]["ml"]
    return {"recall": round(m["recall"], 4), "precision": round(m["precision"], 4),
            "recall_ci": [round(x, 4) for x in m["ci"]["recall"]]}


# ---------------------------------------------------------------- 4. cổng phát hành

def release_gate(card: dict, evaluation: dict) -> dict:
    """Mô hình chỉ được đóng gói khi đạt mục tiêu của đề tài trên test. Trả kết quả, ném StageFailed nếu không đạt."""
    if evaluation["model_version"] != card["model_version"]:
        raise StageFailed(f"báo cáo của {evaluation['model_version']} không phải của ứng viên {card['model_version']}")
    m = evaluation["test"]["ml"]
    checks = {
        "recall": {"value": m["recall"], "min": config.TARGET_RECALL, "ok": m["recall"] >= config.TARGET_RECALL},
        "precision": {"value": m["precision"], "min": config.TARGET_PRECISION, "ok": m["precision"] >= config.TARGET_PRECISION},
    }
    failed = [k for k, c in checks.items() if not c["ok"]]
    if failed:
        text = ", ".join(f"{k} {checks[k]['value']:.3f} < {checks[k]['min']}" for k in failed)
        raise StageFailed(f"không qua cổng phát hành: {text}; giữ phiên bản đang dùng", {"checks": checks})
    return {"checks": checks}


def stage_gate(ctx: Context) -> dict:
    return release_gate(ctx.card, ctx.evaluation)


# ---------------------------------------------------------------- 5. đóng gói

def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


LINEAGE_FILE = "lineage.json"
SERVE_LOCK = config.PROJECT_DIR / "requirements-serve.lock"


def package(candidate: Path, reports: Path, models_root: Path, lineage: dict | None = None) -> tuple[Path, str]:
    """Sao ứng viên vào models_root/<model_version>/ và niêm phong. Trả (thư mục, trạng thái).

    Trạng thái: "new" là phiên bản mới; "identical" là kho đã có đúng mô hình này; "kept_existing" là kho
    đã có phiên bản cùng tên nhưng file mô hình khác. model_version băm dữ liệu, đặc trưng, tham số và seed,
    nên cùng tên nghĩa là đầu vào không đổi; khác biệt chỉ do môi trường train, ví dụ máy khác. Khi đó
    KHÔNG ghi đè: bản trong kho đã được đánh giá, đăng ký vào database và có thể đang phục vụ.

    lineage: nhật ký lần chạy tạo ra phiên bản, ghi thành lineage.json bên trong gói để truy vết không phụ
    thuộc runs/ (không vào Git) hay artifact CI (hết hạn).
    """
    version = json.loads((candidate / "model_card.json").read_text(encoding="utf-8"))["model_version"]
    dst = models_root / version
    if dst.exists():
        registry.resolve(models_root, version)
        registry.verify(dst)
        same =_sha(dst / "binary_model.joblib") == _sha(candidate / "binary_model.joblib")
        return dst, "identical" if same else "kept_existing"
    tmp = models_root / f".{version}.partial"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)
    for name in registry.ARTIFACTS:
        shutil.copy2(candidate / name, tmp / name)
    for name in registry.OPTIONAL_ARTIFACTS:
        if (candidate / name).is_file():
            shutil.copy2(candidate / name, tmp / name)
    for name in ("evaluation.json", "evaluation.md"):
        shutil.copy2(reports / name, tmp / name)
    if lineage is not None:
        (tmp / LINEAGE_FILE).write_text(json.dumps(lineage, indent=2, ensure_ascii=False, default=str) + "\n",
                                        encoding="utf-8", newline="\n")
    manifest.seal(tmp, serve_lock=SERVE_LOCK if SERVE_LOCK.is_file() else None)
    tmp.rename(dst)            # đổi tên một lần: không bao giờ có thư mục phiên bản dở dang
    registry.resolve(models_root, version)
    registry.verify(dst)
    return dst, "new"


def promote(version_dir: Path, models_root: Path, reports_dir: Path, candidate_reports: Path | None) -> dict:
    """Trỏ registry sang phiên bản này, cập nhật báo cáo và MODEL_CARD.md của phiên bản đang dùng.

    candidate_reports=None: phiên bản đã có sẵn trong kho, dùng báo cáo lưu kèm phiên bản đó.
    """
    reg = models_root / registry.REGISTRY_FILE
    previous = json.loads(reg.read_text(encoding="utf-8")).get("current") if reg.is_file() else None
    reg.write_text(json.dumps({"current": version_dir.name, "previous": previous}, indent=2) + "\n", encoding="utf-8")
    reports_dir.mkdir(parents=True, exist_ok=True)
    if candidate_reports is None:
        for name in ("evaluation.json", "evaluation.md"):
            shutil.copy2(version_dir / name, reports_dir / name)
    else:
        for f in candidate_reports.iterdir():
            shutil.copy2(f, reports_dir / f.name)
    model_card.write(version_dir, reports_dir)   # MODEL_CARD.md theo phiên bản mới
    return {"current": version_dir.name, "previous": previous}


def lineage_of(ctx: Context) -> dict:
    """Nhật ký lần chạy tới trước bước đóng gói: mã lần chạy, lý do, commit, tham số, kết quả từng bước, dữ liệu."""
    log = json.loads((ctx.run_dir / "run.json").read_text(encoding="utf-8"))
    report_path = ctx.run_dir / "data_report.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.is_file() else {}
    return {
        "run_id": log["run_id"], "started_at": log["started_at"], "reason": log.get("reason"),
        "code": log.get("code"), "args": log.get("args"),
        "stages": [{"stage": s["stage"], "seconds": s.get("seconds"), "output": s.get("output")}
                   for s in log["stages"] if s.get("status") == "ok"],
        "data": {k: report.get(k) for k in ("dataset_id", "n_rows", "n_failures", "failure_rate", "data_sha256", "n_bad_rows")},
    }


def stage_package(ctx: Context) -> dict:
    dst, status = package(ctx.candidate_dir, ctx.candidate_reports, ctx.models_root, lineage_of(ctx))
    out = {"version_dir": str(dst), "status": status, "already_in_store": status != "new"}
    if status == "kept_existing":
        out["note"] = ("đầu vào không đổi nên giữ bản đã có trong kho; mô hình vừa train khác vài phần nghìn "
                       "về điểm do môi trường train khác")
    if ctx.promote:
        reports = ctx.candidate_reports if status == "new" else None
        out["registry"] = promote(dst, ctx.models_root, config.REPORTS_DIR, reports)
    return out


STAGE_FUNCS = {
    "validate_data": stage_validate_data,
    "train": stage_train,
    "evaluate": stage_evaluate,
    "gate": stage_gate,
    "package": stage_package,
}


# ---------------------------------------------------------------- chạy

def _write_log(ctx: Context, log: dict):
    (ctx.run_dir / "run.json").write_text(json.dumps(log, indent=2, ensure_ascii=False, default=str), encoding="utf-8")


def run(models_root=None, runs_root=None, split_path=None, n_boot=evaluate.N_BOOT, promote_new=False, reason=None) -> dict:
    """Chạy đủ 5 bước, trả nhật ký. Nhật ký được ghi lại sau mỗi bước để lần chạy hỏng giữa chừng vẫn còn dấu vết."""
    run_id = time.strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
    ctx = Context(run_dir=Path(runs_root or config.RUNS_DIR) / run_id, models_root=Path(models_root or config.MODELS_DIR),
                  split_path=split_path, n_boot=n_boot, promote=promote_new)
    ctx.run_dir.mkdir(parents=True)
    log = {"run_id": run_id, "started_at": time.strftime("%Y-%m-%dT%H:%M:%S"), "status": "running", "reason": reason,
           "code": git_info(), "args": {"split": split_path, "n_boot": n_boot, "promote": promote_new},
           "stages": []}
    _write_log(ctx, log)
    t_all = time.perf_counter()

    for name in STAGES:
        entry = {"stage": name, "status": "running"}
        log["stages"].append(entry)
        t0 = time.perf_counter()
        try:
            entry["output"] = STAGE_FUNCS[name](ctx)
            entry["status"] = "ok"
        except StageFailed as e:
            entry.update(status="failed", error=str(e), details=e.details)
        except Exception as e:   # lỗi ngoài dự kiến vẫn phải dừng đúng bước và ghi lại
            entry.update(status="error", error=f"{type(e).__name__}: {e}", traceback=traceback.format_exc())
        entry["seconds"] = round(time.perf_counter() - t0, 2)
        _write_log(ctx, log)   # sau mỗi bước: lần chạy dừng giữa chừng vẫn còn dấu vết, bước package đọc lại để ghi lineage
        if entry["status"] != "ok":
            log.update(status="failed", failed_stage=name)
            break
    else:
        log["status"] = "ok"

    log["model_version"] = ctx.card["model_version"] if ctx.card else None
    log["seconds"] = round(time.perf_counter() - t_all, 2)
    log["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    _write_log(ctx, log)
    return log


def main(argv=None):
    ap = argparse.ArgumentParser(description="Pipeline ML MaintAI: kiểm tra dữ liệu, train, đánh giá, cổng, đóng gói")
    ap.add_argument("--split", help="file protocol chung: CSV hai cột UDI, split (train|val|test)")
    ap.add_argument("--n-boot", type=int, default=evaluate.N_BOOT, help="số lần lấy mẫu bootstrap")
    ap.add_argument("--promote", action="store_true", help="đóng gói xong thì đặt làm phiên bản đang dùng trong registry.json")
    ap.add_argument("--reason", help="lý do chạy, ví dụ: dữ liệu mới, drift ALERT; ghi vào nhật ký")
    args = ap.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    log = run(split_path=args.split, n_boot=args.n_boot, promote_new=args.promote, reason=args.reason)
    print(f"\n=== Pipeline {log['run_id']}: {log['status'].upper()} sau {log['seconds']} giây ===")
    for s in log["stages"]:
        detail = s.get("error") or json.dumps(s.get("output"), ensure_ascii=False)
        print(f"  {s['stage']:14s} {s['status']:7s} {s['seconds']:7.2f}s  {detail}")
    print(f"Nhật ký: {config.RUNS_DIR.name}/{log['run_id']}/run.json")
    return 0 if log["status"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
