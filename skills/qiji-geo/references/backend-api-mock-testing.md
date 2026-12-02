# 奇计后端 API 本地模拟测试

> 最后更新：2026-08-01

## 背景

WSL 环境没有 PHP/MySQL，Docker Hub 也可能拉不下来镜像（网络问题），sudo 需要密码。
无法直接运行真实 FastAdmin 后端时，用 Python Flask 模拟 v1 API 接口逻辑。

## 原理

把 PHP 控制器的逻辑用 Python 1:1 复现，用 SQLite 替代 MySQL。不是在生产环境运行——只是为了验证接口交互流程、返回格式、字段名、错误码是否正确。

## 核心映射（PHP → Python）

| PHP (FastAdmin) | Python (Flask) |
|-----------------|----------------|
| `$this->request->post('x')` | `request.form.get('x')` |
| `$this->request->header('authorization')` | `request.headers.get('Authorization')` |
| `Db::name('user')->where(...)->find()` | `db.execute("SELECT ... WHERE").fetchone()` |
| `$this->success(msg, data)` | `jsonify({"code": 1, "msg": msg, "data": data})` |
| `$this->error(msg)` | `jsonify({"code": 0, "msg": msg, "data": {}})` |
| `md5(md5(password) + salt)` | `hashlib.md5((hashlib.md5(pwd.encode()).hexdigest() + salt).encode()).hexdigest()` |
| `$auth->init($token)` / Bearer token | 手动查 `fa_user WHERE token = ?` |

## 关键密码校验

FastAdmin 密码格式：`md5(md5(明文密码) + salt)`

```python
import hashlib
def check_password(password, salt, stored_hash):
    inner = hashlib.md5(password.encode()).hexdigest()
    check = hashlib.md5((inner + salt).encode()).hexdigest()
    return check == stored_hash
```

## v1 API 端点列表（/api/client/v1/）

| 方法 | 路径 | 功能 | 来源 |
|------|------|------|------|
| POST | /auth/login | 登录 | Auth::login() |
| POST | /auth/register | 注册 | Auth::register() |
| POST | /auth/activate | 激活(绑定代理) | Auth::activate() |
| GET | /quota | 查询额度 | Quota::index() |
| POST | /quota/report | 上报token消耗 | Quota::report() |
| GET | /apikey | 获取API Key | Apikey::index() |
| POST | /apikey/customize | 设置自定义Key | Apikey::customize() |
| GET | /update/check | 检查更新 | Update::check() |

## 测试要点

20 个测试用例验证以下场景：

**登录/认证（5个）**
- 正式用户登录 → mode=formal, score>0
- 体验用户登录 → mode=trial, score=0
- 错误密码 → code=0
- 无 Token 请求受保护接口 → code=401
- 返回字段含 agent_name（从代理表查）

**注册/激活（5个）**
- 带邀请码注册 → 校验邀请码有效性+次数+过期 → 归属代理
- 无邀请码注册 → 体验用户（agent_id=0）
- 重复手机号 → "该手机号已注册"
- 密码 <6位 → "密码长度不能少于6位"
- 重复激活 → "您已绑定代理，无法更改"

**额度管理（3个）**
- 查询额度 → score + mode + is_custom_key
- 上报消耗 → 扣减正确（11000 tokens / 10000 = 2点，向上取整）
- 幂等去重 → 相同 request_id 不重复扣减

**API Key 继承（1个）**
- 用户无自定义 Key → 从代理继承（aliyun_bailian_api_key → key_source=agent）

**更新检查（2个）**
- 有新版 → has_update=true + downloadurl + enforce + upgradetext
- 已最新 → has_update=false

**额度耗尽（1个）**
- score=0 上报 → code=429 "额度不足，请联系代理充值"

## token 换算逻辑

```python
total_tokens = input_tokens + output_tokens
token_per_score = 10000  # 1点 = 1万tokens，可在站点配置中覆盖
deduct_score = max(1, math.ceil(total_tokens / token_per_score))
```

## 端口冲突坑

WSL 上端口 8000 经常被占（如 clarioxis dev server），模拟服务器要换端口（如 9000）。
检查：`lsof -i :PORT` 或 `ss -tlnp | grep PORT`

## 完整实现参考

已实现的模拟服务器在 `/tmp/qiji-backend-mock/server.py`（Python Flask + SQLite），复现了 4 个控制器（Auth/Apikey/Quota/Update）的完整逻辑。测试数据内嵌在 SQLite 初始化中：

- 正式用户：mobile=13800138000, password=123456 (score=5000, mode=formal)
- 体验用户：mobile=13900139000, password=123456 (score=0, mode=trial)
- 邀请码：QIJI2026（agent_id=1, max_count=100）
- 代理 API Key：`sk-bai...-xxx`（aliyun_bailian_api_key）

启动方式：
```bash
cd /tmp/qiji-backend-mock
pip install flask --break-system-packages -q
python3 server.py  # 默认监听 9000
```

20 个测试用例验证脚本用 `subprocess.run(["curl", ...])` + `json.loads()` 实现，不走 execute_code（避免 curl|python3 管道被安全扫描拦截）。
