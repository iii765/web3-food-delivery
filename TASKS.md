# TASKS — Web3 外卖平台 任务队列

> 供接手 Agent 使用。每完成一项：勾掉复选框、补一条提交、跑测试。
> 全局约束见 `HANDOFF.md` 第 8 节，Windows 环境见第 10 节。
> 基线：`npx hardhat test` = **17 passing**。任何改动后必须仍然全绿。

## 任务选择规则

1. 一次只做一项，做完提交、跑测试、再开下一项
2. 严格按 `P0 → P1 → P2` 顺序，除非人工指定
3. **不得**改动分账比例常量、手续费归属、角色权限模型（属产品决策）
4. 涉及合约的改动，必须同步新增/修改 `test/OrderContract.js`
5. 改完更新本文件的复选框与本项末尾的「完成记录」

---

## T1 · 超时未送达 → 自动退款路径 【P0】

**现状**
- `Order` 结构只有 `timestamp`（下单时间），没有 `acceptedAt` / `deliveredAt`
- `confirmDelivery` 前状态可无限期停留在 `Accepted` / `Delivering`，资金永久锁在合约里
- 没有任何用户可用的超时退款入口

**目标**
- 新增可配置超时时长：`uint256 public deliveryTimeout`（构造时传入默认值，例如 2 小时；提供 `setDeliveryTimeout`，`onlyOwner`）
- 新增 `claimTimeoutRefund(uint256 _orderId)`：
  - 仅当状态为 `Accepted` 或 `Delivering`，且 `block.timestamp > order.timestamp + deliveryTimeout` 时可调
  - 调用者可以是**任何人**（顾客忘记点也不该被卡死），但退款收款人永远是 `order.customer`
  - 状态 → `Cancelled`，全额 `amount` 退回顾客
  - 新增事件 `OrderTimedOut(uint256 indexed orderId, address indexed triggeredBy)`
- 超时后 `acceptOrder` / `claimOrder` / `confirmDelivery` 不应再成功（依靠状态机即可，勿加重复判断）

**验收标准（必须有对应测试）**
- [ ] 未超时调用 `claimTimeoutRefund` 必须 revert
- [ ] 超时后任意地址调用，顾客收到全额退款，合约余额归零
- [ ] 超时退款的订单不能再被 `confirmReceipt`
- [ ] 事件 `OrderTimedOut` 参数正确
- [ ] `setDeliveryTimeout` 非 owner 调用 revert
- [ ] 原有 17 项测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`scripts/deploy-order.js`（如构造参数变化）、`frontend/customer.html`（可选：加一个「超时退款」按钮）

**风险**：退款用 `call` 转账，注意 checks-effects-interactions 顺序（先改状态再转账）

---

## T2 · 骑手抢单质押与惩罚 【P0】

**现状**
- `claimOrder` 零成本，任何人可抢任意订单，抢完不送达没有任何代价
- 恶意抢单可以批量锁死订单，直到 T1 的超时退款才解套

**目标**
- 新增 `uint256 public riderStake`（`onlyOwner` 可调，默认例如 0.01 ether 等值）
- `claimOrder` 改为 `payable`，必须 `msg.value == riderStake`，否则 revert
- 正常完成（`confirmReceipt` 分账）时质押全额退回骑手
- 走 T1 超时退款路径时，质押**全额赔付给顾客**（在退款金额之外额外支付）
- 新增 `abandonOrder(uint256 _orderId)`：骑手主动放弃，状态回到 `Accepted`，质押扣 50% 给顾客、50% 退回（比例写入常量 `ABANDON_PENALTY = 50`）
- 新增事件 `RiderStaked` / `RiderSlashed` / `RiderAbandoned`

**验收标准（必须有对应测试）**
- [ ] 质押金额不足/超额调用 `claimOrder` 均 revert
- [ ] 正常完成后骑手拿回质押 + 配送费 90%
- [ ] 超时退款时顾客额外收到质押
- [ ] `abandonOrder` 后状态回到 `Accepted`，罚款金额正确，订单可被他人重新抢
- [ ] 非骑手调用 `abandonOrder` revert
- [ ] 原有测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`frontend/rider.html`（质押金额展示与授权）

**风险**：`claimOrder` 变 payable 会改变前端调用方式，四个页面里所有 `claimOrder` 调用都要同步修改

---

## T3 · 争议仲裁结构化（时限 + 举证 + 部分退款）【P1】

**现状**
- `disputeOrder` 只把 `_reason` 打进事件，链上查不到
- `resolveDispute` 只有二元选择：全退 or 按正常规则强制分账
- 没有仲裁时限，争议订单可被无限期挂起

**目标**
- `Order` 增加 `uint256 disputedAt` 与 `string disputeReason`（链上存储，允许较长字符串）
- `resolveDispute` 改为支持部分退款：`resolveDispute(uint256 _orderId, uint256 _refundBps)`（0–10000），退款额 = `amount * _refundBps / 10000`，余额按现有 `_settleOrder` 规则分给商家/骑手/协议
- 新增 `disputeGracePeriod`（默认 72 小时）：超时未裁决，顾客可调 `claimStaleDispute(orderId)` 取回全额
- 取整规则必须写清并测试：各收款方金额之和不大于 `amount`，余额归协议费（或明确归某方，不得 burned）

**验收标准（必须有对应测试）**
- [ ] `_refundBps = 10000` 时顾客全额拿回、商家骑手为 0
- [ ] `_refundBps = 0` 时等价于原「强制完成分账」
- [ ] 中间值（如 3000）三方金额之和 == `amount`，无遗漏、无溢出
- [ ] 未超 `disputeGracePeriod` 时 `claimStaleDispute` revert；超时后顾客可全额取回
- [ ] `disputeReason` 可通过 `getOrder` 读回
- [ ] 原有测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`frontend/admin.html`（裁决 UI 增加比例输入）

**风险**：改 `resolveDispute` 签名是 breaking change，脚本与前端必须同步

---

## T4 · 事件索引层 / 角色订单视图 【P1】

**现状**
- 只有 `customerOrders` 映射；商家单、骑手单靠前端遍历 `OrderCreated` 等事件拼出来
- 订单量上来后前端 RPC 查询会明显变慢

**目标**
- 新增 `merchantOrders[address] => uint256[]`、`riderOrders[address] => uint256[]`
- 在 `acceptOrder` 时写入商家列表，`claimOrder` 时写入骑手列表
- 提供带分页的 getter：`getMerchantOrders(address, uint256 offset, uint256 limit)` 及骑手版
- 保留原有 `getCustomerOrders` 不变（前端兼容）

**验收标准（必须有对应测试）**
- [ ] 接单后商家列表包含该订单，且只包含自己的
- [ ] 抢单后骑手列表包含该订单
- [ ] 分页 offset/limit 越界时返回空数组而非 revert
- [ ] 原有测试全部仍通过

**涉及文件**：`contracts/OrderContract.sol`、`test/OrderContract.js`、`frontend/merchant.html`、`frontend/rider.html`

---

## T5 · 文档与注释口径统一 【P2 · 快赢】

**现状（已确认的不一致）**
- `contracts/OrderContract.sol` 中 `confirmReceipt` 的注释仍写「商家85% + 骑手12% + 协议3%」，实际实现是餐费/配送费各 90/10
- `README.md` 的分账表也是旧口径 85/12/3
- `HANDOFF.md` 第 2 节已经是正确的 90/10

**目标**
- 统一为：餐费 商家 90% / 协议 10%；配送费 骑手 90% / 协议 10%；商家自配送时配送费归商家
- 三处口径（合约注释、README、HANDOFF）必须完全一致

**验收标准**
- [ ] 全仓库 `grep -n "85%\|12%\|3%"` 不再命中分账描述
- [ ] `npx hardhat test` 仍 17 passing（纯文档改动不应影响测试）

**涉及文件**：`contracts/OrderContract.sol`（仅注释）、`README.md`

---

## T6 · Monad 测试网真实链路验证 【P2】

**现状**
- `frontend/config.js` 里已填入一个 Monad 合约地址 `0xC2f420...59de`，但 `HANDOFF.md` 记录「尚未部署到 Monad Testnet 做真实链路验证」

**目标**
- 用 `.env` 中的测试网私钥部署最新合约到 Monad Testnet（chainId 10143）
- 跑 `scripts/demo-order.js` 完成一笔真实订单（下单→接单→抢单→送达→确认收货）
- 把部署地址、tx hash、区块浏览器链接、耗时与 gas 记入 `DEPLOY-MONAD.md`
- 更新 `frontend/config.js` 的 10143 `contractAddress`

**验收标准**
- [ ] `DEPLOY-MONAD.md` 有可点击的 explorer 链接且能打开
- [ ] 链上 `protocolFees` 与链下计算一致
- [ ] `.env` 中的私钥**没有**出现在任何提交里

**风险**：涉及真实（测试网）资产，先小额；测试网钱包不要放主网资产

---

## 完成记录

| 任务 | 状态 | 分支 | 提交 | 测试 |
| --- | --- | --- | --- | --- |
| T1 超时退款 | 未开始 | — | — | — |
| T2 骑手质押 | 未开始 | — | — | — |
| T3 争议结构化 | 未开始 | — | — | — |
| T4 事件索引 | 未开始 | — | — | — |
| T5 文档统一 | 未开始 | — | — | — |
| T6 Monad 验证 | 未开始 | — | — | — |
