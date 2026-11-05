"""Cấu hình dùng chung cho bộ kiểm thử QA của MaintAI."""
import sys

# Windows console mặc định cp1252: ép UTF-8 để thông báo tiếng Việt không làm vỡ pytest.
for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
