# Build FE rồi phục vụ bằng Nginx cùng origin với /api (không cần CORS).
FROM node:24-alpine AS fe
WORKDIR /fe
COPY fe/package.json fe/package-lock.json ./
RUN npm ci
COPY fe/ ./
# "/" = gọi API cùng origin qua Nginx.
ENV VITE_API_BASE_URL=/
RUN npm run build

FROM nginx:1.27-alpine
COPY deploy/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=fe /fe/dist /usr/share/nginx/html
