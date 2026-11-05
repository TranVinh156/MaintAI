-- =============================================================================
-- MaintAI — dữ liệu DEMO (chỉ cho môi trường phát triển / trình diễn)
-- Khớp dữ liệu mẫu của FE (4 khu, 47 máy CNC) và artifact thật trong ml/models.
-- KHÔNG chạy ở môi trường thật: hash mật khẩu dưới đây cố ý không hợp lệ.
-- =============================================================================
BEGIN;

INSERT INTO areas (code, name) VALUES ('A', 'Khu A'), ('B', 'Khu B'), ('C', 'Khu C'), ('D', 'Khu D')
ON CONFLICT (code) DO NOTHING;

-- Hai ca 06:00–14:00, 14:00–22:00, thứ Hai–thứ Bảy (giả định demo).
INSERT INTO shift_schedules (area_id, iso_weekday, start_time, end_time)
SELECT a.id, d, s.start_time, s.end_time
FROM areas a
CROSS JOIN generate_series(1, 6) d
CROSS JOIN (VALUES (time '06:00', time '14:00'), (time '14:00', time '22:00')) s(start_time, end_time)
ON CONFLICT DO NOTHING;

-- Mã máy = loại + khu + số thứ tự (CNCA0001). Số máy và lưới mỗi khu khớp fe/src/lib/factory-layout.ts:
-- 2 dãy/khu, dãy 1 sát lối đi chính; máy đánh số lần lượt dãy 1 rồi dãy 2, từ đầu hồi phía dock.
-- Biến thể sản phẩm AI4I phân bố xấp xỉ L 50%, M 30%, H 20%.
-- Máy đã có (DB cũ, đổi mã ở V008) chỉ được bổ sung vị trí khi còn trống.
INSERT INTO machines (code, area_id, machine_type_code, commissioned_on, layout_bay, layout_slot)
SELECT 'CNC' || r.area_code || lpad(n::text, 4, '0'),
       (SELECT id FROM areas WHERE code = r.area_code),
       CASE WHEN (n + r.offset_no) % 10 < 5 THEN 'L' WHEN (n + r.offset_no) % 10 < 8 THEN 'M' ELSE 'H' END,
       date '2024-01-01',
       (n - 1) / r.slots + 1,
       (n - 1) % r.slots + 1
FROM (VALUES ('A', 12, 6, 0), ('B', 10, 5, 15), ('C', 14, 7, 30), ('D', 11, 6, 45)) r(area_code, total, slots, offset_no)
CROSS JOIN LATERAL generate_series(1, r.total) n
ON CONFLICT (code) DO UPDATE SET layout_bay = EXCLUDED.layout_bay, layout_slot = EXCLUDED.layout_slot
WHERE machines.layout_bay IS NULL;

INSERT INTO users (username, full_name, role_code, home_area_id, phone_e164, password_hash) VALUES
  ('admin',       'Quản trị hệ thống', 'admin',       NULL, NULL, '!demo-invalid-hash'),
  ('ml.binh',     'Trần Thị Bình',     'ml_engineer', NULL, NULL, '!demo-invalid-hash'),
  ('truongca.a',  'Lê Văn Cường',      'shift_lead',  (SELECT id FROM areas WHERE code = 'A'), NULL, '!demo-invalid-hash'),
  ('quanly.sx',   'Phạm Thu Dung',     'production_manager', NULL, NULL, '!demo-invalid-hash'),
  ('ktv.an',      'Nguyễn Văn An',     'technician',  (SELECT id FROM areas WHERE code = 'A'), '+84900000001', NULL),
  ('ktv.giang',   'Đỗ Minh Giang',     'technician',  (SELECT id FROM areas WHERE code = 'B'), '+84900000002', NULL),
  ('ktv.hoa',     'Vũ Thị Hoa',        'technician',  (SELECT id FROM areas WHERE code = 'C'), '+84900000003', NULL),
  ('ktv.khanh',   'Bùi Quốc Khánh',    'technician',  (SELECT id FROM areas WHERE code = 'D'), '+84900000004', NULL)
ON CONFLICT DO NOTHING;

-- Model và policy hiện hành (ml/models/model_card.json, ml/models/policy.json).
INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card, stage, registered_by, registered_at)
VALUES (
  'maintai-ml-b0f0d488',
  'artifacts/models/maintai-ml-b0f0d488/binary_model.joblib',
  'd0e36c9a770c7b6d63cfb42a9c198de0a6c835e3a84436de17e40da41e72fb12',
  'dc6630cd9b1f0f853922fad78a1b6436570d3f1ec863f1dd5c4340ac56bc8a8e',
  $json${"model_version":"maintai-ml-b0f0d488","created_at":"2026-10-29T15:21:34","task":"binary machine failure classification (AI4I 2020)","selected_model":"gradient_boosting","candidate_val_pr_auc":{"logistic_regression":0.4384368423976253,"random_forest":0.8623423214224174,"gradient_boosting":0.8738160467044317},"features":["Type_L","Type_M","Type_H","Air temperature [K]","Process temperature [K]","Rotational speed [rpm]","Torque [Nm]","Tool wear [min]","Power [W]","TempDiff [K]","Strain [minNm]","StrainRatio"],"forbidden_columns_excluded":["UDI","Product ID","Machine failure","TWF","HDF","PWF","OSF","RNF"],"split_protocol":{"train":0.6,"val":0.2,"test":0.2,"stratify":"Machine failure","seed":42},"class_handling":"class_weight balanced (logreg/rf) | balanced sample weights (gb)","policy_file":"policy.json","validation_stats":{"n_total":10000,"n_failure":339,"failure_rate":0.0339,"n_train":6000,"n_val":2000,"n_test":2000,"failures_train":203,"failures_val":68,"failures_test":68,"seed":42},"validation_metrics":{"pr_auc":0.8738160467044317,"recall_at_alert":0.8529411764705882,"precision_at_alert":0.58},"sklearn_version":"1.6.1","failure_type_models":{"TWF":"gradient_boosting","HDF":"gradient_boosting","PWF":"gradient_boosting","OSF":"gradient_boosting"}}$json$::jsonb,
  'production',
  (SELECT id FROM users WHERE username = 'ml.binh'),
  timestamptz '2026-10-29 15:21:34+07'
) ON CONFLICT (version) DO NOTHING;

INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason, created_at)
SELECT 'maintai-ml-b0f0d488', 'staging', 'production', (SELECT id FROM users WHERE username = 'ml.binh'),
       'Promote lần đầu sau đánh giá test set', timestamptz '2026-10-29 16:00:00+07'
WHERE NOT EXISTS (SELECT 1 FROM model_stage_events WHERE model_version = 'maintai-ml-b0f0d488');

INSERT INTO policy_versions (version, model_version, threshold_watch, threshold_alert, derivation, status,
                             created_by, created_at, approved_by, approved_at, activated_at)
VALUES (
  'maintai-policy-2133c0cc', 'maintai-ml-b0f0d488', 0.3121362750858566, 0.5550784786499102,
  '{"val_recall_at_alert":0.8529411764705882,"val_precision_at_alert":0.58}'::jsonb, 'active',
  (SELECT id FROM users WHERE username = 'ml.binh'), timestamptz '2026-10-29 15:21:34+07',
  (SELECT id FROM users WHERE username = 'admin'),   timestamptz '2026-10-29 15:45:00+07',
  timestamptz '2026-10-29 16:00:00+07'
) ON CONFLICT (version) DO NOTHING;

-- Knowledge base mẫu (khớp các trích dẫn mẫu trong FE) + một tài liệu an toàn.
INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256, is_sample, approved_by, approved_at)
VALUES
  ('MAN-CNC',    '1.0', 'Sổ tay bảo trì máy CNC', 'kb/manuals/MAN-CNC-1.0.md',
   encode(sha256(convert_to('MAN-CNC@1.0', 'UTF8')), 'hex'), true,
   (SELECT id FROM users WHERE username = 'admin'), now()),
  ('MAN-SAFETY', '1.0', 'Quy định an toàn khi bảo trì', 'kb/manuals/MAN-SAFETY-1.0.md',
   encode(sha256(convert_to('MAN-SAFETY@1.0', 'UTF8')), 'hex'), true,
   (SELECT id FROM users WHERE username = 'admin'), now())
ON CONFLICT (doc_code, doc_version) DO NOTHING;

INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, c.section_code, c.ordinal, c.heading, c.page_label, c.is_safety, c.content
FROM kb_documents d
JOIN (VALUES
  ('MAN-CNC', 'S4.2', 1, 'Mục 4.2 · Kiểm tra độ mòn dụng cụ', '18', false,
   'Ghi nhận chỉ số độ mòn dụng cụ và tình trạng mép cắt. Đối chiếu kết quả với giới hạn kỹ thuật áp dụng cho đúng model máy; lưu lại quan sát trong phiếu công việc.'),
  ('MAN-CNC', 'S5.1', 2, 'Mục 5.1 · Theo dõi mô-men xoắn', '22', false,
   'Ghi nhận mô-men xoắn cùng tốc độ quay tại thời điểm kiểm tra. So sánh với dải vận hành được phê duyệt cho thiết bị và đính kèm kết quả đo vào phiếu công việc.'),
  ('MAN-CNC', 'S7.3', 3, 'Mục 7.3 · Ghi nhận sau bảo trì', '31', false,
   'Sau khi hoàn tất kiểm tra, ghi lại các thông số vận hành được yêu cầu trong quy trình của nhà máy. Đối chiếu với dải chấp nhận của thiết bị và lưu kết quả vào hồ sơ bảo trì.'),
  ('MAN-SAFETY', 'S1', 1, 'Mục 1 · Cô lập năng lượng (LOTO)', '2', true,
   'Trước khi mở khoang máy: dừng máy theo quy trình, ngắt nguồn, khoá và treo thẻ (LOTO), xác nhận năng lượng bằng không.'),
  ('MAN-SAFETY', 'S2', 2, 'Mục 2 · Trang bị bảo hộ (PPE)', '3', true,
   'Đeo kính bảo hộ, găng tay chống cắt và giày bảo hộ khi tiếp xúc dụng cụ cắt.')
) c(doc_code, section_code, ordinal, heading, page_label, is_safety, content)
  ON c.doc_code = d.doc_code AND d.doc_version = '1.0'
ON CONFLICT (document_id, section_code) DO NOTHING;

INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, k.ordinal, k.text
FROM v_kb_chunk_refs r
JOIN (VALUES
  ('MAN-CNC@1.0#S4.2', 1, 'Ghi lại chỉ số độ mòn hiển thị của máy.'),
  ('MAN-CNC@1.0#S4.2', 2, 'Mô tả dấu hiệu quan sát được trên dụng cụ.'),
  ('MAN-CNC@1.0#S4.2', 3, 'Đối chiếu giới hạn theo tài liệu của model máy.'),
  ('MAN-CNC@1.0#S5.1', 1, 'Ghi nhận mô-men và tốc độ quay cùng thời điểm.'),
  ('MAN-CNC@1.0#S5.1', 2, 'Dùng ngưỡng của đúng model máy.'),
  ('MAN-CNC@1.0#S5.1', 3, 'Lưu kết quả đo để đối chiếu sau bảo trì.'),
  ('MAN-CNC@1.0#S7.3', 1, 'Ghi thông số theo biểu mẫu bảo trì hiện hành.'),
  ('MAN-CNC@1.0#S7.3', 2, 'Ghi rõ kết quả đạt hoặc chưa đạt theo giới hạn thiết bị.'),
  ('MAN-CNC@1.0#S7.3', 3, 'Lưu nhận xét cùng hồ sơ công việc.')
) k(ref, ordinal, text) ON k.ref = r.ref
ON CONFLICT DO NOTHING;

INSERT INTO kb_versions (version, status, index_uri, evidence_threshold, eval_metrics, activated_by, activated_at)
VALUES ('kb-demo-1', 'active', 'artifacts/kb_index/kb-demo-1', 0.238,
        '{"recall_at_5":1.0,"mrr":0.988,"n_questions":45}'::jsonb,
        (SELECT id FROM users WHERE username = 'ml.binh'), now())
ON CONFLICT (version) DO NOTHING;

INSERT INTO kb_version_documents (kb_version, document_id, doc_code)
SELECT 'kb-demo-1', id, doc_code FROM kb_documents WHERE doc_version = '1.0'
ON CONFLICT DO NOTHING;

INSERT INTO safety_block_rules (alert_kind, failure_type_code, ordinal, doc_code, section_code) VALUES
  ('FAILURE_RISK', NULL, 1, 'MAN-SAFETY', 'S1'),
  ('FAILURE_RISK', NULL, 2, 'MAN-SAFETY', 'S2')
ON CONFLICT DO NOTHING;

-- Checklist mặc định (khớp checklistLabels trong FE).
INSERT INTO checklist_templates (code, title, failure_type_code)
VALUES ('CHK-TOOL', 'Kiểm tra dụng cụ cắt', 'TWF')
ON CONFLICT (code) DO NOTHING;

INSERT INTO checklist_template_items (template_id, ordinal, label)
SELECT t.id, i.ordinal, i.label
FROM checklist_templates t
JOIN (VALUES
  (1, 'Đối chiếu tình trạng dụng cụ cắt.'),
  (2, 'Ghi nhận độ mòn và dấu hiệu bất thường.'),
  (3, 'So sánh mô-men xoắn và tốc độ quay.'),
  (4, 'Lưu kết quả quan sát vào cảnh báo.')
) i(ordinal, label) ON t.code = 'CHK-TOOL'
ON CONFLICT DO NOTHING;

COMMIT;
