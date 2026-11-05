package com.maintai.config;

import com.maintai.security.CurrentUserResolver;
import java.util.List;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
@Profile("api")
public class WebConfig implements WebMvcConfigurer {
    private final AppProperties props;
    private final CurrentUserResolver userResolver;

    public WebConfig(AppProperties props, CurrentUserResolver userResolver) {
        this.props = props;
        this.userResolver = userResolver;
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        // Qua Nginx thì FE cùng origin; CORS chỉ cho Vite dev server.
        registry.addMapping("/api/**").allowedOrigins(props.corsOriginList().toArray(String[]::new))
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*").exposedHeaders("X-Trace-Id");
    }

    @Override
    public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
        resolvers.add(userResolver);
    }
}
