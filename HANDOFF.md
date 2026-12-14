# HANDOFF — Web3 外卖平台

> 供后继开发者 / AI 编码代理（Codex、Claude Code 等）接手使用。
> 本地版本更新于 2026-12-14

## 1. 项目概览

基于 Solidity 智能合约的外卖订单 MVP。用户下单资金进入合约托管，订单完成后按规则自动结算。

- 技术栈：Solidity `0.8.24` + Hardhat + ethers.js v6 + 原生 HTML/JS 前端
- 合约：`contracts/OrderContract.sol`
- 测试：`test/OrderContract.js`、`test/Baseline.js`、`test/Frontend.js`、`test/Verification.js`，本地基线为 **53 passing**
- 网络：本地 Hardhat（chainId `31337`，RPC `http://127.0.0.1:8545`）、Monad Testnet（chainId `10143`，RPC `https://testnet-rpc.monad.xyz`）

## 2. 分账规则（当前实现）

分账拆成两部分，各自独立计算：

| 组成 | 商家/骑手 | 协议 |
| --- | ---: | ---: |
| 餐费 | 商家 90% | 10% |
| 配送费 | 骑手 90% | 10% |

实现要点：
- `MERCHANT_SHARE = 90`、`RIDER_SHARE = 90` 为 `constant`
- 商家和骑手所得向下取整到 wei，余款计入协议费。当前没有商家自配送流程。无骑手时若管理员裁决强制结算，配送费全额退给顾客
- 修改分账比例前必须先改测试，且需产品确认

## 3. 角色与流程

1. **用户**：创建订单（托管餐费+配送费）→ 待接单可取消 → 确认收货触发分账
2. **商家**：接单 → 等待骑手抢单
3. **骑手**：质押抢单 → 确认送达。主动放弃扣半，配送超时全扣，争议裁决和仲裁超时均退质押
4. **管理员**：看板浏览无需授权，裁决争议需管理员签名。三方可通过各自页面提交争议与证据引用

## 4. 目录结构

```
contracts/OrderContract.sol   核心合约
scripts/deploy-order.js       部署脚本
scripts/demo-order.js         本地演示入口
scripts/run-order.js          共用五步订单和资金核对
scripts/verify-monad.js       T6 演练、预检和验证工具
scripts/serve-frontend.js     本地静态服务器
frontend/customer.html        用户端
frontend/merchant.html        商家端
frontend/rider.html           骑手端
frontend/admin.html           管理端
frontend/config.js            网络与合约地址配置
frontend/order-ui.js          四端共享网络与合约兼容检查
```

## 5. 本地运行

```bash
npm ci
npx hardhat node                    # 终端 A：本地链
npx hardhat run scripts/deploy-order.js --network localhost   # 终端 B：部署
node scripts/serve-frontend.js      # 终端 C：前端
```

localhost 部署会同步本地合约地址。另开终端运行 `npm run demo`，确认到账并在管理页核对订单。必须使用内置 HTTP 服务提供编译后的 ABI 和 ethers。

## 6. 测试

```bash
npx hardhat test        # 期望：53 passing
```

提交前必须通过。

## 7. 已知待办

- [x] T1 逐单固定送达截止时间，默认 2 小时。送达后保留 24 小时申诉期，逾期无争议可代结算。
- [x] T3 证据引用、部分退款和 72 小时仲裁。超过期限顾客可领回全款。
- [x] T2 质押、放弃和赔付，订单独立记账。
- [x] T4 商家和骑手分队列分页，顾客查询保留兼容接口。
- [x] T6 工具本地演练，详见 [部署清单](DEPLOY-MONAD.md)。
- [ ] 前端网络切换在部分 MetaMask 版本仍有边缘情况
- [ ] 当前新版尚未在 Monad Testnet 验证，现有地址运行旧合约
- [ ] 管理看板仍全量查询，顾客端先获取全部个人 ID 再分页查详情，数据量增大后需单独优化

## 8. 给编码代理的约束

1. 合约使用 `0.8.24`，不要引入新依赖库（OpenZeppelin 除外，需说明理由）
2. 任何合约改动必须同步更新 `test/OrderContract.js`，提交前 `npx hardhat test` 全绿
3. **禁止**把私钥、助记词写进仓库；部署用环境变量 `PRIVATE_KEY`
4. 分账比例、手续费归属属于产品决策，不得自行调整
5. 前端保持零构建（原生 HTML/JS），不引入框架，除非需求明确
6. 提交信息用中文或英文皆可，但需说明「改了什么、为什么」

## 9. 本地验证范围

本地验证覆盖部署、演示、四端接口、多订单资金及 T1 至 T4 的回归场景。测试网未部署新版，未做真实 MetaMask 签名验收。
已加入 `.gitattributes`（统一 LF）与 `.nvmrc`（Node 22），便于跨平台交接。

## 10. 在另一台机器 / 另一个 Agent 上接手（Windows）

### 10.1 前置

- **Node 22 LTS**（仓库带 `.nvmrc`）。nvm-windows：`nvm install 22` → `nvm use 22`
- **Git for Windows**，项目通过 `.gitattributes` 统一 LF 换行
- **路径**：不要放 OneDrive / 桌面同步目录 / 含中文或空格的路径。
  长路径 + 同步锁会让 Hardhat 的 `cache/` 写入报 EPERM / ENOENT。推荐 `C:\dev\web3-food-delivery`

### 10.2 拉取与安装

```powershell
git clone https://github.com/iii765/web3-food-delivery.git C:\dev\web3-food-delivery
cd C:\dev\web3-food-delivery
npm ci
```

**不要**拷贝 `node_modules/`、`artifacts/`、`cache/`：含平台相关二进制，且均已被 `.gitignore` 忽略，本地重新生成即可。

### 10.3 .env（不随仓库分发）

本地测试和演示无需 .env。仅在部署 Monad 测试网时，才在仓库根目录新建 `.env` 并写入以下内容。

```text
MONAD_RPC_URL=https://testnet-rpc.monad.xyz
PRIVATE_KEY=0x<64 位十六进制私钥>
```

- 私钥必须是 `0x` + 64 位 hex，否则 Hardhat 报 `Invalid account`
- 该私钥只用于 Monad 测试网部署，测试网钱包不要放主网资产
- 禁止提交进仓库，禁止写进 README / 截图 / 聊天记录

### 10.4 验收门槛（不通过就不要开始改代码）

```powershell
npx hardhat test
# 期望最后一行：53 passing
```

任务队列和完成记录见根目录 `TASKS.md`。
按顺序做，一次一项，做完提交并跑测试。

### 10.5 本地联调（三个终端）

```powershell
# 终端 A —— 本地链，测试期间保持运行
npx hardhat node

# 终端 B —— 部署，脚本会自动把地址写回 frontend/config.js
npx hardhat run scripts/deploy-order.js --network localhost

# 终端 C —— 前端静态服务
node scripts/serve-frontend.js
# 打开 http://127.0.0.1:8081
```

本地服务仅需回环地址。若连接失败，先核对本地节点和 HTTP 服务是否启动。

### 10.6 常见坑

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `Invalid account` | 私钥缺 `0x` 或长度不对 | 必须是 `0x` + 64 hex |
| MetaMask 报 chainId 不一致 | 手动加过错误的网络 | 先核对 config.js 中的 chainIdHex，再重新连接钱包 |
| Hardhat 报 `EPERM` / `ENOENT` cache | 目录被 OneDrive 同步或杀软锁定 | 换到 `C:\dev` 这类本地目录 |
| 提交后整文件 diff | CRLF 混入 | 使用 `git ls-files --eol` 检查 `.gitattributes` 是否生效 |
| `npm ci` 卡住 | 网络 | `npm config set registry https://registry.npmmirror.com` |
| 页面连不上钱包 | 防火墙拦了 8545 | 检查浏览器扩展授权、RPC 地址和本地端口 |

### 10.7 与主仓库协作约定

1. 同一时间只允许一个 Agent 写代码，避免双向冲突
2. Windows 侧一律开分支（`feat/xxx` / `fix/xxx`），不直接推 `main`
3. 本轮保留本地分支和提交，未经用户后续授权不推送或合并
4. 任何合约改动必须同步 `test/OrderContract.js`，提交前 `npx hardhat test` 全绿
5. 分账比例、手续费归属属产品决策，不得自行调整

### 10.8 已知细节

钱包切换使用 `frontend/config.js` 中的 `chainIdHex`。Monad 测试网 10143 对应 `0x279f`。本地演示只使用 31337，不能直接用于测试网。
