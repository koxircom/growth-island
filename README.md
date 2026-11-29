# 成长小岛 Growth Island

这是成长小岛 `1.8.0` 的正式版源码（2026-11-30 更新）。相较 `1.0.7` 基线主要更新：

- **Phase 1 多家庭隔离与公网安全加固（`v1.8.0` / `db/070`）**：移除单家庭 `household_login` 锁死，新增邀请码制多家庭注册（`auth.family_invites`、`ISLAND-XXXX-XXXX`）、每户最多 4 位孩子上限（`four_children_maximum`）、按账号与 IP 双维度防爆破限流、主家庭与朋友家庭的家用硬件权限隔离（`hardware_owner` / `assert_hardware_owner`），以及受邀家庭独立的纯软件计时与自动兑币体验。
- **Minecraft 像素主题与 3D 方块小岛**：支持主题切换与 `public/world/` 3D 交互场景（领地建造、钓鱼与结算、生物图鉴与合成提示）。
- **自定义徽章与激励完善**：支持 S / SS / SSS 级别自定义徽章颁发与徽章墙展示、打卡语音自动播报归因校验、儿童自主补打卡申请流。
- **娱乐约定与 Switch 双主机控制**：支持娱乐换算汇率、自动兑换时间、补记申请自动扣星/退星，以及 Switch 1 / Switch 2 双主机在线检测、超时自愈与无响应自动回滚（`db/068`、`db/069`）。

## 目录

- `app/`、`lib/`、`public/`：网页、服务端代码和项目资源。
- `db/`、`supabase/migrations/`：应用数据库迁移。生产家庭数据不在此仓库。
- `scripts/`、`service/`：随应用源码交付的工作进程和电视联动服务代码。
- `deployed-services/`：历史运行工作进程快照归档（仅供追溯）。
- `operations/switch-cancel/`：历史 Switch 请求退款流程记录。

此源码快照不包含数据库、家庭成员记录、照片、账号凭据、设备密钥、网络令牌或生产环境配置。

## 开发检查

需要 Node.js 22 和 PostgreSQL。使用独立测试数据库与测试凭据，不要对现有家庭数据库直接运行测试或迁移。

```sh
npm ci
npm run typecheck
npm test
npm run build
```

数据库迁移与服务启动还需要按实际环境提供连接和权限配置；此快照不包含正式部署凭据或个人化配置。
