# dsh-orchestra 官网 — 纯静态产物，nginx 直接交付。
# docs 使用手册 = 构建期渲染：builder 阶段从 docs/usage.md 源文件现场生成，
# 仓库不提交渲染产物（改文档零手工步，「产物陈旧」类别不存在）。
# 页面壳的共用件（徽标、主题按钮、页脚事实）取自主页，标题字体字表也在这一步核对——缺件或缺字，构建停下。
# 构建上下文 = 仓库根：docker build -f website/Dockerfile -t dsh-orchestra-web .
FROM node:24-alpine AS docs
WORKDIR /build
COPY docs/usage.md docs/usage.md
COPY website/index.html website/index.html
COPY website/scripts/render-docs.mjs website/scripts/render-docs.mjs
COPY website/assets/fonts/noto-serif-sc-web.chars.txt website/assets/fonts/noto-serif-sc-web.chars.txt
RUN node website/scripts/render-docs.mjs

FROM nginx:1.27-alpine
COPY website/nginx.conf /etc/nginx/conf.d/default.conf
COPY website/index.html /usr/share/nginx/html/
COPY website/assets/ /usr/share/nginx/html/assets/
COPY website/cases/ /usr/share/nginx/html/cases/
COPY --from=docs /build/website/docs/ /usr/share/nginx/html/docs/

EXPOSE 80
