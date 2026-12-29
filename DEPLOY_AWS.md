# AWS 一键部署指南（中美畅玩 · 自动 HTTPS / WSS）

支持 **AWS Lightsail** 或 **AWS EC2**（Ubuntu 22.04 / 24.04，推荐区域：`ap-northeast-1` 东京，或 `us-west-1` / `us-west-2` 美西）。

## 第 1 步：放行端口与解析域名
1. 在 AWS 控制台的 **Firewall / Security Group** 入站规则中放行：
   - `TCP 22`（SSH）
   - `TCP 80`（HTTP，用于自动申请 SSL 证书）
   - `TCP 443`（HTTPS & WSS）
2. 在你的域名服务商处添加一条 **A 记录**，将域名（如 `poker.yourdomain.com`）指向 AWS 实例的**公网固定 IP**。

## 第 2 步：安装 Docker（Ubuntu 示例）
SSH 登录到 AWS 服务器后执行：
```bash
# 如果是 1GB 小内存机型（如 t3.micro / Lightsail $7），建议先加 2GB Swap 防止构建 OOM
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# 安装 Docker 与 Compose 插件
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
```

## 第 3 步：拉取代码并一键启动
```bash
git clone https://github.com/guyuelulin-max/33568.git
cd 33568

# 配置你的域名
cp .env.example .env
nano .env   # 将 DOMAIN=poker.example.com 改为你的真实域名

# 构建并后台启动（Caddy 会自动申请免费 HTTPS 证书并代理 WebSocket）
docker compose up -d --build
```

等待约 1~2 分钟构建完成后，直接在手机微信或浏览器访问 `https://你的域名` 即可开黑！

## 常用运维命令
```bash
# 查看实时日志
docker compose logs -f

# 代码更新后一键重新部署
git pull && docker compose up -d --build

# 停止服务
docker compose down
```
