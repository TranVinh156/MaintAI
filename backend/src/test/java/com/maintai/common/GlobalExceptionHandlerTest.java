package com.maintai.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.Map;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.Test;
import org.postgresql.util.PSQLException;
import org.postgresql.util.ServerErrorMessage;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.UncategorizedSQLException;

/** Bậc 1 — unit: ánh xạ lỗi DB → HTTP (QA-BE-04: không lộ tên bảng/constraint ra client). */
class GlobalExceptionHandlerTest {
    final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    static DataIntegrityViolationException dbError(String sqlState, String internal) {
        return new DataIntegrityViolationException("wrapped", new SQLException(internal, sqlState));
    }

    @ParameterizedTest(name = "SQLSTATE {0} -> HTTP {1}")
    @CsvSource({
            "MA401, 401", "MA403, 403", "MA409, 409", "MA422, 422", "MA405, 409", "P0002, 404",
            "23505, 409", "23503, 422", "23514, 422", "23502, 422", "22P02, 422", "42501, 403", "23P01, 409", "40001, 409",
    })
    void knownSqlStatesMapToHttp(String state, int http) {
        ResponseEntity<Map<String, String>> r = handler.db(dbError(state, "duplicate key value violates unique constraint \"users_username_key\""));
        assertThat(r.getStatusCode().value()).isEqualTo(http);
        assertThat(r.getBody().get("detail")).doesNotContain("users_username_key").doesNotContain("constraint");
    }

    @Test
    void unknownSqlStateIs500WithGenericMessage() {
        ResponseEntity<Map<String, String>> r = handler.db(dbError("XX000", "relation \"secret_table\" does not exist"));
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(r.getBody().get("detail")).isEqualTo("Lỗi cơ sở dữ liệu.");
    }

    @Test
    void businessRuleMa423PassesServerMessageThrough() {
        // Thông điệp MA423 do trigger tự soạn cho người dùng (V006) => trả nguyên.
        ServerErrorMessage msg = new ServerErrorMessage("SERROR\0CMA423\0MKỹ thuật viên chưa có chứng chỉ an toàn điện.\0");
        var e = new UncategorizedSQLException("assign", "INSERT ...", new PSQLException(msg));
        ResponseEntity<Map<String, String>> r = handler.db(e);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(r.getBody().get("detail")).isEqualTo("Kỹ thuật viên chưa có chứng chỉ an toàn điện.");
    }

    @Test
    void sqlStateFoundDeepInCauseChain() {
        Throwable deep = new RuntimeException("a", new IllegalStateException("b", new SQLException("x", "23505")));
        assertThat(GlobalExceptionHandler.sqlState(deep)).isEqualTo("23505");
        assertThat(GlobalExceptionHandler.sqlState(new RuntimeException("no sql"))).isNull();
    }

    @Test
    void apiExceptionKeepsStatusAndMessage() {
        ResponseEntity<Map<String, String>> r = handler.api(ApiException.conflict("Cảnh báo CB-0001 đã được giao."));
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(r.getBody()).containsEntry("detail", "Cảnh báo CB-0001 đã được giao.");
    }

    @Test
    void unexpectedErrorNeverLeaksDetails() throws Exception {
        ResponseEntity<Map<String, String>> r = handler.unexpected(new NullPointerException("at com.maintai.Secret.method"));
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(r.getBody().get("detail")).doesNotContain("com.maintai").contains("X-Trace-Id");
    }
}
