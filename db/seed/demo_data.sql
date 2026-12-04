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

-- Model, policy và quyết định hybrid đang dùng: sinh từ gói đã niêm phong ml/models/<phiên bản>/ bằng
--   python ml/tools/register_model.py ml/models/<phiên bản> --write-seed db/seed/demo_data.sql
-- BEGIN register_model.py --seed maintai-ml-b0f0d488: sinh tự động, không sửa tay (ml/tests/test_traceability.py)
INSERT INTO model_versions (version, artifact_uri, artifact_sha256, training_data_sha256, model_card,
                            manifest_sha256, manifest, stage, registered_by, registered_at)
VALUES (
  'maintai-ml-b0f0d488',
  'artifacts/models/maintai-ml-b0f0d488/binary_model.joblib',
  'd0e36c9a770c7b6d63cfb42a9c198de0a6c835e3a84436de17e40da41e72fb12',
  'dc6630cd9b1f0f853922fad78a1b6436570d3f1ec863f1dd5c4340ac56bc8a8e',
  $json${"model_version":"maintai-ml-b0f0d488","created_at":"2026-10-29T15:21:34","task":"binary machine failure classification (AI4I 2020)","selected_model":"gradient_boosting","candidate_val_pr_auc":{"logistic_regression":0.4384368423976253,"random_forest":0.8623423214224174,"gradient_boosting":0.8738160467044317},"features":["Type_L","Type_M","Type_H","Air temperature [K]","Process temperature [K]","Rotational speed [rpm]","Torque [Nm]","Tool wear [min]","Power [W]","TempDiff [K]","Strain [minNm]","StrainRatio"],"forbidden_columns_excluded":["UDI","Product ID","Machine failure","TWF","HDF","PWF","OSF","RNF"],"split_protocol":{"train":0.6,"val":0.2,"test":0.2,"stratify":"Machine failure","seed":42},"class_handling":"class_weight balanced (logreg/rf) | balanced sample weights (gb)","policy_file":"policy.json","validation_stats":{"n_total":10000,"n_failure":339,"failure_rate":0.0339,"n_train":6000,"n_val":2000,"n_test":2000,"failures_train":203,"failures_val":68,"failures_test":68,"seed":42},"validation_metrics":{"pr_auc":0.8738160467044317,"recall_at_alert":0.8529411764705882,"precision_at_alert":0.58},"sklearn_version":"1.6.1","failure_type_models":{"TWF":"gradient_boosting","HDF":"gradient_boosting","PWF":"gradient_boosting","OSF":"gradient_boosting"}}$json$::jsonb,
  'fd350ea04489aa4cbb5f96bb70fd9731a228168433c5a4b0948a130125a24865',
  $manifest${"format":1,"model_version":"maintai-ml-b0f0d488","sealed_at":"2026-12-02T16:32:23","hash_rule":"sha256; file .json .md .csv .txt đổi CRLF thành LF trước khi băm, file khác băm nguyên byte","files":{"binary_model.joblib":"d0e36c9a770c7b6d63cfb42a9c198de0a6c835e3a84436de17e40da41e72fb12","evaluation.json":"2fd64d270bd9fb3887a7aad72ee94ac1dd37500cd45567e0ebfb05eea940dbd3","evaluation.md":"3cb06a580c05e07638cc662b3ac1cbc129bd16c68719b4ca9c763509b2709f0b","failure_type_models.joblib":"5675d55e467495781df95f9013508752a93112ec6021f4ad5bedc9b23eb1fe99","hybrid.json":"c6a25eeaa0faf9a5638a13a62fae7733ef7ff581d6f664d7009b92e1b946f445","model_card.json":"b3da0ec55735d2fa2beff959bea43963f81c3f90ff9d82d1a2cca35d93cead6e","policy.json":"3d7e19dd13787348c6e08fb6692ac095d93ca3db3972530a3992d50703d5ee0a"},"provenance":{"training_data_sha256":"dc6630cd9b1f0f853922fad78a1b6436570d3f1ec863f1dd5c4340ac56bc8a8e","split_source":{"type":"random_stratified","seed":42,"train":0.6,"val":0.2,"test":0.2},"code":null,"python":null,"sklearn":"1.6.1","serve_lock_sha256":null,"policy_version":"maintai-policy-2133c0cc","hybrid_version":"maintai-hybrid-57cc692f"},"note":"Niêm phong bổ sung ngày 2026-12-02, sau khi phiên bản đã phục vụ từ 2026-10-29. Ngày 2026-11-29 (commit b722a89) hybrid.json được thêm và evaluation.json, evaluation.md được sửa ngay trong thư mục này, trước khi có niêm phong. binary_model.joblib và dữ liệu vẫn khớp mã băm đăng ký ban đầu (db/seed/demo_data.sql). Không có file khóa môi trường lúc train (serve_lock_sha256 = null)."}$manifest$::jsonb,
  'production',
  (SELECT id FROM users WHERE username = 'ml.binh'),
  (timestamp '2026-10-29 15:21:34' AT TIME ZONE 'Asia/Ho_Chi_Minh')
) ON CONFLICT (version) DO UPDATE SET manifest_sha256 = EXCLUDED.manifest_sha256, manifest = EXCLUDED.manifest
  WHERE model_versions.manifest_sha256 IS NULL;
DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM model_versions WHERE version = 'maintai-ml-b0f0d488'
                 AND artifact_sha256 = 'd0e36c9a770c7b6d63cfb42a9c198de0a6c835e3a84436de17e40da41e72fb12' AND manifest_sha256 = 'fd350ea04489aa4cbb5f96bb70fd9731a228168433c5a4b0948a130125a24865') THEN
    RAISE EXCEPTION 'model_versions đã có % với mã băm khác gói này: phiên bản đã đăng ký không được thay nội dung', 'maintai-ml-b0f0d488';
  END IF;
END
$check$;
INSERT INTO model_stage_events (model_version, from_stage, to_stage, actor_user_id, reason, created_at)
SELECT 'maintai-ml-b0f0d488', 'staging', 'production', (SELECT id FROM users WHERE username = 'ml.binh'), 'Promote lần đầu sau đánh giá test set', (timestamp '2026-10-29 15:21:34' AT TIME ZONE 'Asia/Ho_Chi_Minh')
WHERE NOT EXISTS (SELECT 1 FROM model_stage_events WHERE model_version = 'maintai-ml-b0f0d488');
INSERT INTO policy_versions (version, model_version, threshold_watch, threshold_alert, derivation, status,
                             created_by, created_at, approved_by, approved_at, activated_at)
VALUES (
  'maintai-policy-2133c0cc', 'maintai-ml-b0f0d488', 0.3121362750858566, 0.5550784786499102,
  $json${"val_recall_at_alert":0.8529411764705882,"val_precision_at_alert":0.58}$json$::jsonb, 'active',
  (SELECT id FROM users WHERE username = 'ml.binh'), (timestamp '2026-10-29 15:21:34' AT TIME ZONE 'Asia/Ho_Chi_Minh'),
  (SELECT id FROM users WHERE username = 'admin'), (timestamp '2026-10-29 15:21:34' AT TIME ZONE 'Asia/Ho_Chi_Minh'),
  (timestamp '2026-10-29 15:21:34' AT TIME ZONE 'Asia/Ho_Chi_Minh')
) ON CONFLICT DO NOTHING;
INSERT INTO decision_versions (version, policy_version, model_version, core_inspect, twf_watch, twf_min_risk,
                               rules_version, rules_params, derivation, status,
                               created_by, created_at, approved_by, approved_at, activated_at)
VALUES (
  'maintai-hybrid-57cc692f', 'maintai-policy-2133c0cc', 'maintai-ml-b0f0d488', true, true, 0.2,
  'maintai-rules-4127bbec', $json${"HDF_delta_T_K":8.6,"HDF_speed_rpm":1380,"PWF_power_W":[3500,9000],"OSF_minNm":{"L":11000,"M":12000,"H":13000},"TWF_wear_min":[200,240]}$json$::jsonb,
  $json${"model_version":"maintai-ml-b0f0d488","policy_version":"maintai-policy-2133c0cc","gate_rule":"cổng cao nhất giữ nguyên Recall ở mức INSPECT hoặc WATCH so với không có cổng, trên validation","gates":[{"twf_min_risk":0.0,"recall_inspect_or_watch":0.9853,"watch_rule_twf":57},{"twf_min_risk":0.01,"recall_inspect_or_watch":0.9853,"watch_rule_twf":55},{"twf_min_risk":0.02,"recall_inspect_or_watch":0.9853,"watch_rule_twf":44},{"twf_min_risk":0.05,"recall_inspect_or_watch":0.9853,"watch_rule_twf":40},{"twf_min_risk":0.1,"recall_inspect_or_watch":0.9853,"watch_rule_twf":35},{"twf_min_risk":0.2,"recall_inspect_or_watch":0.9853,"watch_rule_twf":25}],"val_recall_inspect":0.8529,"val_precision_inspect":0.58,"val_recall_inspect_or_watch":0.9853}$json$::jsonb, 'active',
  (SELECT id FROM users WHERE username = 'ml.binh'), (timestamp '2026-11-29 16:15:07' AT TIME ZONE 'Asia/Ho_Chi_Minh'),
  (SELECT id FROM users WHERE username = 'admin'), (timestamp '2026-11-29 16:15:07' AT TIME ZONE 'Asia/Ho_Chi_Minh'),
  (timestamp '2026-11-29 16:15:07' AT TIME ZONE 'Asia/Ho_Chi_Minh')
) ON CONFLICT DO NOTHING;
-- END register_model.py --seed

-- Knowledge base: sổ tay ở kb/manuals, phiên bản KB khai báo ở kb/kb.json. Khối dưới đây SINH bằng
-- python kb/tools/kb_build.py --write-seeds (mã băm nội dung thật, tên kb-<8 hex>, V012).
-- BEGIN kb_build.py --seed chinh: sinh tự động từ kb/, không sửa tay (qa/db/test_kb_versions.py)
-- kb-8c32b1b1: KB từ nguồn công khai (kb/SOURCES.md): vận hành và chăm sóc máy phay theo TC 9-524, quản lý dung dịch gia công kim loại theo OSHA, LOTO và PPE theo OSHA 29 CFR 1910.147 và TC 9-524
-- Tài liệu: MAN-MILLING@1.0, MAN-COOLANT@1.0, MAN-SAFETY@2.0; ngưỡng bằng chứng 0.15.

-- MAN-MILLING@1.0: kb/manuals/MAN-MILLING-1.0.md
INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256, is_sample, approved_by, approved_at)
VALUES ('MAN-MILLING', '1.0', 'Vận hành và chăm sóc máy phay (TC 9-524, Lục quân Hoa Kỳ, 1996)', 'kb/manuals/MAN-MILLING-1.0.md', 'c54e3251d39512624b38c7ec186aa43c6956e75193a1f7867ce27419d98ba451', false,
        (SELECT id FROM users WHERE username = 'admin'), now())
ON CONFLICT (doc_code, doc_version) DO NOTHING;
DO $kb$ BEGIN
  IF EXISTS (SELECT 1 FROM kb_documents WHERE doc_code = 'MAN-MILLING' AND doc_version = '1.0'
             AND content_sha256 <> 'c54e3251d39512624b38c7ec186aa43c6956e75193a1f7867ce27419d98ba451') THEN
    RAISE EXCEPTION 'MAN-MILLING@1.0 đã có trong DB với nội dung khác sổ tay trong repo: sổ tay đã sửa thì phải tăng phiên bản tài liệu';
  END IF;
END $kb$;
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S1', 1, 'Chăm sóc và bảo dưỡng dao phay', '8-8', false,
       'Tuổi thọ của dao phay (dụng cụ cắt) có thể kéo dài đáng kể nhờ sử dụng hợp lý và bảo quản đúng cách. Vận hành máy ở tốc độ phù hợp với loại dao đang dùng, vì tốc độ quá cao làm dao mòn nhanh do quá nhiệt. Tránh để dao va vào má kẹp cứng của ê tô, mâm cặp, bu lông kẹp hoặc đai ốc. Khi có thể, dùng đúng loại dầu cắt cho dao và phôi trong lúc gia công, vì bôi trơn giúp ngăn quá nhiệt và mòn dao. Giữ dao luôn sắc: dao cùn cần nhiều công suất hơn để quay, phần công suất này chuyển thành nhiệt và làm mềm mép cắt. Dao cùn phải được đánh dấu và để riêng chờ mài lại. Làm sạch kỹ và phủ một lớp dầu mỏng lên dao phay trước khi cất. Không chạy dao theo chiều ngược: do góc sau, dao sẽ cọ xát, sinh ma sát lớn và có thể gãy.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S1');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Chạy đúng tốc độ cho loại dao; tốc độ quá cao làm dao mòn nhanh do quá nhiệt.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S1'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Dùng dầu cắt phù hợp để ngăn quá nhiệt và mòn dao.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S1'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Dao cùn tốn thêm công suất, sinh nhiệt làm mềm mép cắt; đánh dấu và để riêng chờ mài.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S1'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S2', 2, 'Tốc độ cắt của dao phay', '8-19', false,
       'Không có quy tắc cứng cho tốc độ của dao phay; khi chỉnh tốc độ cần xét nhiều yếu tố. Dao sắc có thể chạy ở tốc độ cao hơn dao cùn. Cấp dầu cắt dồi dào cho phép dao chạy ở tốc độ cao hơn so với khi không có dầu cắt: khi cấp dầu cắt dồi dào cho dao và phôi, có thể tăng tốc độ thêm 50 đến 100 phần trăm. Dao thép cacbon nên chạy khoảng một nửa tốc độ khuyến nghị cho dao thép gió; dao gắn mảnh cacbua có thể chạy gấp đôi. Khi cắt thô, tốc độ vừa phải và lượng chạy dao lớn thường cho kết quả tốt nhất; khi cắt tinh thì ngược lại, tốc độ cao hơn và lượng chạy dao nhỏ hơn.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S2');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Dao sắc chạy được tốc độ cao hơn dao cùn.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S2'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Dầu cắt dồi dào cho phép tăng tốc độ.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S2'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Cắt thô: tốc độ vừa, chạy dao lớn; cắt tinh: tốc độ cao hơn, chạy dao nhỏ.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S2'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S3', 3, 'Lượng chạy dao, chiều sâu cắt và giới hạn công suất của máy', '8-20', false,
       'Lực tác dụng lên phôi, dao và đồ gá trong khi cắt tăng theo lượng chạy dao (lượng ăn dao) và chiều sâu cắt, và phụ thuộc vào độ cứng vững và công suất của máy. Máy phay bị giới hạn bởi công suất nó tạo ra để quay dao và mức rung động nó chịu được khi chạy dao lớn và cắt sâu. Không cắt sâu hay chạy dao lớn khi dùng dao phay ngón đường kính nhỏ. Không chạy dao lớn và cắt sâu với phôi mảnh nếu đồ gá không giữ được phôi khỏi bị bật hoặc cong. Bảng lượng chạy dao chỉ là gợi ý. Lỗi thường gặp là chạy tốc độ quá cao với lượng chạy dao quá nhỏ, nhiều hơn là ngược lại.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S3');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Lực cắt tăng theo lượng chạy dao và chiều sâu cắt.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Máy bị giới hạn bởi công suất quay dao và khả năng chịu rung.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Không cắt sâu, chạy dao lớn với dao phay ngón nhỏ hoặc phôi gá yếu.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S4', 4, 'Rung khi phay (chatter)', '8-20', false,
       'Có thể nhận biết chạy tốc độ quá cao qua tiếng rít, tiếng cạo. Nếu máy phay bị rung (chatter) trong quá trình cắt, giảm tốc độ và tăng lượng chạy dao. Nguyên nhân thường gặp gây rung là góc sau của dao quá lớn, phôi được đỡ kém, hoặc bánh răng của máy bị mòn nặng.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S4');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Tiếng rít, tiếng cạo là dấu hiệu chạy tốc độ quá cao.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S4'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Khi rung: giảm tốc độ, tăng lượng chạy dao.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S4'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Kiểm tra góc sau của dao, cách đỡ phôi và độ mòn bánh răng máy.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S4'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S5', 5, 'An toàn khi vận hành máy phay', '8-2, 8-3', false,
       'Không chạm vào dao đang quay. Không siết đai ốc trục gá dao bằng công suất của máy. Khi lắp hoặc tháo dao phay, luôn cầm dao bằng giẻ để tránh đứt tay. Khi gá đặt, lắp dao sau cùng để tránh bị cắt. Không chỉnh phôi hay đồ gá khi máy đang chạy. Lấy phoi khỏi phôi bằng cào phoi phù hợp và chổi. Tắt máy trước khi điều chỉnh hoặc đo. Khi dùng dầu cắt, dùng tấm chắn để tránh văng; dầu cắt trên sàn gây trơn trượt và có thể làm người vận hành bị thương.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S5');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Tắt máy trước khi điều chỉnh hoặc đo.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S5'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Lấy phoi bằng cào phoi và chổi, không dùng tay.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S5'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Cầm dao phay bằng giẻ khi lắp hoặc tháo.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S5'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S6', 6, 'Quy tắc an toàn chung cho máy công cụ', '1-13', false,
       'Bánh răng, puly, dây đai, khớp nối, đầu trục có rãnh then và các bộ phận quay hoặc chuyển động tịnh tiến khác phải được che chắn tới độ cao 6 feet (khoảng 1,8 m) tính từ sàn; chỉ tháo tấm che khi sửa chữa hoặc điều chỉnh máy và phải lắp lại trước khi vận hành. Luôn dừng máy trước khi vệ sinh hoặc đo phôi. Không bôi trơn máy khi máy đang chạy, vì có thể gây thương tích cho người vận hành và hư hỏng máy. Không lấy phoi bằng tay; nếu phoi dài, dừng máy, bẻ phoi bằng kìm hoặc thanh uốn cong rồi chải khỏi máy. Không lau phoi khi máy đang chạy. Không dùng khí nén không có vòi an toàn để vệ sinh máy. Lau ngay dầu, mỡ và dung dịch cắt rơi trên sàn.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S6');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Bánh răng, puly, dây đai phải có tấm che; lắp lại tấm che trước khi chạy máy.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S6'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Dừng máy trước khi vệ sinh, đo hoặc bôi trơn.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S6'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Lau ngay dầu và dung dịch cắt rơi trên sàn.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S6'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S7', 7, 'An toàn điện khi điều chỉnh và sửa chữa máy', '1-13', false,
       'Khi cần điều chỉnh hay sửa chữa máy, phải ngắt nguồn điện. Nếu máy được đấu điện cố định, phải ngắt cầu dao và treo thẻ cảnh báo phù hợp. Thường không cần ngắt nguồn cho điều chỉnh thông thường như đổi tốc độ; nhưng nếu đổi tốc độ phải chuyển dây đai, phải bảo đảm không ai có thể bật máy trong khi tay người vận hành đang tiếp xúc với dây đai và puly.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S7');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Ngắt nguồn điện trước khi điều chỉnh hay sửa chữa.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S7'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Máy đấu điện cố định: ngắt cầu dao và treo thẻ cảnh báo.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S7'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Đổi tốc độ bằng chuyển dây đai: không để ai bật máy khi tay đang ở dây đai, puly.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S7'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S8', 8, 'Chuẩn bị máy và phôi trước khi phay', '8-18', false,
       'Trước khi gá đặt, bảo đảm phôi, bàn máy, lỗ côn của trục chính và chuôi trục gá hoặc chuôi dao sạch, không có phoi, vết sứt hay ba via. Không chọn dao phay có đường kính lớn hơn cần thiết. Kiểm tra máy chạy tốt, được bôi trơn đúng cách, di chuyển êm nhưng không quá lỏng theo mọi hướng. Xác định chiều quay của trục chính, vì nhiều dao có thể lắp ngược trên trục gá. Chạy phôi ngược chiều quay của dao (phay nghịch). Không thay đổi lượng chạy dao hay tốc độ khi máy phay đang chạy. Khi kẹp phôi, bảo đảm kẹp chặt để phôi không bật hay rung khi cắt. Dùng dầu cắt khuyến nghị một cách dồi dào. Gá phôi càng gần trục chính càng tốt.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S8');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Làm sạch phôi, bàn máy, lỗ côn trục chính và chuôi dao trước khi gá.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S8'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Kiểm tra máy được bôi trơn đúng, di chuyển êm.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S8'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Không đổi lượng chạy dao hay tốc độ khi máy đang chạy.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S8'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S9', 9, 'Dầu cắt và dung dịch làm mát', '8-21', false,
       'Ưu điểm chính của dung dịch làm mát hoặc dầu cắt là tản nhiệt, giúp mép cắt của răng dao bền lâu hơn. Dầu cũng bôi trơn mặt dao và cuốn phoi đi, nhờ đó giảm khả năng làm xước bề mặt gia công. Dầu cắt gồm dầu hòa tan gốc nước, dầu gốc dầu mỏ và dầu tổng hợp; dung dịch gốc nước truyền nhiệt rất tốt, các loại dầu khác cho bề mặt gia công đẹp. Cắt thô thường chỉ cần dung dịch làm mát đơn giản; cắt tinh cần dầu cắt có tính bôi trơn tốt. Nhựa và gang hầu như luôn được gia công khô. Dẫn dầu cắt hoặc dung dịch làm mát tới đúng điểm dao tiếp xúc phôi bằng bình nhỏ giọt, hệ thống bơm hoặc phun sương; dù dùng cách nào, dầu cắt phải chảy tự do qua phôi và dao.'
FROM kb_documents d WHERE d.doc_code = 'MAN-MILLING' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S9');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Dung dịch làm mát và dầu cắt tản nhiệt, giúp mép cắt bền lâu.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S9'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Dẫn dung dịch tới đúng điểm dao tiếp xúc phôi, để chảy tự do qua dao và phôi.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S9'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Gang và nhựa thường gia công khô.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-MILLING@1.0#S9'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);

-- MAN-COOLANT@1.0: kb/manuals/MAN-COOLANT-1.0.md
INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256, is_sample, approved_by, approved_at)
VALUES ('MAN-COOLANT', '1.0', 'Quản lý dung dịch gia công kim loại (OSHA, Metalworking Fluids: Safety and Health Best Practices Manual)', 'kb/manuals/MAN-COOLANT-1.0.md', '5bc85082231099eb60fa3d28b152e9abba8adeae465483b447d1351b53a7678e', false,
        (SELECT id FROM users WHERE username = 'admin'), now())
ON CONFLICT (doc_code, doc_version) DO NOTHING;
DO $kb$ BEGIN
  IF EXISTS (SELECT 1 FROM kb_documents WHERE doc_code = 'MAN-COOLANT' AND doc_version = '1.0'
             AND content_sha256 <> '5bc85082231099eb60fa3d28b152e9abba8adeae465483b447d1351b53a7678e') THEN
    RAISE EXCEPTION 'MAN-COOLANT@1.0 đã có trong DB với nội dung khác sổ tay trong repo: sổ tay đã sửa thì phải tăng phiên bản tài liệu';
  END IF;
END $kb$;
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S1', 1, 'Công dụng của dung dịch làm mát và dầu cắt', NULL, false,
       'Dung dịch gia công kim loại (dung dịch làm mát, dầu cắt) có hai chức năng chính: làm mát và bôi trơn. Dung dịch cũng giúp đưa phoi và mạt kim loại ra khỏi vùng cắt.'
FROM kb_documents d WHERE d.doc_code = 'MAN-COOLANT' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S1');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Làm mát và bôi trơn vùng cắt.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S1'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Đưa phoi và mạt kim loại ra khỏi vùng cắt.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S1'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S2', 2, 'Nồng độ và mức dung dịch trong bể', NULL, false,
       'Nồng độ thực tế của dung dịch trong máy phải được kiểm tra thường xuyên và điều chỉnh khi cần. Kiểm tra mức dung dịch trong bể khi bắt đầu ca. Khi mức bể thấp, kiểm tra nồng độ: nếu quá đặc, thêm nước để đạt nồng độ đúng. Quy mô hệ thống quyết định tần suất và loại phép thử; nên kiểm tra hệ thống định kỳ.'
FROM kb_documents d WHERE d.doc_code = 'MAN-COOLANT' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S2');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Kiểm tra mức bể khi bắt đầu ca.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S2'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Kiểm tra nồng độ thường xuyên; quá đặc thì thêm nước.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S2'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S3', 3, 'Dầu lẫn, lọc dung dịch và nước pha', NULL, false,
       'Lượng dầu lẫn (tramp oil) trong hệ thống cần được giảm tối thiểu bằng cách hớt tay hoặc dùng thiết bị hớt dầu. Để tránh các vấn đề do vi khuẩn và nấm phát triển, cần có hệ thống lọc tốt. Nước dùng để pha dung dịch nên càng tinh khiết càng tốt. Hệ thống dung dịch pha nước nên được theo dõi định kỳ về nồng độ, pH, mức vi sinh vật và dầu lẫn.'
FROM kb_documents d WHERE d.doc_code = 'MAN-COOLANT' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S3');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Hớt dầu lẫn bằng tay hoặc bằng thiết bị hớt dầu.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Duy trì hệ thống lọc tốt.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Theo dõi định kỳ nồng độ, pH, vi sinh vật, dầu lẫn.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S4', 4, 'Dấu hiệu dung dịch không còn an toàn để dùng', NULL, false,
       'Dung dịch có mùi hôi thường cho thấy vi sinh vật phát triển không kiểm soát. Dung dịch chuyển màu xám hoặc đen thường là có vi khuẩn; ngả vàng hoặc nâu thì có thể đã lẫn dầu.'
FROM kb_documents d WHERE d.doc_code = 'MAN-COOLANT' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S4');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Mùi hôi: vi sinh vật phát triển.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S4'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Màu xám, đen: có vi khuẩn; vàng, nâu: lẫn dầu.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S4'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S5', 5, 'Thay dung dịch và vệ sinh hệ thống', NULL, false,
       'Khi phép thử cho thấy dung dịch đã tới mức không nên tiếp tục bổ sung nữa, hệ thống phải được xả, vệ sinh và nạp lại đúng cách. Cần vệ sinh hệ thống cấp dung dịch của máy công cụ trước khi đưa dung dịch mới vào; nếu không, dung dịch mới sẽ bị nhiễm bẩn từ hệ thống cũ. Vi khuẩn và nấm có sẵn trong hệ thống cần được diệt bằng cách bổ sung chất diệt khuẩn đúng cách.'
FROM kb_documents d WHERE d.doc_code = 'MAN-COOLANT' AND d.doc_version = '1.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S5');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Hết tuổi thọ: xả, vệ sinh và nạp lại hệ thống.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S5'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Vệ sinh hệ thống cấp dung dịch trước khi nạp dung dịch mới.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-COOLANT@1.0#S5'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);

-- MAN-SAFETY@2.0: kb/manuals/MAN-SAFETY-2.0.md
INSERT INTO kb_documents (doc_code, doc_version, title, source_uri, content_sha256, is_sample, approved_by, approved_at)
VALUES ('MAN-SAFETY', '2.0', 'Quy định an toàn khi bảo trì (OSHA 29 CFR 1910.147, 1910.133; TC 9-524)', 'kb/manuals/MAN-SAFETY-2.0.md', '87fbb0c36d6cb73ba0afcc216a83bfab8e3cb3b319cddfadf5baa2834c235ba2', false,
        (SELECT id FROM users WHERE username = 'admin'), now())
ON CONFLICT (doc_code, doc_version) DO NOTHING;
DO $kb$ BEGIN
  IF EXISTS (SELECT 1 FROM kb_documents WHERE doc_code = 'MAN-SAFETY' AND doc_version = '2.0'
             AND content_sha256 <> '87fbb0c36d6cb73ba0afcc216a83bfab8e3cb3b319cddfadf5baa2834c235ba2') THEN
    RAISE EXCEPTION 'MAN-SAFETY@2.0 đã có trong DB với nội dung khác sổ tay trong repo: sổ tay đã sửa thì phải tăng phiên bản tài liệu';
  END IF;
END $kb$;
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S1', 1, 'Cô lập năng lượng: khóa và treo thẻ (LOTO)', '1910.147(d)', true,
       'Trước khi tắt máy để bảo trì, người được giao phải biết loại và mức năng lượng của máy, mối nguy của nó và cách kiểm soát. Tắt máy theo quy trình đã lập cho máy đó. Xác định vị trí và thao tác mọi thiết bị cách ly năng lượng để tách máy khỏi nguồn năng lượng. Người được giao gắn khóa hoặc thẻ lên từng thiết bị cách ly năng lượng. Giải phóng, ngắt, chặn hoặc làm an toàn mọi năng lượng tích trữ hoặc còn dư. Trước khi bắt đầu công việc, xác nhận máy đã được cách ly và không còn năng lượng.'
FROM kb_documents d WHERE d.doc_code = 'MAN-SAFETY' AND d.doc_version = '2.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S1');
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S2', 2, 'Trang bị bảo hộ cá nhân (PPE)', '1-12, 1-13', true,
       'Luôn đeo kính bảo hộ hoặc kính chắn khi vận hành máy công cụ: phoi kim loại có thể văng với tốc độ cao, đi xa và gây thương tích mắt nghiêm trọng. Kính bảo hộ có tấm chắn bên bảo vệ tốt nhất. Đi giày bảo hộ. Không đeo găng tay khi vận hành máy trừ khi thật cần thiết. Không mặc quần áo rộng hoặc rách, buộc gọn tóc dài, không đeo nhẫn, đồng hồ hay vòng tay khi làm việc gần máy công cụ. Dùng giẻ khi cầm dao phay và dao phay ngón sắc.'
FROM kb_documents d WHERE d.doc_code = 'MAN-SAFETY' AND d.doc_version = '2.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S2');
INSERT INTO kb_chunks (document_id, section_code, ordinal, heading, page_label, is_safety, content)
SELECT d.id, 'S3', 3, 'Gỡ khóa và cho máy chạy lại sau bảo trì', '1910.147(e)', false,
       'Trước khi gỡ khóa hoặc thẻ và cấp lại năng lượng cho máy, kiểm tra khu vực làm việc để bảo đảm các vật không cần thiết đã được dọn đi và các bộ phận của máy còn nguyên vẹn để vận hành. Kiểm tra để bảo đảm mọi người đã ở vị trí an toàn hoặc rời khỏi khu vực, và báo cho những người bị ảnh hưởng trước khi khởi động máy. Mỗi khóa hoặc thẻ phải do chính người đã gắn nó gỡ ra.'
FROM kb_documents d WHERE d.doc_code = 'MAN-SAFETY' AND d.doc_version = '2.0'
  AND NOT EXISTS (SELECT 1 FROM kb_chunks c WHERE c.document_id = d.id AND c.section_code = 'S3');
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 1, 'Dọn vật không cần thiết, kiểm tra máy còn nguyên vẹn trước khi cấp lại năng lượng.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-SAFETY@2.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 1);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 2, 'Bảo đảm mọi người ở vị trí an toàn; báo trước khi khởi động.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-SAFETY@2.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 2);
INSERT INTO kb_chunk_key_points (chunk_id, ordinal, text)
SELECT r.chunk_id, 3, 'Ai gắn khóa thì người đó gỡ.' FROM v_kb_chunk_refs r WHERE r.ref = 'MAN-SAFETY@2.0#S3'
  AND NOT EXISTS (SELECT 1 FROM kb_chunk_key_points p WHERE p.chunk_id = r.chunk_id AND p.ordinal = 3);

-- Phiên bản KB: tạo ở trạng thái building, gắn tài liệu, rồi kích hoạt. Trigger V012 kiểm tên kb-8c32b1b1 đúng là
-- mã băm nội dung và mọi tài liệu khớp mã băm trước khi cho active; từ đó nội dung bị khóa.
INSERT INTO kb_versions (version, status, index_uri, evidence_threshold, eval_metrics)
VALUES ('kb-8c32b1b1', 'building', 'kb/kb.json#chinh', 0.15, '{"source": "kb/kb.json#chinh", "retrieval_eval": null}'::jsonb)
ON CONFLICT (version) DO NOTHING;
INSERT INTO kb_version_documents (kb_version, document_id, doc_code)
SELECT 'kb-8c32b1b1', d.id, d.doc_code FROM kb_documents d
WHERE (d.doc_code, d.doc_version) IN (('MAN-MILLING', '1.0'), ('MAN-COOLANT', '1.0'), ('MAN-SAFETY', '2.0'))
  AND EXISTS (SELECT 1 FROM kb_versions k WHERE k.version = 'kb-8c32b1b1' AND k.status = 'building')
  AND NOT EXISTS (SELECT 1 FROM kb_version_documents x WHERE x.kb_version = 'kb-8c32b1b1' AND x.document_id = d.id);
UPDATE kb_versions SET status = 'archived' WHERE status = 'active' AND version <> 'kb-8c32b1b1' AND NOT EXISTS (SELECT 1 FROM kb_versions WHERE status = 'active' AND version = 'kb-8c32b1b1');
UPDATE kb_versions SET status = 'active', activated_at = now(),
       activated_by = (SELECT id FROM users WHERE username = 'ml.binh')
WHERE version = 'kb-8c32b1b1' AND status IN ('building', 'archived') AND NOT EXISTS (SELECT 1 FROM kb_versions WHERE status = 'active');
-- END kb_build.py --seed chinh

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
