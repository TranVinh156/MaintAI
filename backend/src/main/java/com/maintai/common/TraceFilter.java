package com.maintai.common;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Mỗi request một trace_id (nhận từ X-Trace-Id do Nginx đặt, hoặc sinh mới). Trace id được ghi vào mọi
 * bản ghi/sự kiện của request — gốc của chuỗi truy vết trong runbook — và trả lại ở header.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class TraceFilter extends OncePerRequestFilter {
    public static final String ATTR = "maintai.traceId";

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        UUID id = parse(req.getHeader("X-Trace-Id"));
        req.setAttribute(ATTR, id);
        res.setHeader("X-Trace-Id", id.toString());
        MDC.put("trace", id.toString());
        try {
            chain.doFilter(req, res);
        } finally {
            MDC.remove("trace");
        }
    }

    static UUID parse(String header) {
        if (header != null) {
            String h = header.trim();
            if (h.length() == 32) { // $request_id của Nginx: 32 ký tự hex, không gạch
                h = h.substring(0, 8) + "-" + h.substring(8, 12) + "-" + h.substring(12, 16) + "-"
                        + h.substring(16, 20) + "-" + h.substring(20);
            }
            try {
                return UUID.fromString(h);
            } catch (IllegalArgumentException ignored) {
                // sinh mới
            }
        }
        return UUID.randomUUID();
    }

    public static UUID of(HttpServletRequest req) {
        Object v = req.getAttribute(ATTR);
        return v instanceof UUID u ? u : UUID.randomUUID();
    }
}
