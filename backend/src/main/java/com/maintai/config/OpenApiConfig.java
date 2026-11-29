package com.maintai.config;

import com.maintai.security.CurrentUser;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import java.util.Arrays;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

/**
 * Tài liệu OpenAPI / Swagger UI (springdoc). Bật/tắt bằng API_DOCS_ENABLED, đường dẫn trong application.yml.
 *
 * <p>Xác thực không dùng Spring Security mà qua tham số {@link CurrentUser} (CurrentUserResolver đọc header
 * Authorization), nên springdoc không tự biết route nào cần đăng nhập. Ở đây: ẩn CurrentUser khỏi danh sách tham số
 * và gắn yêu cầu Bearer cho đúng các operation có tham số đó.
 */
@Configuration
@Profile("api")
public class OpenApiConfig {
    static final String BEARER = "bearerAuth";

    @Bean
    OpenAPI maintaiOpenApi() {
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(CurrentUser.class);
        return new OpenAPI()
                .info(new Info().title("MaintAI API").version("1.0.0").description("""
                        REST API của MaintAI Server.

                        **Đăng nhập:** gọi `POST /api/auth/supervisor/login` (trưởng ca/admin) hoặc
                        `POST /api/auth/technician/otp` rồi `/technician/verify` (KTV), lấy `accessToken` trong
                        phản hồi, bấm **Authorize** và dán token (không cần tiền tố `Bearer`).

                        **Ingest:** `/api/ingest/**` dùng header `X-API-Key` (scope `ingest`) thay cho Bearer."""))
                .components(new Components().addSecuritySchemes(BEARER, new SecurityScheme()
                        .type(SecurityScheme.Type.HTTP).scheme("bearer")
                        .description("accessToken nhận được khi đăng nhập")));
    }

    /** Ổ khoá Bearer chỉ hiện ở operation thật sự cần đăng nhập (có tham số CurrentUser). */
    @Bean
    OperationCustomizer bearerForAuthenticatedOperations() {
        return (operation, handler) -> {
            boolean needsUser = Arrays.stream(handler.getMethodParameters())
                    .anyMatch(p -> p.getParameterType().equals(CurrentUser.class));
            if (needsUser) {
                operation.addSecurityItem(new SecurityRequirement().addList(BEARER));
            }
            return operation;
        };
    }
}
