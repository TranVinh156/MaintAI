package com.maintai.common;

import java.sql.SQLException;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/**
 * Ánh xạ lỗi sang HTTP. Mã lỗi riêng của lược đồ (db/README.md mục 4): MA401, MA403, MA409, MA422, MA405.
 * QA-BE-04: chi tiết lỗi DB (tên bảng/constraint) chỉ ghi log; client nhận thông điệp chung + X-Trace-Id.
 */
@RestControllerAdvice
public class GlobalExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private static final Map<String, Object[]> BY_SQLSTATE = Map.ofEntries(
            Map.entry("MA401", new Object[] {HttpStatus.UNAUTHORIZED, "Người dùng không hợp lệ hoặc đã bị khoá."}),
            Map.entry("MA403", new Object[] {HttpStatus.FORBIDDEN, "Vai trò của bạn không được thực hiện thao tác này."}),
            Map.entry("MA409", new Object[] {HttpStatus.CONFLICT, "Dữ liệu đã được người khác cập nhật. Tải lại rồi thử lại."}),
            Map.entry("MA422", new Object[] {HttpStatus.UNPROCESSABLE_ENTITY, "Chuyển trạng thái không hợp lệ."}),
            Map.entry("MA405", new Object[] {HttpStatus.CONFLICT, "Bảng chỉ cho phép ghi thêm."}),
            Map.entry("P0002", new Object[] {HttpStatus.NOT_FOUND, "Không tìm thấy dữ liệu."}),
            Map.entry("23505", new Object[] {HttpStatus.CONFLICT, "Dữ liệu bị trùng hoặc đã tồn tại."}),
            Map.entry("23503", new Object[] {HttpStatus.UNPROCESSABLE_ENTITY, "Tham chiếu tới dữ liệu không tồn tại."}),
            Map.entry("23514", new Object[] {HttpStatus.UNPROCESSABLE_ENTITY, "Dữ liệu vi phạm ràng buộc nghiệp vụ."}),
            Map.entry("23502", new Object[] {HttpStatus.UNPROCESSABLE_ENTITY, "Thiếu trường bắt buộc."}),
            Map.entry("22P02", new Object[] {HttpStatus.UNPROCESSABLE_ENTITY, "Giá trị không hợp lệ."}),
            Map.entry("42501", new Object[] {HttpStatus.FORBIDDEN, "Tài khoản dịch vụ không có quyền thực hiện thao tác này."}),
            Map.entry("23P01", new Object[] {HttpStatus.CONFLICT, "Trùng thời gian với một ca trực hoặc lượt nghỉ khác."}),
            Map.entry("40001", new Object[] {HttpStatus.CONFLICT, "Xung đột ghi đồng thời, hãy thử lại."}));

    /** MA423 (V006): quy tắc nghiệp vụ. Thông điệp do hàm/trigger tự soạn, không lộ tên bảng => trả nguyên. */
    static final String BUSINESS_RULE = "MA423";

    static String serverMessage(Throwable t) {
        for (Throwable c = t; c != null; c = c.getCause()) {
            if (c instanceof org.postgresql.util.PSQLException p && p.getServerErrorMessage() != null) {
                return p.getServerErrorMessage().getMessage();
            }
        }
        return null;
    }

    public static String sqlState(Throwable t) {
        for (Throwable c = t; c != null; c = c.getCause()) {
            if (c instanceof SQLException s && s.getSQLState() != null) {
                return s.getSQLState();
            }
        }
        return null;
    }

    private static ResponseEntity<Map<String, String>> body(HttpStatus status, String detail) {
        return ResponseEntity.status(status).body(Map.of("detail", detail));
    }

    @ExceptionHandler(ApiException.class)
    ResponseEntity<Map<String, String>> api(ApiException e) {
        return body(e.status(), e.getMessage());
    }

    /** TransactionSystemException: lỗi phát sinh lúc COMMIT (vd. trigger trì hoãn). Ánh xạ như lỗi DB. */
    @ExceptionHandler({DataAccessException.class, org.springframework.transaction.TransactionSystemException.class})
    ResponseEntity<Map<String, String>> db(Exception e) {
        String state = sqlState(e);
        if (BUSINESS_RULE.equals(state)) {
            String msg = serverMessage(e);
            log.info("Quy tắc nghiệp vụ (MA423): {}", msg);
            return body(HttpStatus.UNPROCESSABLE_ENTITY, msg != null ? msg : "Thao tác vi phạm quy tắc nghiệp vụ.");
        }
        if (state == null && e instanceof org.springframework.transaction.TransactionSystemException) {
            log.error("Lỗi commit transaction", e);
            return body(HttpStatus.INTERNAL_SERVER_ERROR, "Lỗi cơ sở dữ liệu.");
        }
        Object[] m = state == null ? null : BY_SQLSTATE.get(state);
        Throwable root = org.springframework.core.NestedExceptionUtils.getMostSpecificCause(e);
        if (m == null) {
            log.error("Lỗi DB không ánh xạ được (SQLSTATE {}): {}", state, root.getMessage());
            return body(HttpStatus.INTERNAL_SERVER_ERROR, "Lỗi cơ sở dữ liệu.");
        }
        log.info("Lỗi DB {} -> HTTP {}: {}", state, m[0], root.getMessage());
        return body((HttpStatus) m[0], (String) m[1]);
    }

    /** QA-BE-05: @Validated ở controller ném ConstraintViolationException (vd. ?limit=0) — trước đây rơi xuống 500. */
    @ExceptionHandler({MethodArgumentNotValidException.class, HandlerMethodValidationException.class,
            HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class,
            jakarta.validation.ConstraintViolationException.class})
    ResponseEntity<Map<String, String>> invalid(Exception e) {
        String detail = "Dữ liệu gửi lên không hợp lệ.";
        if (e instanceof MethodArgumentNotValidException v && v.getBindingResult().getFieldError() != null) {
            var f = v.getBindingResult().getFieldError();
            detail = "Trường '" + f.getField() + "' không hợp lệ: " + f.getDefaultMessage();
        }
        return body(HttpStatus.UNPROCESSABLE_ENTITY, detail);
    }

    @ExceptionHandler(MissingRequestHeaderException.class)
    ResponseEntity<Map<String, String>> missingHeader(MissingRequestHeaderException e) {
        return body(HttpStatus.UNAUTHORIZED, "Thiếu thông tin xác thực.");
    }

    @ExceptionHandler(NoResourceFoundException.class)
    ResponseEntity<Map<String, String>> notFound(NoResourceFoundException e) {
        return body(HttpStatus.NOT_FOUND, "Không tìm thấy đường dẫn.");
    }

    @ExceptionHandler(org.springframework.web.HttpMediaTypeNotSupportedException.class)
    ResponseEntity<Map<String, String>> mediaType(Exception e) {
        return body(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "Chỉ nhận application/json.");
    }

    @ExceptionHandler(org.springframework.web.bind.MissingServletRequestParameterException.class)
    ResponseEntity<Map<String, String>> missingParam(Exception e) {
        return body(HttpStatus.UNPROCESSABLE_ENTITY, "Thiếu tham số bắt buộc.");
    }

    /** Lưới cuối: lỗi không lường trước chỉ ghi log, client nhận thông điệp chung (không stacktrace). */
    @ExceptionHandler(Exception.class)
    ResponseEntity<Map<String, String>> unexpected(Exception e) throws Exception {
        if (e instanceof org.springframework.web.context.request.async.AsyncRequestNotUsableException) {
            throw e; // client SSE đã ngắt kết nối
        }
        log.error("Lỗi không mong đợi", e);
        return body(HttpStatus.INTERNAL_SERVER_ERROR, "Lỗi máy chủ. Hãy thử lại hoặc báo quản trị kèm mã X-Trace-Id.");
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    ResponseEntity<Map<String, String>> method(HttpRequestMethodNotSupportedException e) {
        return body(HttpStatus.METHOD_NOT_ALLOWED, "Phương thức không được hỗ trợ.");
    }
}
