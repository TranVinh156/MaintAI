package com.maintai.security;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Cho phép nhận token qua ?access_token=, CHỈ dùng cho SSE vì EventSource không gửi được header.
 * QA-BE-03: các route khác không nhận token qua query string (token sẽ lộ vào access log).
 */
@Target(ElementType.PARAMETER)
@Retention(RetentionPolicy.RUNTIME)
public @interface SseAuth {}
