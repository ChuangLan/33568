# AWS 一键部署指南（中美畅玩 · Docker + Caddy + GitHub Actions 自动部署）

支持 **AWS Lightsail** 或 **AWS EC2**（Ubuntu 24.04 LTS，推荐区域：`ap-northeast-1` 东京，或 `us-west-1` / `us-west-2` 美西）。

## 第 1 步：放行端口与（可选）绑定域名
1. 在 AWS Lightsail 的 **Networking（网络）** → **IPv4 Firewall** 入站规则中放行：
   - `TCP 22`（SSH）
   - `TCP 80`（HTTP）
   - `TCP 443`（HTTPS & WSS）
2. 建议绑定一个**静态公网 IP（Static IP）**，避免重启后 IP 变动。
3. **域名配置（二选一）**：
   - **有域名（推荐，自动 HTTPS）**：在域名服务商添加 A 记录指向静态 IP，`.env` 里填 `DOMAIN=poker.yourdomain.com`。
   - **暂无域名（直接用 IP 试玩）**：`.env` 里填 `DOMAIN=:80`，直接用 `http://你的静态IP` 访问。

## 第 2 步：安装 Docker（Ubuntu 示例）
SSH 登录到 AWS 服务器后执行：
```bash
# 如果是 1GB 小内存机型（如 Lightsail $7），建议先加 2GB Swap 防止构建 OOM
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# 安装 Docker 与 Compose 插件
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
```

## 第 3 步：拉取代码并首次启动
```bash
git clone https://github.com/ChuangLan/33568.git ~/33568
cd ~/33568

# 配置环境变量（域名/端口、管理员密码等）
cp .env.example .env
nano .env

# 构建并后台启动
docker compose up -d --build
```

等待约 1～2 分钟构建完成后，即可在手机或电脑浏览器访问！

## 第 4 步：启用 GitHub Actions 自动部署（push 即上线）
仓库已内置 [.github/workflows/deploy.yml](./.github/workflows/deploy.yml)。
只需在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中添加以下 3 个 Repository Secrets：

| Secret 名称 | 填写内容 |
| --- | --- |
| `AWS_HOST` | Lightsail 实例的静态公网 IP（如 `54.xxx.xxx.xxx`） |
| `AWS_USER` | 登录用户名（Ubuntu Lightsail 默认为 `ubuntu`） |
| `AWS_SSH_KEY` | Lightsail 下载的 `.pem` 私钥全文（包含 `BEGIN/END RSA PRIVATE KEY`） |

配置完成后，以后每次 `git push origin main` 都会自动同步并在服务器上构建新版本（约 45 秒 ～ 1.5 分钟）。

**部署不会打断对局**：新版本构建期间旧版本继续运行；只有当没有进行中的对局时才会切换（`scripts/deploy.sh`）。
- 场与场之间的结算也算对局中；整局结束 1 分钟后不再算。
- 等待中的房间（准备页）不算对局，切换时会关闭，玩家会看到更新提示。
- 如果部署时有对局，GitHub Actions 会先显示成功，切换由服务器在后台等待完成。等待期间再次部署，只会切换到最新版本。
- 等待期间如果服务器重启，请重新运行一次部署。
- 紧急修复可跳过等待（**会中断对局**）：GitHub → Actions → Deploy to AWS → Run workflow，勾选 `force`。

## 常用运维命令
```bash
# 查看实时日志
docker compose logs -f

# 手动更新（等对局结束后切换；加 --now 则立即切换）
cd ~/33568 && git pull && bash scripts/deploy.sh

# 查看等待切换的进度
tail -f ~/33568/.deploy/deploy.log

# 停止服务
docker compose down
```
