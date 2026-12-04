# Build: test chạy riêng (cần ../ml/data) — xem backend/README.md. Ở đây chỉ đóng gói.
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B -DskipTests package

FROM eclipse-temurin:21-jre
RUN useradd --uid 10001 --no-create-home maintai
WORKDIR /app
COPY --from=build /src/target/maintai.jar /app/maintai.jar
# Commit đã build image (docker compose build truyền GIT_SHA); xem bằng docker inspect hoặc biến môi trường.
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.revision=$GIT_SHA
ENV GIT_SHA=$GIT_SHA
USER maintai
EXPOSE 8000
# Vai trò chọn bằng SPRING_PROFILES_ACTIVE: api (mặc định) | worker | simulator | seed
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "/app/maintai.jar"]
