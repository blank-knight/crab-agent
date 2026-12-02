# 后端集成迁移清单（feat/backend-integration 分支）

> 来源：`~/clawd/qiji-backend/客户端改动清单.md` + `API设计文档_v1.md`
> 后端基地址：`http://8.138.58.181`（不变）
> 新接口前缀：`/api/client/v1/`
> 分支：`feat/backend-integration`（从 main `6b2fc490f` 拉出，2026-07-29）

## 架构变化总结

旧架构：udid+uid 查询串鉴权 → `/api/zhushou/*` 接口
新架构：Bearer token 鉴权 → `/api/client/v1/*` 接口

## P0（必须先做，否则用户进不去）

### 登录接口切换
- 旧：`POST /api/zhushou/login` {username, password, udid}
- 新：`POST /api/client/v1/auth/login` {mobile, password}（**去掉 udid**）
- 响应结构：`{code, data:{token, user_info:{id, username, score, mode, is_custom_key, agent_name}}}`
- 保存 token，后续所有请求头带 `Authorization: Bearer <token>`
- 根据 `mode`（trial/formal）判断体验/正式模式
- 根据 `is_custom_key`（0/1）控制 Key 配置入口可见性

### 去掉 udid 相关逻辑
- geo-client.py L45 `GEO_UDID` 删除
- geo-client.py L88-100 `_resolve_credentials()` 中 udid 参数删除
- auth-helper-client.md 中 udid 描述标注废弃
- auth helper.exe（Electron/Vue）登录页"授权码"输入框删除

### 引导页去除 + Key 配置页隐藏（按 is_custom_key 控制）
- `is_custom_key=0`（默认）：跳过 onboarding overlay，隐藏 Provider/Key 配置页，自动用后端下发 Key
- `is_custom_key=1`：保留引导页和 Key 配置，用户填自己的 Key
- 涉及文件：
  - `apps/desktop/src/store/onboarding.ts` — configured 字段逻辑
  - `apps/desktop/src/components/desktop-onboarding-overlay.tsx` — 覆盖层
  - `apps/desktop/src/app/settings/providers-settings.tsx` — 隐藏 Provider 页
  - `apps/desktop/src/app/settings/model-settings.tsx` L130,L177 — 隐藏 Key 输入

### 获取后端下发的 Key
- `GET /api/client/v1/apikey`（Bearer token）
- 响应：`{is_custom_key, api_key, key_source, key_source_name, can_customize}`
- 客户端用 `api_key` 配置到 Hermes LLM 调用

## P1（商业模式需要）

### 注册功能（新增）
- `POST /api/client/v1/auth/register` {mobile, password, invite_code, sms_code}
- 注册成功直接登录，进入体验模式（score=0）
- 需要：注册页 UI（手机号+密码+邀请码+验证码）

### 更新机制改造（废弃 Git 方案）
- **删除**：web_server.py 的 git fetch/pull 更新接口
- **新增**：启动时调 `GET /api/client/v1/update/check?version=x.x.x`
- 响应：`{has_update, enforce, newversion, downloadurl, packagesize, upgradetext}`
- `enforce=1` 时阻止用户跳过
- 用户确认 → 下载 zip → 备份 → 解压覆盖 → 重启 → 失败回滚
- 桌面端 zh.ts L618"自动更新"文案改为"检查更新"

### Token 用量上报
- Hermes 已有 token 统计能力（main.py L1343），只存在本地不上报
- **新增**：每次 LLM 调用后，`is_custom_key=0` 时上报
- `POST /api/client/v1/quota/report` {model, input_tokens, output_tokens, request_id}
- 响应：`{remaining_score}` 或额度不足 `{code:0, msg:"额度不足"}`
- 额度不足 → 停止对话 + 弹窗
- 上报失败 → 本地缓存 request_id 重试
- **建议时机**：每轮对话结束时汇总上报（不是每条消息）
- UI 显示剩余点数

## P2（旧接口保留期间不急）

### 旧接口全量迁移
| 旧接口 | 新接口 |
|--------|--------|
| `POST /api/zhushou/login` | `POST /api/client/v1/auth/login` |
| 无 | `POST /api/client/v1/auth/register` |
| `POST /api/zhushou/index` | 合并到 `/auth/login` 响应 |
| `GET /api/zhushou/get_platform` | `GET /api/client/v1/platforms` |
| `GET /api/zhushou/get_user_list` | `GET /api/client/v1/accounts?type=social` |
| `POST /api/zhushou/del_user` | `POST /api/client/v1/accounts/delete` |
| `POST /api/zhushou/save_cookie` | `POST /api/client/v1/cookies/save` |
| `POST /api/zhushou/get_model` | `GET /api/client/v1/accounts?type=ai` |
| `POST /api/zhushou/get_tongji` | `GET /api/client/v1/stats` |

## 不需要改的部分（继续用本地 Flask 127.0.0.1:5000）
- 社媒发布（/api/push、/api/stop、/api/logs）
- AI 发布（/api/ai_push、/api/ai_stop）
- 平台授权登录（/api/media/login 等）
- 浏览器自动化脚本（16个平台）

## auth helper.exe 改动（Electron + Vue 2）
- 登录页：去掉"授权码"输入框，改手机号+密码，加注册入口
- 注册页（新增）：手机号+密码+邀请码+验证码
- 设置页：按 is_custom_key 动态显示 Key 配置
- 更新检查：git fetch → 后端 /update/check
- 改法：解包 resources/app.asar → 改 vue-dist/src → 重新打包

## 关键对齐点
1. 登录字段：旧 username → 新 mobile
2. 响应结构：旧 {uid, udid} → 新 {token, user_info:{...}}
3. 鉴权头：所有需登录接口必须加 Authorization: Bearer
4. mode 字段：trial=体验（无额度），formal=正式（有额度）
