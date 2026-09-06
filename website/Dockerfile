# dsh-orchestra 官网 — 纯静态产物，nginx 直接交付（无构建步）。
# 构建：docker build -t dsh-orchestra-web .
# 运行：docker run -d -p 8080:80 dsh-orchestra-web
FROM nginx:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html /usr/share/nginx/html/
COPY assets/ /usr/share/nginx/html/assets/
COPY docs/ /usr/share/nginx/html/docs/

EXPOSE 80
