package com.maintai.support;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.List;
import java.util.concurrent.Executors;

/**
 * HTTP server giả (JDK, không thêm thư viện) đứng thay ML Component (ml/serve.py) trong test.
 * Đổi phản hồi bằng {@link #respond(int, String)} / {@link #delay(long)}; xem request đã nhận qua {@link #bodies()}.
 */
public final class StubHttpServer implements AutoCloseable {
    private final HttpServer server;
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    private volatile int status = 503;
    private volatile String body = "{\"detail\":\"stub chưa cấu hình\"}";
    private volatile long delayMs = 0;

    public StubHttpServer() {
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        server.setExecutor(Executors.newCachedThreadPool(r -> {
            Thread t = new Thread(r, "stub-ml");
            t.setDaemon(true);
            return t;
        }));
        server.createContext("/", this::handle);
        server.start();
    }

    private void handle(HttpExchange ex) throws IOException {
        bodies.add(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
        if (delayMs > 0) {
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        byte[] out = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().add("Content-Type", "application/json");
        try {
            ex.sendResponseHeaders(status, out.length);
            ex.getResponseBody().write(out);
        } catch (IOException ignored) {
            // client đã bỏ đi (timeout) — đúng là điều test muốn
        } finally {
            ex.close();
        }
    }

    public StubHttpServer respond(int status, String body) {
        this.status = status;
        this.body = body;
        this.delayMs = 0;
        return this;
    }

    public StubHttpServer delay(long ms) {
        this.delayMs = ms;
        return this;
    }

    public String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    public List<String> bodies() {
        return bodies;
    }

    public void reset() {
        bodies.clear();
        respond(503, "{\"detail\":\"ML tắt\"}");
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
