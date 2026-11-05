"""Rule engine phải trùng baseline ML; token/mật khẩu phải chống giả mạo."""
import base64
import csv
import json
import time

import pytest

rules = pytest.importorskip("backend.app.rules")
security = pytest.importorskip("backend.app.security")
from fastapi import HTTPException  # noqa: E402


# ---------------------------------------------------------------------------
# rules.py (backend) == ml/src/rules.py (baseline) trên toàn bộ AI4I 2020
# ---------------------------------------------------------------------------
def test_backend_rules_match_ml_baseline_on_full_dataset(repo_root):
    pd = pytest.importorskip("pandas")
    import importlib
    import sys
    sys.path.insert(0, str(repo_root / "ml"))
    ml_rules = importlib.import_module("src.rules")
    df = pd.read_csv(repo_root / "ml" / "data" / "ai4i2020.csv", encoding="utf-8-sig")
    expected = ml_rules.rule_alert(df)
    mism = []
    for i, row in df.iterrows():
        got = rules.evaluate({
            "air_temp_k": row["Air temperature [K]"], "process_temp_k": row["Process temperature [K]"],
            "rotational_speed_rpm": int(row["Rotational speed [rpm]"]), "torque_nm": row["Torque [Nm]"],
            "tool_wear_min": int(row["Tool wear [min]"])}, row["Type"])
        exp = expected.loc[i]
        if (got["HDF"], got["PWF"], got["OSF"], got["TWF"], got["core"]) != \
                (bool(exp.hdf), bool(exp.pwf), bool(exp.osf), bool(exp.twf), bool(exp.core)):
            mism.append(int(row["UDI"]))
    assert mism == [], f"{len(mism)} dòng lệch, vd UDI {mism[:10]}"


def test_rule_constants_match_ml_config(repo_root):
    import importlib.util
    spec = importlib.util.spec_from_file_location("ml_config2", repo_root / "ml" / "src" / "config.py")
    cfg = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cfg)
    R = cfg.RULES
    assert rules.HDF_DELTA_T_K == R["HDF_delta_T_K"] and rules.HDF_SPEED_RPM == R["HDF_speed_rpm"]
    assert tuple(rules.PWF_POWER_W) == tuple(map(float, R["PWF_power_W"]))
    assert {k: float(v) for k, v in R["OSF_minNm"].items()} == rules.OSF_LIMIT_MIN_NM
    assert tuple(rules.TWF_WEAR_MIN) == tuple(R["TWF_wear_min"])


# ---------------------------------------------------------------------------
# security.py
# ---------------------------------------------------------------------------
def test_password_roundtrip_and_rejections():
    h = security.hash_password("maintai123", iterations=1000)
    assert security.verify_password("maintai123", h)
    assert not security.verify_password("maintai124", h)
    for stored in (None, "", "!demo-invalid-hash", "pbkdf2_sha256$x$y$z", "pbkdf2_sha256$10$!!$!!", "md5$abc"):
        assert not security.verify_password("maintai123", stored)


def test_hash_is_salted():
    assert security.hash_password("a", 1000) != security.hash_password("a", 1000)


def _b64(d: bytes) -> str:
    return base64.urlsafe_b64encode(d).rstrip(b"=").decode()


def test_token_roundtrip():
    claims = security.decode_token(security.issue_token(42, "shift_lead"))
    assert claims["sub"] == "42" and claims["role"] == "shift_lead" and claims["exp"] > time.time()


def _forge(token: str, **changes) -> str:
    h, p, s = token.split(".")
    payload = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))
    payload.update(changes)
    return f"{h}.{_b64(json.dumps(payload).encode())}.{s}"


@pytest.mark.parametrize("make", [
    lambda t: _forge(t, sub="1"),                               # đổi người dùng
    lambda t: _forge(t, role="admin"),                          # nâng quyền
    lambda t: _forge(t, exp=int(time.time()) + 10**6),          # kéo dài hạn
    lambda t: t.rsplit(".", 1)[0] + ".",                        # bỏ chữ ký
    lambda t: _b64(b'{"alg":"none","typ":"JWT"}') + "." + t.split(".")[1] + ".",   # alg=none
    lambda t: "abc", lambda t: "a.b.c.d", lambda t: "", lambda t: "...",
    lambda t: t + "x",
])
def test_tampered_tokens_rejected(make):
    tok = security.issue_token(42, "technician")
    with pytest.raises(HTTPException) as ei:
        security.decode_token(make(tok))
    assert ei.value.status_code == 401


def test_expired_token_rejected(monkeypatch):
    tok = security.issue_token(42, "technician")
    future = time.time() + security.settings.session_ttl_s + 5
    monkeypatch.setattr(security.time, "time", lambda: future)
    with pytest.raises(HTTPException):
        security.decode_token(tok)


@pytest.mark.bug("QA-BE-02")
def test_default_session_secret_is_not_usable(monkeypatch):
    """Nếu quên đặt SESSION_SECRET, secret mặc định công khai trong mã => ai cũng ký được token admin.
    Mong đợi: cấu hình từ chối khởi động khi secret là giá trị mặc định/ngắn (trừ khi bật chế độ dev rõ ràng)."""
    import importlib
    monkeypatch.delenv("SESSION_SECRET", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)
    import backend.app.config as config
    try:
        secret = importlib.reload(config).settings.session_secret
    except Exception:
        secret = None  # từ chối khởi động: đạt
    finally:
        monkeypatch.setenv("SESSION_SECRET", "qa-unit-secret-0123456789abcdef")
        importlib.reload(config)
    assert secret != "dev-only-change-me", \
        "backend chạy với SESSION_SECRET mặc định 'dev-only-change-me'"
