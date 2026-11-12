"""Đo tải dịch vụ ML (Ch. 10: latency, throughput của inference service). Chỉ dùng thư viện chuẩn.

Đo /predict với explain=true, đúng kiểu Server gọi trong HotPathService, ở nhiều mức đồng thời; thêm
/predict_batch để so chi phí một lô với gọi từng bản ghi. Bản ghi lấy xoay vòng từ một mẫu cố định.

Chạy từ một container khác trong cùng mạng compose để không tranh CPU với dịch vụ ML:
  docker run --rm --network maintai_default -v "$(pwd)/ml/tools:/t:ro" python:3.11-slim \
      python /t/load_test.py --url http://ml:8001
"""
import argparse
import http.client
import json
import statistics
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlparse

RECORDS = [
    {"Type": "L", "Air temperature [K]": 298.1, "Process temperature [K]": 308.6,
     "Rotational speed [rpm]": 1551, "Torque [Nm]": 42.8, "Tool wear [min]": 0},
    {"Type": "M", "Air temperature [K]": 302.0, "Process temperature [K]": 309.0,
     "Rotational speed [rpm]": 1300, "Torque [Nm]": 60.0, "Tool wear [min]": 180},
    {"Type": "H", "Air temperature [K]": 300.5, "Process temperature [K]": 310.2,
     "Rotational speed [rpm]": 2600, "Torque [Nm]": 15.0, "Tool wear [min]": 220},
]


def _post(conn, path, body):
    data = json.dumps(body).encode()
    t0 = time.perf_counter()
    conn.request("POST", path, body=data, headers={"Content-Type": "application/json"})
    resp = conn.getresponse()
    resp.read()
    if resp.status != 200:
        raise RuntimeError(f"HTTP {resp.status}")
    return (time.perf_counter() - t0) * 1000


def run_level(url, concurrency, total, path="/predict", batch=1):
    u = urlparse(url)
    per_worker = max(total // concurrency, 1)

    def worker(w):
        conn = http.client.HTTPConnection(u.hostname, u.port, timeout=30)   # giữ kết nối như HttpClient của Server
        out = []
        for i in range(per_worker):
            if path == "/predict":
                body = {"record": RECORDS[(w + i) % len(RECORDS)], "explain": True}
            else:
                body = {"records": [RECORDS[(w + i + k) % len(RECORDS)] for k in range(batch)]}
            out.append(_post(conn, path, body))
        conn.close()
        return out

    t0 = time.perf_counter()
    with ThreadPoolExecutor(concurrency) as ex:
        lat = [x for chunk in ex.map(worker, range(concurrency)) for x in chunk]
    wall = time.perf_counter() - t0
    q = statistics.quantiles(lat, n=100)
    return {"path": path, "batch": batch, "concurrency": concurrency, "requests": len(lat),
            "p50_ms": round(q[49], 1), "p95_ms": round(q[94], 1), "max_ms": round(max(lat), 1),
            "req_per_s": round(len(lat) / wall, 1), "records_per_s": round(len(lat) * batch / wall, 1)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8001")
    ap.add_argument("--levels", default="1,10,50")
    ap.add_argument("--requests", type=int, default=500, help="số yêu cầu ở mỗi mức đồng thời")
    args = ap.parse_args()

    run_level(args.url, 4, 40)   # làm nóng: nạp lười, cache
    rows = [run_level(args.url, int(c), args.requests) for c in args.levels.split(",")]
    rows.append(run_level(args.url, 1, 100, "/predict_batch", 100))
    for r in rows:
        print(json.dumps(r, ensure_ascii=False))


if __name__ == "__main__":
    main()
