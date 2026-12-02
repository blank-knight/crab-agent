# 奇计后端部署指南（FastAdmin/ThinkPHP → 宝塔面板）

> 最后更新：2026-08-02，用户将奇计后端从旧服务器(8.138.58.181)迁移到自己的宝塔服务器(121.229.212.37)
>
> ⚠️ **2026-08-02 实战更新（3个关键发现）：**
> 1. **PHP 版本必须是 8.1，不是 7.4！** 加密代码用 `ixed.8.1.lin`（PHP 8.1 的 SG Loader）编译。PHP 7.4 会报"PHP版本运行无效"（SG error code 07）。
> 2. **IDC 网络层封未备案域名的 80/443 端口。** firewalld 和 iptables 都放行了也没用，南京电信 IDC 在网络层封。解决方案：用非标端口（如 8888）。
> 3. **putenv 必须从 PHP 禁用函数中删除。** 否则 ThinkPHP base.php 报 Warning。

## 项目结构

```
~/clawd/qiji-backend/
├── API设计文档_v1.md                         ← v1 API 设计文档（766行，含SQL补丁定义）
├── 客户端改动清单.md                           ← 客户端配合改动清单
├── aigeo_aibridge_c_2026-06-04_..._mysql.sql ← ★ 完整数据库导出（已修改，83张表+数据，210K）
└── web_aigeo.../geo/                         ← ★ 实际要部署的代码（119MB）
    ├── application/                           ← ThinkPHP 应用目录
    │   ├── admin/controller/                 ← 超管后台
    │   ├── agent/controller/                 ← 代理后台
    │   ├── api/controller/client/            ← v1 API（Auth/Apikey/Quota/Update）
    │   ├── common/model/                     ← 公共 Model（Agent/AgentInvite/Company 等）
    │   └── admin/command/Install/fastadmin.sql ← ⚠️ 只有19张基础框架表！不是完整库
    ├── public/                               ← Web 根目录（index.php 入口）
    ├── extend/                               ← ThinkPHP 扩展
    ├── composer.json                         ← PHP >=7.4, ThinkPHP 5
    └── .env.sample                           ← 数据库配置模板
```

**打包上传：只打包 `geo/` 目录，不要打包整个 `qiji-backend/`。**

## 数据库关键区别（必读）

| SQL 文件 | 表数 | 用途 |
|---------|------|------|
| `application/admin/command/Install/fastadmin.sql` | 19 | FastAdmin 框架基础表，**不够用** |
| `aigeo_aibridge_c_2026-06-04_..._mysql.sql` | 83 | ★ 合伙人给的真实数据库导出（已打补丁），**用这个** |

82 张表覆盖了几乎所有业务（代理、用户、文章、关键词、媒体、SEO 等），含实际数据（管理员账号、代理、配置、菜单权限）。

代码 Model 推导出约 67 张表，82 张表的导出完全覆盖。

## SQL 文件已预打补丁（2026-08-01）

**原版 SQL 只有 82 张表，缺 v1 API 接口需要的字段和表。已在 SQL 文件中直接修改，用户导入一次即可，不需要再手动执行补丁语句。**

改动内容（4 处，详见 git diff）：

### 1. fa_user 表 +4 字段

- `is_custom_key` TINYINT(1) — 是否允许自定义Key
- `api_key_encrypted` VARCHAR(255) — API Key（AES加密存储）

  ⚠️ **代码里用的是 `api_key_encrypted`，不是 `api_key`！** 见 `Apikey.php` 第 81 行 `$user->api_key_encrypted` 和第 143 行 `Db::name('user')...update(['api_key_encrypted' => $encrypted])`。API设计文档_v1.md 里写的 `api_key` 是错的。

- `token_expire` INT(10) — Token过期时间
- `udid` VARCHAR(64) — 设备标识

### 2. fa_agent 表 +1 字段

- `aliyun_bailian_api_key` VARCHAR(255) — 阿里云百炼API Key（代理级）

  ⚠️ **Apikey.php 的 Key 层级继承逻辑引用的是 `aliyun_bailian_api_key`，不是 `api_key`！** 见 `Apikey.php` 第 80 行 `$agent['aliyun_bailian_api_key']` 和第 87 行 `$parent['aliyun_bailian_api_key']`。fa_agent 表原本已有 `is_custom_key` 字段。

### 3. fa_user_score_log 表 +4 字段

- `model` VARCHAR(50) — LLM模型名
- `input_tokens` INT(10) — 输入token数
- `output_tokens` INT(10) — 输出token数
- `request_id` VARCHAR(64) — 请求唯一ID（幂等去重），加了索引

### 4. 新建 fa_agent_invite 表

代理邀请码表，客户端注册功能用。位于 SQL 文件末尾。

## 宝塔面板部署步骤

1. **装环境**：软件商店装 Nginx + MySQL 5.7/8.0 + **PHP 8.1**（不是 7.4！见下方 PHP 版本坑）。

   **PHP 8.1 扩展确认**：fileinfo、curl、bcmath、pdo、gd、mbstring、mysqli、openssl、redis、**sg11**（SourceGuardian，绝对必须）。

   **PHP 8.1 禁用函数中必须删除**：`putenv`（ThinkPHP base.php 需要调用），否则页面顶部出现大量 Warning。

2. **添加站点 + 建库**：网站 → 添加站点，域名填实际域名或 IP，PHP 选 **8.1**，同时创建数据库，记下库名/用户名/密码。

3. **上传代码**：打包 `geo/` 目录上传，解压到站点根目录。结构应直接是 `application/`、`public/` 等在根目录下。

4. **导入数据库**：数据库 → 导入 `aigeo_aibridge_c_..._mysql.sql`（83张表版本，已含补丁）。

5. **配 .env**：项目根目录创建 `.env`（参考 `.env.sample`）：
   ```ini
   [app]
   debug = false
   trace = false

   [database]
   hostname = 127.0.0.1
   database = 你的库名
   username = 你的用户名
   password = 你的密码
   hostport = 3306
   prefix = fa_
   ```

6. **站点设置**：
   - 运行目录改为 `/public`（ThinkPHP 入口在 public/index.php）
   - 伪静态选 ThinkPHP 或粘贴：
     ```nginx
     location ~* (runtime|application)/{ deny all; }
     location / {
         if (!-e $request_filename){
             rewrite  ^(.*)$  /index.php/$1  last;
             break;
         }
     }
     ```

7. **权限**：
   ```bash
   chown -R www:www .
   chmod -R 755 .
   chmod -R 777 runtime/ public/uploads/
   ```

8. **composer 依赖**（如果缺）：
   ```bash
   cd /www/wwwroot/你的域名/
   composer install
   ```

9. **测试**：访问 `http://你的地址/`，后台管理在 `/admin`。

## 本地验证 API 交互（不需要 PHP/MySQL）

WSL 里没有 PHP 和 MySQL，Docker Hub 也可能拉不下来镜像。可以用 Python Flask 写一个模拟服务器，复现 v1 API 接口逻辑（登录/注册/额度/Key继承/更新检查），用 SQLite 替代 MySQL。

参考实现见 `references/backend-api-mock-testing.md`。

验证要点（20个测试用例全部通过）：
- 登录返回 token + user_info（含 score/mode/is_custom_key/agent_name）
- 注册含邀请码校验 + 幂等性
- 额度扣减正确（11000 tokens / 10000 = 2 点）
- request_id 幂等去重（重复上报不二次扣减）
- API Key 层级继承（user → agent → tiepai → system）
- 额度不足返回 code=429
- 版本检查有更新/无更新

## 两个致命坑（2026-08-02 实战踩中）

### 坑 1：PHP 版本必须是 8.1，不是 7.4

**现象**：网站能访问到 PHP（说明 nginx 配置正确），但页面只显示一行文字：
```
PHP版本运行无效,请确认你运行的PHP版本！
```

**根因**：项目里几乎所有 PHP 文件被 SourceGuardian 加密。加密代码头部有 SG Loader 版本校验。代码是用 **PHP 8.1** 编译的——`docker/ixed.8.1.lin` 就是 PHP 8.1 的 SG Loader 扩展文件。用 PHP 7.4 虽然装了 sg11 也能加载，但版本校验会失败（SG error code 07）。

SG Loader 错误码含义（从源码 `application/common/controller/Backend.php` 提取）：
```
未安装SG运行插件      → sg11 扩展未安装
此脚本未被授权:IP     → IP 限制
此脚本未被授权:域名   → 域名限制
许可证文件无效        → license.lic 问题
PHP版本运行无效       → PHP 版本不匹配（code 07）
许可证文件内容不匹配  → license.lic 内容问题
```

**解决**：
1. 宝塔软件商店安装 PHP 8.1
2. PHP 8.1 设置 → 安装扩展 → sg11
3. PHP 8.1 设置 → 禁用函数 → 删除 `putenv`
4. 站点设置 → PHP 版本 → 改为 8.1

### 坑 2：putenv 被禁用

**现象**：页面顶部出现大量 Warning：
```
Warning: putenv() has been disabled for security reasons in .../thinkphp/base.php on line 50
```

**解决**：PHP 设置 → 禁用函数 → 找到 `putenv` → 删除 → 保存。

### 坑 3：IDC 网络层封 80/443 端口

**现象**：域名解析正确，nginx 配置正确（`nginx -t` 通过），本地 `curl http://127.0.0.1` 返回 200，firewalld 和 iptables IN_BT 链都放行了 80/443，但从外部浏览器/curl 访问域名或 IP 的 80/443 端口 → 超时。

**根因**：这台服务器是**南京电信 IDC（CHINANET AS134756）**的物理机/独立服务器，不是阿里云/腾讯云的云主机。国内电信 IDC 对**未备案域名**会在网络层封掉 80 和 443 端口。aijiqiren.vip 未在此服务器 IDC 备案（SQL 中的备案号"蜀ICP备2022008618号"属于 aigeo.aibridge.cn，不通用）。

防火墙排查可以跳过了——firewalld 和 iptables 都放行也没用，因为封堵发生在电信 IDC 的网络层，不在服务器 OS 层面。

**验证方法**：
```bash
# 在服务器上用 python 起一个非标端口测试
cd /www/wwwroot/agent.aijiqiren.vip/public
python3 -m http.server 8888
# 然后从外部浏览器访问 http://121.229.212.37:8888
# 如果 8888 能访问但 80/443 不行 → 确认是 IDC 封端口
```

**解决方案**：
```bash
# 把 nginx 站点的 listen 80 改成非标端口（选一个已放行的端口，如 8888）
sed -i 's/listen 80;/listen 8888;/' /www/server/panel/vhost/nginx/agent.aijiqiren.vip.conf
/etc/init.d/nginx reload
```

访问地址变为：`http://agent.aijiqiren.vip:8888`

⚠️ 换非标端口后，客户端连接地址也要相应改（加 :8888 后缀）。

**其他解决方案（长期）**：
- 给 aijiqiren.vip 做 ICP 备案（1-2 周）
- 用已备案的域名（如 aibridge.cn 的子域名）

> 2026-08-02 实战：部署完成后 agent.aijiqiren.vip 无法从外部访问。排查过程如下。

### 服务器背景（重要）

121.229.212.37 是**南京电信 IDC 机房**（CHINANET AS134756），不是阿里云/腾讯云等云主机。这意味着：

- **没有云控制台安全组**——不能去阿里云/腾讯云控制台开端口
- 端口排查只需关注两层防火墙：firewalld（OS层）+ 宝塔面板安全（应用层）
- 查云服务商：`curl -s http://ipinfo.io/IP` 看 org 字段

### 排查步骤（宝塔终端里跑）

```bash
# 1. nginx 配置是否正确
nginx -t

# 2. 80/443 端口是否在监听
netstat -tlnp | grep -E ':80|:443'

# 3. 本地能否访问（排除应用层问题）
curl -sI http://127.0.0.1 | head -5

# 4. firewalld 是否放行 80/443
firewall-cmd --list-all

# 5. 宝塔自己的防火墙链 IN_BT 是否有 DROP 规则
iptables -L IN_BT -n --line-numbers

# 6. 从外部 WSL 测试端口连通性
# 在本地（非服务器）跑：
timeout 5 bash -c 'echo > /dev/tcp/121.229.212.37/80' && echo "通" || echo "不通"
```

### 常见结论

| 现象 | 原因 |
|------|------|
| nginx -t OK + 本地 curl 200 + 外部不通 | firewalld 或 iptables 挡住 |
| 本地 curl 返回 404 | nginx 站点 server_name 没匹配上（用 IP 访问但站点绑的是域名） |
| netstat 无 443 | 没配 SSL 证书，443 没监听（不影响 HTTP） |
| firewalld ports 列表有 80 但外部不通 | 检查 iptables IN_BT 链，宝塔可能残留 DROP 规则 |
| Content-Length 很小（~138字节） | 宝塔默认页或 404 页，不是真实站点 |

### firewalld 开端口命令

```bash
firewall-cmd --permanent --add-port=80/tcp
firewall-cmd --permanent --add-port=443/tcp
firewall-cmd --reload
```

### 伪静态配置（thinkphp 规则）

宝塔站点设置 → 伪静态 → 选「thinkphp」，或手动粘贴：

```nginx
location ~* (runtime|application)/{
    deny all;
}
location / {
    if (!-e $request_filename){
        rewrite  ^(.*)$  /index.php/$1  last;
        break;
    }
}
```

### 后台入口

部署代码中自定义了后台入口为 `/manner.php`（不是默认的 `/admin`）：
- 后台管理：`http://域名/manner.php`
- 代理后台：`http://域名/agent`
- 用户前端：`http://域名/user`

### sg11 扩展（必须）

PHP **8.1** 设置 → 安装扩展 → **sg11**（SourceGuardian）。

项目几乎所有 PHP 文件被 SG Loader 加密，不装直接白屏报"未安装SG运行插件"。

⚠️ **如果宝塔扩展列表里没有 sg11**，手动安装：
```bash
# 项目自带了 SG Loader 扩展文件
cp /www/wwwroot/你的域名/docker/ixed.8.1.lin /www/server/php/81/lib/php/extensions/no-debug-non-zts-20210902/
echo "extension=ixed.8.1.lin" >> /www/server/php/81/etc/php.ini
/etc/init.d/php-fpm-81 restart
```

⚠️ **PHP 版本必须匹配加密时的版本**。代码用 PHP 8.1 编译（`ixed.8.1.lin`），必须用 PHP 8.1 运行。用 7.4 会报"PHP版本运行无效"（SG error code 07）。

## 注意事项

- 部分核心 Model（如 `admin/model/Agent.php`）被 SG Loader 加密，无法从代码反推完整字段。必须依赖数据库导出。
- fa_config 表含旧服务器的配置（阿里云 AK/SK、coze_key、域名等），部署后需在后台「常规管理 → 系统配置」里改成新服务器的值。
- fa_admin 表含两个管理员（admin/admin888），部署后立即改密码。重置方法：phpMyAdmin 编辑 fa_admin 表，password 字段填 `e10adc3949ba59abbe56e057f20f883e`（123456 的 md5），salt 字段清空。
- SQL 导出里含 fa_agent 数据（奇计开发测试OEM、金安道GEO 等），按需清理。
- ⚠️ **fa_user/fa_agent/fa_user_score_log 三张表的 INSERT 数据列数可能不匹配**（因为 ALTER 加了新字段）。导入时 MySQL 会跳过这三张表的数据行（表结构正常创建），管理员账号不受影响，用户和代理后面在后台手动加。
- 旧服务器 8.138.58.181 的 SSH/80/443 端口均不通，只有宝塔面板端口可访问。新服务器 121.229.212.37 同理，SSH 端口也不通（非标准端口也未开放），只能通过宝塔面板操作。
- 121.229.212.37 是南京电信 IDC（CHINANET），非云主机，无云控制台安全组，端口问题只查 firewalld + iptables。
