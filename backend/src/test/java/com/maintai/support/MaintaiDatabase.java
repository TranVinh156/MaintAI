package com.maintai.support;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import org.testcontainers.containers.Container;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

/**
 * PostgreSQL 16 thật cho integration test (một container cho cả JVM, Ryuk tự dọn khi JVM thoát).
 * Schema được dựng bằng CHÍNH deploy/migrate.sh như container `migrate` của docker compose: migrations V*.sql,
 * seed reference + demo + mock, và hai tài khoản đăng nhập DB. Backend kết nối bằng maintai_api_login (không phải
 * superuser), nên test cũng kiểm luôn ma trận quyền GRANT của V002.
 */
public final class MaintaiDatabase {
    public static final String SUPER_PASSWORD = "postgres";
    public static final String API_PASSWORD = "it_api_pw";
    public static final String WORKER_PASSWORD = "it_worker_pw";
    private static final String IMAGE = System.getProperty("maintai.pg-image", "postgres:16");

    private static PostgreSQLContainer<?> container;

    private MaintaiDatabase() {}

    static Path repoRoot() {
        String configured = System.getProperty("maintai.repo-root");
        Path root = configured != null ? Path.of(configured) : Path.of("..");
        root = root.toAbsolutePath().normalize();
        if (!Files.isDirectory(root.resolve("db/migrations"))) {
            throw new IllegalStateException("Không thấy db/migrations dưới " + root + " (đặt -Dmaintai.repo-root)");
        }
        return root;
    }

    @SuppressWarnings("resource")
    public static synchronized PostgreSQLContainer<?> get() {
        if (container == null) {
            Path root = repoRoot();
            PostgreSQLContainer<?> pg = new PostgreSQLContainer<>(IMAGE)
                    .withDatabaseName("maintai")
                    .withUsername("postgres")
                    .withPassword(SUPER_PASSWORD)
                    .withCopyFileToContainer(MountableFile.forHostPath(root.resolve("db")), "/db")
                    .withCopyFileToContainer(MountableFile.forHostPath(root.resolve("deploy/migrate.sh")), "/migrate.sh");
            pg.start();
            migrate(pg);
            container = pg;
        }
        return container;
    }

    private static void migrate(PostgreSQLContainer<?> pg) {
        // tr -d '\r': checkout trên Windows có thể mang CRLF vào script.
        String cmd = "tr -d '\\r' < /migrate.sh > /tmp/migrate.sh && "
                + "PGHOST=localhost PGUSER=postgres PGPASSWORD=" + SUPER_PASSWORD + " PGDATABASE=maintai "
                + "API_DB_PASSWORD=" + API_PASSWORD + " WORKER_DB_PASSWORD=" + WORKER_PASSWORD + " "
                + "SEED_DEMO=true DB_DIR=/db bash /tmp/migrate.sh";
        try {
            Container.ExecResult r = pg.execInContainer("bash", "-c", cmd);
            if (r.getExitCode() != 0) {
                throw new IllegalStateException("deploy/migrate.sh thất bại (exit " + r.getExitCode() + "):\n"
                        + r.getStdout() + "\n" + r.getStderr());
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String jdbcUrl() {
        return get().getJdbcUrl();
    }

    /** Kết nối superuser — CHỈ để test chuẩn bị/kiểm tra dữ liệu, không bao giờ để backend dùng. */
    public static Connection superuser() throws SQLException {
        return DriverManager.getConnection(jdbcUrl(), "postgres", SUPER_PASSWORD);
    }
}
