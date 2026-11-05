package com.maintai.ops;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.maintai.common.Events;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArraySet;
import org.postgresql.PGConnection;
import org.postgresql.PGNotification;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Đẩy dữ liệu về thiết bị (bước 6): PostgreSQL LISTEN → Server-Sent Events.
 *
 * <p>Mọi thay đổi (bản ghi mới, cảnh báo, lệnh công việc, brief do worker sinh xong) được phát bằng pg_notify BÊN
 * TRONG transaction ghi, nên chỉ phát khi COMMIT. Một luồng nền LISTEN kênh đó và chuyển cho các kết nối SSE đang
 * mở. Không cần message broker: mất kết nối SSE không mất dữ liệu, FE tải lại danh sách qua REST.
 */
@Component
@Profile("api")
public class EventBroadcaster {
    private static final Logger log = LoggerFactory.getLogger(EventBroadcaster.class);

    private final CopyOnWriteArraySet<SseEmitter> emitters = new CopyOnWriteArraySet<>();
    private final ObjectMapper json;
    private final String url;
    private final String user;
    private final String password;
    private volatile boolean running = true;
    private Thread listener;

    public EventBroadcaster(ObjectMapper json, @Value("${spring.datasource.url}") String url,
                            @Value("${spring.datasource.username}") String user,
                            @Value("${spring.datasource.password}") String password) {
        this.json = json;
        this.url = url;
        this.user = user;
        this.password = password;
    }

    public SseEmitter subscribe(String userName) {
        SseEmitter emitter = new SseEmitter(0L); // không hết hạn; nhịp ping giữ kết nối qua proxy
        emitters.add(emitter);
        emitter.onCompletion(() -> emitters.remove(emitter));
        emitter.onTimeout(() -> emitters.remove(emitter));
        emitter.onError(e -> emitters.remove(emitter));
        send(emitter, "hello", Map.of("user", userName));
        return emitter;
    }

    public int subscriberCount() {
        return emitters.size();
    }

    private void send(SseEmitter e, String name, Object data) {
        try {
            e.send(SseEmitter.event().name(name).data(json.writeValueAsString(data)));
        } catch (IOException | IllegalStateException ex) {
            emitters.remove(e);
        }
    }

    void publish(Map<String, Object> event) {
        String name = String.valueOf(event.getOrDefault("type", "message"));
        emitters.forEach(e -> send(e, name, event));
    }

    @Scheduled(fixedRate = 10_000)
    void ping() {
        emitters.forEach(e -> {
            try {
                e.send(SseEmitter.event().comment("ping"));
            } catch (IOException | IllegalStateException ex) {
                emitters.remove(e);
            }
        });
    }

    @EventListener(ApplicationReadyEvent.class)
    void startListener() {
        listener = Thread.ofVirtual().name("pg-listener").start(this::listenLoop);
    }

    @SuppressWarnings("unchecked")
    private void listenLoop() {
        while (running) {
            try (Connection c = DriverManager.getConnection(url, user, password)) {
                try (Statement st = c.createStatement()) {
                    st.execute("LISTEN " + Events.CHANNEL);
                }
                log.info("Đang LISTEN {}", Events.CHANNEL);
                PGConnection pg = c.unwrap(PGConnection.class);
                while (running) {
                    PGNotification[] ns = pg.getNotifications(5000);
                    if (ns == null) {
                        continue;
                    }
                    for (PGNotification n : ns) {
                        try {
                            publish(json.readValue(n.getParameter(), Map.class));
                        } catch (IOException ex) {
                            log.warn("Payload NOTIFY không phải JSON: {}", n.getParameter());
                        }
                    }
                }
            } catch (Exception ex) {
                if (running) {
                    log.warn("Mất kết nối LISTEN, thử lại sau 3 s: {}", ex.getMessage());
                    try {
                        Thread.sleep(3000);
                    } catch (InterruptedException ie) {
                        return;
                    }
                }
            }
        }
    }

    @PreDestroy
    void stop() {
        running = false;
        if (listener != null) {
            listener.interrupt();
        }
        emitters.forEach(SseEmitter::complete);
    }
}
