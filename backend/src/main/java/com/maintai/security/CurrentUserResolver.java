package com.maintai.security;

import com.maintai.common.ApiException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

/** Tham số kiểu {@link CurrentUser} trong controller nghĩa là bắt buộc đăng nhập (Authorization: Bearer). */
@Component
@Profile("api")
public class CurrentUserResolver implements HandlerMethodArgumentResolver {
    private final TokenService tokens;
    private final UserRepository users;

    public CurrentUserResolver(TokenService tokens, UserRepository users) {
        this.tokens = tokens;
        this.users = users;
    }

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return parameter.getParameterType().equals(CurrentUser.class);
    }

    @Override
    public Object resolveArgument(MethodParameter parameter, ModelAndViewContainer mav, NativeWebRequest web,
                                  WebDataBinderFactory binder) {
        HttpServletRequest req = web.getNativeRequest(HttpServletRequest.class);
        String token = null;
        String auth = req.getHeader("Authorization");
        if (auth != null && auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
            token = auth.substring(7).trim();
        } else if (parameter.hasParameterAnnotation(SseAuth.class)) {
            token = req.getParameter("access_token");
        }
        if (token == null || token.isEmpty()) {
            throw ApiException.unauthorized("Cần đăng nhập.");
        }
        return users.load(tokens.verify(token));
    }
}
