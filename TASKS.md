# TASKS — Web3 外卖平台 任务队列

> 供接手 Agent 使用。每完成一项：勾掉复选框、补一条提交、跑测试。
> 全局约束见 `HANDOFF.md` 第 8 节，Windows 环境见第 10 节。
> 基线：`npx hardhat test` = **53 passing**（含 T6 本地演练）。任何改动后必须仍然全绿。

## 任务选择规则

1. 一次只做一项，做完提交、跑测试、再开下一项
2. T0 之后按 T1 → T3 → T2 → T4 → T6 推进，先明确仲裁责任，再落实质押。T5 已并入 T0
3. **不得**改动分账比例常量、手续费归属、角色权限模型（属产品决策）
4. 涉及合约的改动，必须同步新增/修改 `test/OrderContract.js`
5. 改完更新本文件的复选框与本项末尾的「完成记录」

---

## T0 · 工程基线修复 【已完成】

- [x] 部署读取当前接口，内存链不覆盖本地前端地址。
- [x] 本地演示复用已部署合约，按事件获取实际订单编号，检查双方到账和协议费增量。
- [x] 四端从内置服务读取同一份编译 ABI，校验网络和分账接口。顾客按个人订单 ID 翻页。
- [x] 按网络显示 ETH 或 MON，无骑手裁决时显示配送费退还顾客。
- [x] 原有 17 项及新增 6 项测试通过，包括脚本、界面接口、分页和并存订单资金核对。
- [x] 统一交接资料，完成 T5。浏览器联调结果及限制见 [测试指引](TEST_GUIDE.md)。

## T1 · 超时未送达 → 自动退款路径 【P0】

**实施前**
- `Order` 结构只有 `timestamp`（下单时间），没有 `acceptedAt` / `deliveredAt`
- `confirmDelivery` 前状态可无限期停留在 `Accepted` / `Delivering`，资金永久锁在合约里
- 没有任何用户可用的超时退款入口

**本地实现与约定**

下单时锁定期限，默认 7200 秒。仅超出截止时间才可退款。时间本身不会更新状态，因此用共享修饰器拦截过期操作，并禁止以过期争议替代退款。单笔退款归零仅适用于无其他资金。送达后保留 24 小时申诉期，超过期限且无争议时可代结算。

**原目标**
- 新增可配置超时时长：`uint256 public deliveryTimeout`（构造时传入默认值，例如 2 小时；提供 `setDeliveryTimeout`，`onlyOwner`）
- 新增 `claimTimeoutRefund(uint256 _orderId)`：
  - 仅当状态为 `Accepted` 或 `Delivering`，且 `block.timestamp > order.timestamp + deliveryTimeout` 时可调
  - 调用者可以是**任何人**（顾客忘记点也不该被卡死），但退款收款人永远是 `order.customer`
  - 状态 → `Cancelled`，全额 `amount` 退回顾客
  - 新增事件 `OrderTimedOut(uint256 indexed orderId, address indexed triggeredBy)`
- 超时后 `acceptOrder` / `claimOrder` / `confirmDelivery` 不应再成功（依靠状态机即可，勿加重复判断）

**验收标准（必须有对应测试）**
- [x] 未超时调用 `claimTimeoutRefund` 必须 revert
- [x] 超时后任意地址调用，顾客收到全额退款，合约余额归零
- [x] 超时退款的订单不能再被 `confirmReceipt`
- [x] 事件 `OrderTimedOut` 参数正确
- [x] `setDeliveryTimeout` 非 owner 调用 revert
- [x] T0 的 23 项测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`scripts/deploy-order.js`（如构造参数变化）、`frontend/customer.html`（可选：加一个「超时退款」按钮）

**风险**：退款用 `call` 转账，注意 checks-effects-interactions 顺序（先改状态再转账）

---

## T2 · 骑手抢单质押与惩罚 【P0】

**实施前**
- `claimOrder` 零成本，任何人可抢任意订单，抢完不送达没有任何代价
- 恶意抢单可以批量锁死订单，直到 T1 的超时退款才解套

**本地实现与约定**

支付原生币质押，按单锁定实际金额。主动放弃按 50% 向下取整赔顾客，剩余退骑手，不延长原配送期限。正常结算、争议裁决（包括全退）及仲裁超期均退回质押。仅未送达超时全扣。

**原目标**
- 新增 `uint256 public riderStake`（`onlyOwner` 可调，默认例如 0.01 ether 等值）
- `claimOrder` 改为 `payable`，必须 `msg.value == riderStake`，否则 revert
- 正常完成（`confirmReceipt` 分账）时质押全额退回骑手
- 走 T1 超时退款路径时，质押**全额赔付给顾客**（在退款金额之外额外支付）
- 新增 `abandonOrder(uint256 _orderId)`：骑手主动放弃，状态回到 `Accepted`，质押扣 50% 给顾客、50% 退回（比例写入常量 `ABANDON_PENALTY = 50`）
- 新增事件 `RiderStaked` / `RiderSlashed` / `RiderAbandoned`

**验收标准（必须有对应测试）**
- [x] 质押金额不足/超额调用 `claimOrder` 均 revert
- [x] 正常完成后骑手拿回质押 + 配送费 90%
- [x] 超时退款时顾客额外收到质押
- [x] `abandonOrder` 后状态回到 `Accepted`，罚款金额正确，订单可被他人重新抢
- [x] 非骑手调用 `abandonOrder` revert
- [x] 原有测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`frontend/rider.html`（质押金额展示与授权）

**风险**：`claimOrder` 变 payable 会改变前端调用方式，四个页面里所有 `claimOrder` 调用都要同步修改

---

## T3 · 争议仲裁结构化（时限 + 举证 + 部分退款）【P0】

**实施前**
- `disputeOrder` 只把 `_reason` 打进事件，链上查不到
- `resolveDispute` 只有二元选择：全退 or 按正常规则强制分账
- 没有仲裁时限，争议订单可被无限期挂起

**本地实现与约定**

仲裁期固定 72 小时，双方和已指派骑手可提交公开的非敏感凭据引用。计时截止当秒允许裁决，逾期仅顾客能取回全款。退款与各收款方之和等于订单本金。

**原目标**
- `Order` 增加 `uint256 disputedAt` 与 `string disputeReason`（链上存储，允许较长字符串）
- `resolveDispute` 改为支持部分退款：`resolveDispute(uint256 _orderId, uint256 _refundBps)`（0–10000），退款额 = `amount * _refundBps / 10000`，余额按现有 `_settleOrder` 规则分给商家/骑手/协议
- 新增 `disputeGracePeriod`（默认 72 小时）：超时未裁决，顾客可调 `claimStaleDispute(orderId)` 取回全额
- 取整规则必须写清并测试：各收款方金额之和不大于 `amount`，余额归协议费（或明确归某方，不得 burned）

**验收标准（必须有对应测试）**
- [x] `_refundBps = 10000` 时顾客全额拿回、商家骑手为 0
- [x] `_refundBps = 0` 时等价于原「强制完成分账」
- [x] 中间值（如 3000）三方金额之和 == `amount`，无遗漏、无溢出
- [x] 未超 `disputeGracePeriod` 时 `claimStaleDispute` revert；超时后顾客可全额取回
- [x] `disputeReason` 可通过 `getOrder` 读回
- [x] 原有测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`frontend/admin.html`（裁决 UI 增加比例输入）

**风险**：改 `resolveDispute` 签名是 breaking change，脚本与前端必须同步

---

## T4 · 事件索引层 / 角色订单视图 【P1】

**实施前**
- 顾客端使用 `getCustomerOrders` 分页读取订单详情。商家端、骑手端和管理端仍按编号遍历全部订单
- 订单量上来后前端 RPC 查询会明显变慢

**本地实现与约定**

商家待接单独索引，商家历史包含接单前取消的本店订单。骑手参与历史按单去重，重抢移回第一页。队列以末项补位，页面每轮在同一块查询。offset 越界或 limit 为零返回空数组，超长 limit 截至剩余长度。

**原目标**
- 新增 `merchantOrders[address] => uint256[]`、`riderOrders[address] => uint256[]`
- 在 `acceptOrder` 时写入商家列表，`claimOrder` 时写入骑手列表
- 提供带分页的 getter：`getMerchantOrders(address, uint256 offset, uint256 limit)` 及骑手版
- 保留原有 `getCustomerOrders` 不变（前端兼容）

**验收标准（必须有对应测试）**
- [x] 接单后商家列表包含该订单，且只包含自己的
- [x] 抢单后骑手列表包含该订单
- [x] 分页 offset/limit 越界时返回空数组而非 revert
- [x] 原有测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`frontend/merchant.html`、`frontend/rider.html`

---

## T5 · 文档与注释口径统一 【已并入 T0】

- [x] 餐费归商家 90%，配送费归骑手 90%，各自向下取整到 wei，余款归协议。
- [x] 按现有合约和测试记录无骑手的实际行为。管理员强制结算时配送费退回顾客。商家自配送尚无正常履约入口，是否支持留待产品确认。
- [x] 核对合约注释、README、HANDOFF、TEST_GUIDE 和部署记录。合约执行代码不变。

---

## T6 · Monad 测试网真实链路验证 【P1】

**现状**
- [x] 已在 Monad Testnet（chainId 10143）部署新版 `OrderContract(7200)` 至 `0x21626a9980D22B389A93CC7367ad3CAf51F986c4` 并同步 `frontend/config.js`。
- [x] 已通过 `npm run t6:check` 只读校验、`npm run t6:send` 5 步三钱包真实订单对账、真实 MetaMask 浏览器四端全流程（订单 `#3`）及管理端 `withdrawFees` 提取协议费验收，公开记录见 [部署清单](DEPLOY-MONAD.md)。

**目标**
- 用 `.env` 中的测试网私钥部署最新合约到 Monad Testnet（chainId 10143）
- `scripts/demo-order.js` 限本地链。后续通过 `scripts/verify-monad.js` 在已部署测试网合约上完成一笔测试网订单（下单→接单→抢单→送达→确认收货）
- 把部署地址、tx hash、区块浏览器链接、耗时与 gas 记入 `DEPLOY-MONAD.md`
- 更新 `frontend/config.js` 的 10143 `contractAddress`

**验收标准**
- [x] `DEPLOY-MONAD.md` 有可点击的 explorer 链接且能打开
- [x] 链上 `protocolFees` 与链下计算一致
- [x] `.env` 中的私钥**没有**出现在任何提交里

**风险**：涉及真实（测试网）资产，先小额；测试网钱包不要放主网资产

---

## 完成记录

| 任务 | 状态 | 分支 | 提交 | 测试 |
| --- | --- | --- | --- | --- |
| T0 工程基线 | 本地完成 | fix/t0-project-baseline | `bc5a31b`、`dc7fb36`、`94a848e` | 23 passing，四端本地联调通过 |
| T1 超时退款 | 本地完成 | feat/t1-timeout-refund | 598cd6d | 32 passing |
| T2 骑手质押 | 本地完成 | feat/t2-rider-stake | 5ad7720 | 44 passing |
| T3 争议结构化 | 本地完成 | feat/t3-dispute-resolution | 5077b31 | 40 passing |
| T4 事件索引 | 本地完成 | feat/t4-role-orders | 33a920e | 50 passing |
| T5 文档统一 | 并入 T0 | fix/t0-project-baseline | `bc5a31b`、`94a848e` | 23 passing |
| T6 Monad 验证 | 全部完成（脚本 5 步 + 真实 MetaMask 四端 + `withdrawFees`） | feat/stage2-frontend-polish | `44b805a`（含本轮归档提交） | 56 passing + Monad 10143 实链全流程验收通过 |
| 里程碑 B · v2 安全升级 | 已完成并部署 Monad Testnet（`0x200a...3149`） | feat/v2-contract-security | `cc926d8`（含部署归档提交） | 63 passing + Monad 10143 v2 实链与新接口验收通过 |
| 里程碑 C · 店铺菜单点餐 UI | 已完成并合并 `main` | feat/c-storefront-ui | `b29be12` | 64 passing |
| 里程碑 D · GitHub Pages 公网部署 | 已配置工作流并发布至 `https://iii765.github.io/web3-food-delivery/` | feat/d-github-pages | 本轮提交 | 65 passing + Actions 自动部署 |
| v3 功能升级（F1–F4） | 已部署 Monad Testnet 四合约（`OrderContract` `0x7100...1F3F`）并完成 5 步实链与钩子验收 | feat/f4-encrypted-delivery | `811c638`（含本轮部署归档提交） | 88 passing + Monad 10143 v3 实链与信誉钩子核对通过 |
| 里程碑 E · 四端 UI/UX 美化重构 | 完成橙红热食系亮色商业外卖设计系统（`#FF5000` + `#F6F6F6` + `#FFFFFF`）、原创本地 SVG 图标与美食图、双栏菜单与手机端底部购物车弹层 | feat/e-ui-overhaul | `1791529` | 89 passing + build:site (14 files) |
| 方案 1+2 · 商家可视化开店加菜与骑手入驻 | 新增独立 `RiderRegistry`（`0xd7C2...8830`）、首页/点餐页免钱包只读读链、商家可视化菜品编辑器、后台准入开关与名录 | feat/e-ui-overhaul | `1de6bc3`（含本轮部署归档提交） | 92 passing + Monad 10143 字节码校验 |
