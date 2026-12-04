/**
 * Cấu hình chung của Bậc 5–6. Cùng tên biến với bộ black-box Python (qa/api/apikit.py) để chạy chung một stack.
 * Mặc định khớp `docker compose up` với .env.example và db/seed/mock_data.sql.
 */
const env = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

export const BASE_URL = env('QA_API_BASE_URL', 'http://localhost:8080').replace(/\/$/, '');
export const SUP_USER = env('QA_SUP_USER', 'truongca.a');
export const SUP_PASS = env('QA_SUP_PASS', 'maintai123');
export const ADMIN_USER = env('QA_ADMIN_USER', 'admin');
export const OTP_CODE = env('QA_OTP_CODE', '123456'); // OTP_DEV_CODE, chỉ có hiệu lực khi APP_ENV=dev
export const INGEST_KEY = env('QA_INGEST_KEY', 'mk_ingest_demo_7f3a9c2e5b1d4f60');

/**
 * Mỗi spec dùng số điện thoại riêng: backend chặn xin OTP lại trong 30 giây cho cùng một số.
 * qa/api dùng 0900000001/0900000002 và 0900000016 (dò OTP), nên ở đây tránh ba số đó.
 * `khanh` chỉ dùng qua API để dọn dữ liệu (support/api.ts), không đăng nhập bằng UI.
 * `duc` không dùng được để tiếp nhận việc: seed cố ý cho LOTO của ktv.duc hết hạn để demo chặn cứng D2 (QA-E2E-02).
 */
export const TECH = {
  /** Khu A */
  binh: { phone: '0900000005', name: 'Phan Thanh Bình', area: 'Khu A' },
  chau: { phone: '0900000006', name: 'Lý Minh Châu', area: 'Khu A' },
  duc: { phone: '0900000007', name: 'Đặng Hữu Đức', area: 'Khu A' },
  /** Khu B */
  em: { phone: '0900000008', name: 'Mai Thị Em', area: 'Khu B' },
  phuc: { phone: '0900000009', name: 'Hồ Văn Phúc', area: 'Khu B' },
  quang: { phone: '0900000010', name: 'Tạ Minh Quang', area: 'Khu B' },
  /** Khu C */
  son: { phone: '0900000011', name: 'Lưu Hoàng Sơn', area: 'Khu C' },
  tam: { phone: '0900000012', name: 'Cao Thị Tâm', area: 'Khu C' },
  uyen: { phone: '0900000013', name: 'Dương Thu Uyên', area: 'Khu C' },
  /** Khu D. `khanh` có đủ LOTO và an toàn điện, mọi mẫu checklist đều tiếp nhận được: KTV dọn dữ liệu. */
  khanh: { phone: '0900000004', name: 'Bùi Quốc Khánh', area: 'Khu D' },
  vu: { phone: '0900000014', name: 'Kiều Anh Vũ', area: 'Khu D' },
  xuan: { phone: '0900000015', name: 'Chu Thị Xuân', area: 'Khu D' },
} as const;
export type Tech = (typeof TECH)[keyof typeof TECH];

/** Dấu vết để nhận ra dữ liệu do E2E tạo (giống 'QA tự động' của qa/api). */
export const E2E_MARK = 'E2E tự động';
