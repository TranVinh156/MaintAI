# Danh sách chương

Gốc: https://mlip-cmu.github.io/book/ — sách "Machine Learning in Production: From Models to Products" (Kästner, MIT Press 2025). Đánh dấu `[x]` khi xong, ghi ngày và dải mã G.

## Setting the Stage
- [x] 1. Introduction — 01-introduction.html — 2026-11-12 — G1–G8
- [x] 2. From Models to Systems — 02-from-models-to-systems.html — 2026-11-12 — G9–G13
- [x] 3. Machine Learning for Software Engineers, in a Nutshell — 03-machine-learning-for-software-engineers-in-a-nutshell.html — 2026-11-12 — G14–G19

## Requirements Engineering
- [x] 4. When to use Machine Learning — 04-when-to-use-machine-learning.html — 2026-11-12 — G20–G23
- [x] 5. Setting and Measuring Goals — 05-setting-and-measuring-goals.html — 2026-11-12 — G24–G29
- [ ] 6. Gathering Requirements — 06-gathering-requirements.html
- [ ] 7. Planning for Mistakes — 07-planning-for-mistakes.html

## Architecture and Design
- [x] 8. Thinking like a Software Architect — 08-thinking-like-a-software-architect.html — 2026-11-13 — G30–G31
- [x] 9. Quality Attributes of ML Components — 09-quality-attributes-of-ml-components.html — 2026-11-13 — G32–G33
- [x] 10. Deploying a Model — 10-deploying-a-model.html — 2026-11-13 — G34
- [x] 11. Automating the Pipeline — 11-automating-the-pipeline.html — 2026-11-13 — G35–G37
- [x] 12. Scaling the System — 12-scaling-the-system.html — 2026-11-13 — G38
- [x] 13. Planning for Operations — 13-planning-for-operations.html — 2026-11-13 — G39–G41

## Quality Assurance
- [x] 14. Quality Assurance Basics — 14-quality-assurance-basics.html — 2026-11-13 — G42
- [x] 15. Model Quality — 15-model-quality.html — 2026-11-13 — G43–G44
- [x] 16. Data Quality — 16-data-quality.html — 2026-11-13 — G45
- [x] 17. Pipeline Quality — 17-pipeline-quality.html — 2026-11-13 — — (không có G mới)
- [x] 18. System Quality — 18-system-quality.html — 2026-11-13 — G46–G47
- [x] 19. Testing and Experimenting in Production — 19-testing-and-experimenting-in-production.html — 2026-11-13 — G48

## Process and Teams
- [ ] 20. Data Science and Software Engineering Process Models — 20-data-science-and-software-engineering-process-models.html
- [ ] 21. Interdisciplinary Teams — 21-interdisciplinary-teams.html
- [ ] 22. Technical Debt — 22-technical-debt.html

## Responsible ML Engineering
- [ ] 23. Responsible Engineering — 23-responsible-engineering.html
- [ ] 24. Versioning, Provenance, and Reproducibility — 24-versioning-provenance-and-reproducibility.html
- [ ] 25. Explainability — 25-explainability.html
- [ ] 26. Fairness — 26-fairness.html
- [ ] 27. Safety — 27-safety.html
- [ ] 28. Security and Privacy — 28-security-and-privacy.html
- [ ] 29. Transparency and Accountability — 29-transparency-and-accountability.html

## Ghi chú đã hứa cho các chương sau
- Ch.5: lượng hoá chi phí/business case (G23), các tiêu chí đề bài khai báo nhưng chưa đo (G5).
- Ch.7: lập kế hoạch cho lỗi — đã có nền ở G10, G11, G20.
- Ch.10/11/24: đăng ký–promote–rollback model (G2), pipeline KB (G12), version prompt/cache (G18).
- Ch.13/16: drift (G4), giám sát chất lượng trực tuyến (G1, G14).
- Ch.15/18: đánh giá chính sách hệ thống, cảnh báo sai theo episode (G9).
- Ch.19: shadow mode (G21), thử nghiệm 3 nhánh brief (G22).
- Ch.23/28: dữ liệu nhân sự (giờ công, SĐT, ca trực) của kỹ thuật viên (G8).
- Rà soát 2026-11-13 (PR #4, #5 — harness + triển khai ML): khi làm Ch.10/11/15/16/17/24 phải đọc trước `docs/trien-khai-ml.md`, `ml/MODEL_CARD.md`, `docs/kiem-thu.md` §5 (ML Test Score tự chấm = 3) và mục "Bổ sung bằng chứng" cuối gap-register — nhiều phần đã làm, đừng báo lại là thiếu.
- Ch.11/15: cổng phát hành gác trên test bằng giá trị điểm, biên 1 ca; pipeline không so với phiên bản đang chạy.
- Ch.16: drift đã có offline (PSI/KS), còn thiếu nối vào vận hành (G4).

- Ch.6–7 bị bỏ qua theo yêu cầu (2026-11-13: người dùng chuyển sang Phần Architecture and Design); làm khi được yêu cầu.
- Ch.24 (người dùng hỏi 2026-11-13): phải phân tích CẢ phía Copilot, không chỉ ML. Phiên bản "mô hình" của Copilot là tổ hợp: model LLM theo tag Ollama (`qwen3.5:9b`, tag đổi được, không ghi digest), `Llm.PROMPT_VERSION` đặt tay, `kb_version`, cấu hình truy xuất (TOP_K, BM25, RRF), luật Guard, tham số giải mã (temperature 0.2, max_tokens). `brief_contents` (V001 ~479) chỉ ghi kb_version, prompt_version, provider, model. Nối G12, G18, G19, G33, G47.

