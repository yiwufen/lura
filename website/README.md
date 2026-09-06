# dsh-orchestra 官网

产品官网，纯静态、零依赖、无构建链——官网即「薄运行时」哲学的现场演示。

## 结构

```
website/
  index.html            # 单页七屏：Hero / 为什么 / 机制 / 示例 / 上手 / 边界 / Footer
  assets/style.css      # 深色工程风，零框架
  assets/main.js        # 滚动显现 + 导航态 + dev-flow 图动画时序（零依赖）
  assets/img/favicon.svg
  Dockerfile            # nginx:alpine 单阶段（无构建步）
  nginx.conf            # utf-8 + gzip + 静态资产缓存
```

## 设计红线（改站前必读）

1. **证据区只放真产物**：逐字输出、带 run id 的运行数据，全部来自真模型真跑（README / usage.md / implementation.md 实录）。演示模式（`--fake`）相关的任何内容不上站——首次体验被空转流水线污染是劝退主力（用户拍板）。
2. **上手区单轨真跑**：显式 `--graph dev-flow` 保完整形态首体验；情绪终点在 `fetch` 落库，不在 report。
3. **欲望叙事主线**：主标「把任务交出去，把经过验证的交付收回来」——卖目的地，不卖病；痛点区是可信性桥段（「为什么裸 agent 兑现不了」），不是开场。
4. **没有的数据不冒充**：star 数、用户数、录屏未就绪时不放占位假图，用文字实录顶位。
5. **无「证据区」**（用户拍板）：访客不对声明逐条开庭，挂「证据」招牌的专区是防御性排版。可信度织进全页——机制讲透（看懂即信一半）、文案嵌具体数字、仓库公开可查；真跑素材以「一次交付，长这样」示例区呈现，叙事是产品展示，不是法庭抗辩。

## 本地预览

```bash
cd website
python3 -m http.server 8123   # http://127.0.0.1:8123
```

## Docker 部署

```bash
cd website
docker build -t dsh-orchestra-web .
docker run -d -p 8080:80 dsh-orchestra-web   # http://127.0.0.1:8080
```

## 与主仓的隔离

- npm 发布白名单 `files: ["dist", "graphs", "presets"]` 不包含 website/（`npm pack --dry-run` 可复核）；
- 测试通配 `test/*.test.ts` 扫不到本目录；
- 本目录无 package.json、无构建链，不触碰主仓零依赖纪律。

## 待办资产

- [ ] dev-flow 真跑完整录屏（证据区顶位文案已注明「制作中」；建议压缩为短循环 MP4/WebM，总量 <10MB，长片走 release 资产外链，避免 git 仓库膨胀）
- [ ] i18n（中文首发；出现真实英文受众需求时再引入，不为可能性付复杂度）
