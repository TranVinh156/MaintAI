"""Cấu hình trung tâm của thành phần ML MaintAI.

Protocol chung (theo CHỦ ĐỀ 3):
- Chia dữ liệu stratified theo Machine failure: train 60% / validation 20% / test 20%, seed cố định.
- Ngưỡng cảnh báo CHỌN TRÊN VALIDATION, chỉ báo cáo trên test một lần.
- Mục tiêu: Recall_failure >= 0.85 và Precision_failure >= 0.50 trên test set chung.
"""
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent.parent
DATA_PATH = PROJECT_DIR / "data" / "ai4i2020.csv"
DATASETS_PATH = PROJECT_DIR / "data" / "datasets.json"   # sổ đăng ký dataset (src/datasets.py)
MODELS_DIR = PROJECT_DIR / "models"     # kho có phiên bản: models/<model_version>/ và models/registry.json
REPORTS_DIR = PROJECT_DIR / "reports"   # báo cáo của phiên bản đang dùng
RUNS_DIR = PROJECT_DIR / "runs"         # mỗi lần chạy pipeline: nhật ký và ứng viên chưa qua cổng

RANDOM_STATE = 42

# Cột mục tiêu và các cột BỊ CẤM làm feature (ngăn leakage)
TARGET = "Machine failure"
FORBIDDEN_FEATURES = ["UDI", "Product ID", TARGET, "TWF", "HDF", "PWF", "OSF", "RNF"]

# 6 đặc trưng gốc cho phép
RAW_FEATURES = [
    "Type",
    "Air temperature [K]",
    "Process temperature [K]",
    "Rotational speed [rpm]",
    "Torque [Nm]",
    "Tool wear [min]",
]

# Kiểm tra tính hợp lệ của dữ liệu đầu vào (SPEC-02: fail-safe, không impute âm thầm)
# Khoảng phải bao trọn dữ liệu AI4I (Air 295.3–304.5 K, Process 305.7–313.8 K),
# nếu không bản ghi bình thường sẽ bị đánh UNRELIABLE — có test kiểm tra.
VALID_RANGES = {
    "Air temperature [K]": (293.0, 306.0),
    "Process temperature [K]": (298.0, 316.0),
    "Rotational speed [rpm]": (1000.0, 3000.0),
    "Torque [Nm]": (0.0, 100.0),
    "Tool wear [min]": (0.0, 260.0),
}
VALID_TYPES = {"L", "M", "H"}

# Protocol chia dữ liệu
SPLIT = {"train": 0.6, "val": 0.2, "test": 0.2}

# Ràng buộc chọn ngưỡng (SPEC-01): recall >= 0.85 trên validation, bằng đúng
# mục tiêu Recall >= 0.85 trên test của CHỦ ĐỀ 3 (không còn biên dự phòng)
MIN_VAL_RECALL = 0.85

# Cổng phát hành trên test (CHỦ ĐỀ 3): không đạt thì pipeline không đóng gói, giữ phiên bản cũ
TARGET_RECALL = 0.85
TARGET_PRECISION = 0.50

# Phân mức rủi ro 4 trạng thái (thuộc SPEC-03 của hệ thống; ML chỉ đề xuất mức,
# quyết định cuối cùng ở tầng cảnh báo):
#   INSPECT: p >= ngưỡng cảnh báo (chọn trên validation)
#   WATCH:   p >= ngưỡng sớm (đạt recall cao hơn trên validation, đề xuất 0.95)
#   NORMAL:  p < ngưỡng sớm
WATCH_VAL_RECALL = 0.95

# Loại hỏng hóc cho extension (RNF ngẫu nhiên, ngoài phạm vi dự đoán)
FAILURE_MODES = ["TWF", "HDF", "PWF", "OSF"]

# Tham số rule baseline (từ mô tả quá trình sinh dữ liệu của UCI AI4I 2020 —
# kiến thức vật lý/quy trình, KHÔNG đọc nhãn)
RULES = {
    "HDF_delta_T_K": 8.6,          # ProcessT - AirT dưới ngưỡng này
    "HDF_speed_rpm": 1380,         # và tốc độ quay dưới ngưỡng này
    "PWF_power_W": (3500, 9000),   # công suất ngoài khoảng này -> lỗi
    "OSF_minNm": {"L": 11000, "M": 12000, "H": 13000},
    "TWF_wear_min": (200, 240),    # dao mòn trong khoảng này -> TWF
}

# Giả định vận hành để quy đổi false alarm: 1 ca = 8h, mỗi máy 1 bản ghi/phút,
# xưởng 30 máy -> 30 * 480 = 14.400 bản ghi hợp lệ/ca
ROWS_PER_SHIFT = 30 * 480
