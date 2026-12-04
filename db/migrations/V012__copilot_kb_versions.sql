-- =============================================================================
-- MaintAI — V012: phiên bản Copilot và KB theo nội dung (Ch. 24 Versioning, G12, G18, G19)
--
-- Trước V012:
--   * kb_documents.content_sha256 là mã băm của chuỗi "MAN-CNC@1.0", không phải của nội dung; phiên bản KB đặt
--     tên tay (kb-demo-1) và seed dev còn thêm tài liệu vào chính phiên bản đó, nên cùng tên mà hai nội dung.
--   * brief_contents chỉ ghi prompt_version và tên model: không biết digest trọng số, tham số sinh, phiên bản Guard
--     hay cách truy xuất đã tạo ra nội dung, và khóa cache không đổi khi Guard đổi.
-- Từ V012:
--   * fn_kb_document_canonical / fn_kb_document_sha256: định nghĩa DUY NHẤT của mã băm tài liệu, tính từ chính
--     các đoạn, ý chính, loại máy đã nạp. kb/tools/kb_build.py tính giống hệt từ kb/manuals/*.md; mọi
--     content_sha256 cũ được tính lại một lần ở đây.
--   * Tên phiên bản KB mới là kb-<8 hex> của danh sách tài liệu (kèm mã băm) và ngưỡng bằng chứng
--     (fn_kb_version_sha256). fn_kb_version_problems liệt kê chỗ lệch; trigger chỉ cho kích hoạt phiên bản
--     không có lỗi nào, worker gọi lại trước mỗi lần soạn brief và chuyển sang checklist chuẩn nếu lệch.
--   * KB đã rời trạng thái building thì bị khóa: không thêm, sửa, xóa tài liệu, đoạn, ý chính, loại máy, ngưỡng
--     (MA405). Sửa sổ tay = phiên bản tài liệu mới + phiên bản KB mới.
--   * brief_contents.copilot_version (prompt, Guard, model, digest, tham số sinh: CopilotVersion.java),
--     retrieval_version, llm_model_digest, gen_params. Ràng buộc NOT VALID: bắt buộc với nội dung GENERATED mới,
--     không áp cho hàng cũ.
-- =============================================================================
BEGIN;

-- ---------------------------------------------------------------- Copilot
ALTER TABLE brief_contents
  ADD COLUMN copilot_version   text CHECK (copilot_version ~ '^copilot-[0-9a-f]{8}$'),
  ADD COLUMN retrieval_version text CHECK (retrieval_version ~ '^retrieval-v[0-9]+$'),
  ADD COLUMN llm_model_digest  text,
  ADD COLUMN gen_params        jsonb;
ALTER TABLE brief_contents ADD CONSTRAINT brief_contents_generated_versions CHECK (
  kind <> 'GENERATED' OR (copilot_version IS NOT NULL AND retrieval_version IS NOT NULL AND gen_params IS NOT NULL)
) NOT VALID;
CREATE INDEX brief_contents_copilot ON brief_contents (copilot_version) WHERE copilot_version IS NOT NULL;

-- ---------------------------------------------------------------- mã băm KB
-- Dòng nối bằng LF; không có ý chính thì không có dòng key_point (concat_ws bỏ NULL). Đổi hàm này là đổi định
-- nghĩa mã băm: phải đổi cả kb/tools/kb_build.py Document.canonical() và tính lại mọi tài liệu.
CREATE FUNCTION fn_kb_document_canonical(p_document_id bigint) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT concat_ws(E'\n',
    'doc: ' || d.doc_code || '@' || d.doc_version,
    'title: ' || d.title,
    'sample: ' || d.is_sample::text,
    'machine_types: ' || coalesce((SELECT string_agg(t.machine_type_code::text, ',' ORDER BY t.machine_type_code)
                                   FROM kb_document_machine_types t WHERE t.document_id = d.id), ''),
    (SELECT string_agg(concat_ws(E'\n',
              '## ' || c.section_code,
              'ordinal: ' || c.ordinal,
              'heading: ' || c.heading,
              'page: ' || coalesce(c.page_label, ''),
              'safety: ' || c.is_safety::text,
              'content: ' || c.content,
              (SELECT string_agg('key_point: ' || k.text, E'\n' ORDER BY k.ordinal)
               FROM kb_chunk_key_points k WHERE k.chunk_id = c.id)),
            E'\n' ORDER BY c.ordinal)
     FROM kb_chunks c WHERE c.document_id = d.id))
  FROM kb_documents d WHERE d.id = p_document_id
$$;

CREATE FUNCTION fn_kb_document_sha256(p_document_id bigint) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(fn_kb_document_canonical(p_document_id), 'UTF8')), 'hex')
$$;

-- Định danh phiên bản KB: ngưỡng bằng chứng và mã băm ĐÃ GHI của từng tài liệu, theo mã tài liệu. Bản _of nhận
-- ngưỡng và danh sách tài liệu trực tiếp, để tính được tên trước khi tạo phiên bản (fn_kb_version_name).
CREATE FUNCTION fn_kb_version_canonical_of(p_threshold double precision, p_documents bigint[]) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT concat_ws(E'\n',
    'threshold: ' || p_threshold::text,
    (SELECT string_agg('document: ' || d.doc_code || '@' || d.doc_version || ' ' || d.content_sha256, E'\n'
                       ORDER BY d.doc_code)
     FROM kb_documents d WHERE d.id = ANY (p_documents)))
$$;

CREATE FUNCTION fn_kb_version_canonical(p_version text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT fn_kb_version_canonical_of(k.evidence_threshold,
           ARRAY(SELECT v.document_id FROM kb_version_documents v WHERE v.kb_version = k.version))
  FROM kb_versions k WHERE k.version = p_version
$$;

CREATE FUNCTION fn_kb_version_sha256(p_version text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(fn_kb_version_canonical(p_version), 'UTF8')), 'hex')
$$;

-- Tên đúng cho một phiên bản KB mới: kb-<8 hex>. Dùng khi tạo phiên bản bằng SQL (ví dụ đổi ngưỡng bằng chứng):
--   INSERT INTO kb_versions (version, status, ...) VALUES (fn_kb_version_name(0.3, ARRAY[...]), 'building', ...)
CREATE FUNCTION fn_kb_version_name(p_threshold double precision, p_documents bigint[]) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT 'kb-' || left(encode(sha256(convert_to(fn_kb_version_canonical_of(p_threshold, p_documents), 'UTF8')), 'hex'), 8)
$$;

-- Mọi chỗ lệch của một phiên bản KB, rỗng nếu dùng được. Viết cho người đọc: worker ghi vào log.
CREATE FUNCTION fn_kb_version_problems(p_version text) RETURNS text[]
LANGUAGE plpgsql STABLE AS $$
DECLARE
  out text[] := '{}';
  r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM kb_version_documents WHERE kb_version = p_version) THEN
    RETURN ARRAY['KB ' || p_version || ' không có tài liệu nào'];
  END IF;
  FOR r IN SELECT d.doc_code || '@' || d.doc_version AS ref, d.content_sha256 AS stored, fn_kb_document_sha256(d.id) AS actual
           FROM kb_version_documents v JOIN kb_documents d ON d.id = v.document_id
           WHERE v.kb_version = p_version ORDER BY d.doc_code LOOP
    IF r.actual IS NULL OR r.stored <> r.actual THEN
      out := out || (r.ref || ': nội dung trong DB lệch mã băm đã duyệt');
    END IF;
  END LOOP;
  IF p_version <> 'kb-' || left(fn_kb_version_sha256(p_version), 8) THEN
    out := out || ('tên ' || p_version || ' không phải mã băm nội dung kb-' || left(fn_kb_version_sha256(p_version), 8));
  END IF;
  RETURN out;
END $$;

-- Hàng cũ: content_sha256 là mã băm của tên tài liệu, tính lại theo nội dung trước khi khóa.
UPDATE kb_documents SET content_sha256 = fn_kb_document_sha256(id) WHERE fn_kb_document_sha256(id) IS NOT NULL;

-- ---------------------------------------------------------------- kích hoạt và khóa
CREATE FUNCTION fn_kb_version_activation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  problems text[];
  activating boolean := NEW.status = 'active';
BEGIN
  -- OLD chỉ được đọc trong nhánh UPDATE: PL/pgSQL tính mọi tham chiếu của một biểu thức, không ngắt sớm.
  IF TG_OP = 'UPDATE' THEN
    activating := activating AND OLD.status <> 'active';
    IF OLD.status <> 'building' THEN
      IF NEW.status = 'building' THEN
        RAISE EXCEPTION 'KB % đã dùng, không quay lại building được', OLD.version USING ERRCODE = 'MA405';
      END IF;
      IF (NEW.version, NEW.index_uri, NEW.evidence_threshold, NEW.eval_metrics)
         IS DISTINCT FROM (OLD.version, OLD.index_uri, OLD.evidence_threshold, OLD.eval_metrics) THEN
        RAISE EXCEPTION 'KB % đã khóa: đổi ngưỡng hay tài liệu thì tạo phiên bản KB mới', OLD.version
          USING ERRCODE = 'MA405';
      END IF;
    END IF;
  END IF;
  IF activating THEN
    problems := fn_kb_version_problems(NEW.version);
    IF cardinality(problems) > 0 THEN
      RAISE EXCEPTION 'Không kích hoạt được KB %: %', NEW.version, array_to_string(problems, '; ')
        USING ERRCODE = 'MA423';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kb_versions_activation BEFORE INSERT OR UPDATE ON kb_versions
  FOR EACH ROW EXECUTE FUNCTION fn_kb_version_activation();

-- Tài liệu thuộc một KB đã rời building thì nội dung của nó bị khóa.
CREATE FUNCTION fn_kb_document_locked(p_document_id bigint) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM kb_version_documents v JOIN kb_versions k ON k.version = v.kb_version
                 WHERE v.document_id = p_document_id AND k.status <> 'building')
$$;

CREATE FUNCTION fn_kb_content_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  docs bigint[] := '{}';
  versions text[] := '{}';
BEGIN
  IF TG_TABLE_NAME = 'kb_version_documents' THEN
    IF TG_OP <> 'INSERT' THEN versions := versions || OLD.kb_version; END IF;
    IF TG_OP <> 'DELETE' THEN versions := versions || NEW.kb_version; END IF;
    IF EXISTS (SELECT 1 FROM kb_versions WHERE version = ANY (versions) AND status <> 'building') THEN
      RAISE EXCEPTION 'KB % đã khóa: không thêm, bớt tài liệu', array_to_string(versions, ', ') USING ERRCODE = 'MA405';
    END IF;
  ELSE
    IF TG_TABLE_NAME = 'kb_documents' THEN
      IF TG_OP = 'UPDATE' THEN
        IF (NEW.doc_code, NEW.doc_version, NEW.title, NEW.source_uri, NEW.content_sha256, NEW.is_sample)
           IS NOT DISTINCT FROM (OLD.doc_code, OLD.doc_version, OLD.title, OLD.source_uri, OLD.content_sha256, OLD.is_sample) THEN
          RETURN NEW;  -- chỉ đổi thông tin duyệt
        END IF;
      END IF;
      docs := ARRAY[OLD.id];
    ELSIF TG_TABLE_NAME = 'kb_chunk_key_points' THEN
      IF TG_OP <> 'INSERT' THEN docs := docs || (SELECT document_id FROM kb_chunks WHERE id = OLD.chunk_id); END IF;
      IF TG_OP <> 'DELETE' THEN docs := docs || (SELECT document_id FROM kb_chunks WHERE id = NEW.chunk_id); END IF;
    ELSE  -- kb_chunks, kb_document_machine_types
      IF TG_OP <> 'INSERT' THEN docs := docs || OLD.document_id; END IF;
      IF TG_OP <> 'DELETE' THEN docs := docs || NEW.document_id; END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(docs) AS x(id) WHERE fn_kb_document_locked(x.id)) THEN
      RAISE EXCEPTION 'Tài liệu KB đã nằm trong phiên bản KB đang hoặc đã dùng: sửa sổ tay thì tăng phiên bản tài liệu'
        USING ERRCODE = 'MA405';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER kb_version_documents_immutable BEFORE INSERT OR UPDATE OR DELETE ON kb_version_documents
  FOR EACH ROW EXECUTE FUNCTION fn_kb_content_immutable();
CREATE TRIGGER kb_documents_immutable BEFORE UPDATE OR DELETE ON kb_documents
  FOR EACH ROW EXECUTE FUNCTION fn_kb_content_immutable();
CREATE TRIGGER kb_chunks_immutable BEFORE INSERT OR UPDATE OR DELETE ON kb_chunks
  FOR EACH ROW EXECUTE FUNCTION fn_kb_content_immutable();
CREATE TRIGGER kb_chunk_key_points_immutable BEFORE INSERT OR UPDATE OR DELETE ON kb_chunk_key_points
  FOR EACH ROW EXECUTE FUNCTION fn_kb_content_immutable();
CREATE TRIGGER kb_document_machine_types_immutable BEFORE INSERT OR UPDATE OR DELETE ON kb_document_machine_types
  FOR EACH ROW EXECUTE FUNCTION fn_kb_content_immutable();

-- V002 thu quyền EXECUTE của PUBLIC trên mọi hàm; hàm đọc mới cấp đích danh.
REVOKE EXECUTE ON FUNCTION fn_kb_document_canonical(bigint), fn_kb_document_sha256(bigint),
  fn_kb_version_canonical_of(double precision, bigint[]), fn_kb_version_name(double precision, bigint[]),
  fn_kb_version_canonical(text), fn_kb_version_sha256(text), fn_kb_version_problems(text),
  fn_kb_document_locked(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fn_kb_document_canonical(bigint), fn_kb_document_sha256(bigint),
  fn_kb_version_canonical_of(double precision, bigint[]), fn_kb_version_name(double precision, bigint[]),
  fn_kb_version_canonical(text), fn_kb_version_sha256(text), fn_kb_version_problems(text),
  fn_kb_document_locked(bigint) TO maintai_api, maintai_worker, maintai_analyst;

COMMIT;
