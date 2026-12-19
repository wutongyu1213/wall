# Edge Functions 源码

| 函数 | 作用 | 需要的 Secrets |
| --- | --- | --- |
| `wall-photo-sign` | 给已审核通过的照片签发短期 URL（fail-closed，前端不再直签） | `SUPABASE_SERVICE_ROLE_KEY`（或 `WALL_SERVICE_KEY`）+ 内置 `SUPABASE_URL` |
| `wall-admin` | 后台统一入口：管理密码鉴权 + service 角色代理（隐藏/恢复/删除、审核、举报、公告、敏感词等） | `ADMIN_PWD`、`WALL_SERVICE_KEY`（推荐显式配置；回退 `SUPABASE_SERVICE_ROLE_KEY`） |
| `wall-ai` | AI 预审（接 `wall-admin` 后台测试） | `AI_API_KEY`、`AI_BASE_URL`、`AI_MODEL`、`ADMIN_PWD` |

安全约定：**任何密钥都不写进源码**；轮换凭证时只需更新 Supabase → Edge Functions → Secrets（`ADMIN_PWD` / `WALL_SERVICE_KEY` / `AI_API_KEY`）与 GitHub Secrets，无需改代码。
